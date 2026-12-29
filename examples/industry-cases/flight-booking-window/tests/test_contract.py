import gzip
import hashlib
import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

from scripts.audit import identities, load


class Contract(unittest.TestCase):
    def test_real_sql(self):
        subprocess.run(["node", "tests/history.cjs"], check=True)

    def damage(self, edit, reason):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "data"
            shutil.copytree("data", folder)
            src = folder / "quotes.csv.gz"
            rows = gzip.decompress(src.read_bytes()).decode().splitlines()
            edit(rows)
            raw = ("\n".join(rows) + "\n").encode()
            src.write_bytes(gzip.compress(raw, compresslevel=1))
            manifest = folder / "manifest.json"
            meta = json.loads(manifest.read_text())
            meta["sha256"] = hashlib.sha256(raw).hexdigest()
            manifest.write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, reason):
                load(folder)

    def test_lost_day_even_with_updated_labels_and_hash(self):
        def edit(rows):
            rows[:] = [line.split(",") for line in rows if not line.startswith("100,")]
            for i, r in enumerate(rows):
                if r[0] == "93":
                    r[10:] = ["", ""]
                rows[i] = ",".join(r)

        self.damage(edit, "Coverage mismatch")

    def test_one_cent_match(self):
        def edit(rows):
            i = next(i for i, r in enumerate(rows) if i and r.split(",")[10])
            rows[i] = ",".join(rows[i].split(",")[:10] + ["1", "1"])

        self.damage(edit, "Impossible matched7")

    def test_orphan_basis(self):
        def edit(rows):
            rows[1] = ",".join(rows[1].split(",")[:10] + ["", "0"])

        self.damage(edit, "Orphan basis")

    def test_duplicate(self):
        self.damage(lambda rows: rows.insert(2, rows[1]), "Duplicate day")

    def test_accounting(self):
        for name, field, error in [
            ("13_switch", "invalid_minima", "invalid_minima"),
            ("13_switch", "switch_value", "Switch decomposition"),
            ("03_strategy", "n", "denominators"),
            ("03_strategy", "saved_cents", "amounts"),
        ]:
            with self.subTest(field=field):
                data = {p.stem: json.loads(p.read_text()) for p in Path("results").glob("*.json")}
                data[name][0][field] += 1
                with self.assertRaisesRegex(ValueError, error):
                    identities(data)

    def test_published_material(self):
        from scripts.render import artifacts

        data = {p.stem: json.loads(p.read_text()) for p in Path("results").glob("*.json")}
        extra = json.loads(Path("results/statistics/sensitivity.json").read_text())
        artifacts(data, extra)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            artifacts(data, extra, write=True, root=root)
            for file in ("README.md", "results/summary.md", "charts/decision.svg"):
                with self.subTest(file=file):
                    dest = root / file
                    original = dest.read_text()
                    self.assertIn("47,460", original)
                    dest.write_text(original.replace("47,460", "47,461", 1))
                    with self.assertRaisesRegex(ValueError, "altered output"):
                        artifacts(data, extra, root=root)
                    dest.write_text(original)

    def test_missing_query_with_old_results(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name in ("queries", "results", "scripts"):
                shutil.copytree(name, root / name)
            (root / "queries/05_threshold.sql").unlink()
            with self.assertRaisesRegex(ValueError, "SQL inventory"):
                from unittest.mock import patch

                from scripts import verify

                with patch.object(verify, "ROOT", root):
                    verify.main(root / "results")

    def test_legal_missing_and_inconsistent_metadata(self):
        meta, prices, matches, same = load()
        self.assertTrue(set(prices) - matches.keys())
        self.assertTrue(set(matches) - same.keys())
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp) / "data"
            shutil.copytree("data", folder)
            meta["missing_days"] = []
            (folder / "manifest.json").write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError, "Manifest missing_days"):
                load(folder)
