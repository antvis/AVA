import json
import os
import shutil
import subprocess
import sys
import tempfile
import tomllib
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))

import collect
import judge
import prepare
import summary
from anonymize import packet, pattern
from common import ROOT, read_json, write_json
from guides import report_guides
from scoring import GATE_CAPS, WEIGHTS, validate_rating


def rating():
    return {
        "reason": "Checked",
        "criteria": {code: {"status": "Scored", "grade": 4, "evidence": "source",
                            "rationale": "correct", "issues": []} for code in WEIGHTS},
        "quality_gates": {code: {"triggered": False, "evidence": "verified"} for code in GATE_CAPS},
    }


class ScoringTest(unittest.TestCase):
    def test_reweight_and_cap(self):
        raw = rating()
        raw["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        raw["quality_gates"]["G02"]["triggered"] = True
        out = validate_rating(raw, not_applicable=["R4.4"])
        self.assertEqual(out["rubric_version"], "1.0")
        self.assertEqual(out["raw_score"], 100)
        self.assertEqual(out["dimensions"]["narrative"]["score"], 20)
        self.assertEqual(out["score"], 49)

    def test_unknown_and_missing_are_different(self):
        raw = rating()
        raw["criteria"]["R1.2"].update(status="Unverifiable", grade=None)
        result = validate_rating(raw, not_applicable=[])
        self.assertIsNone(result["score"])
        self.assertEqual(result["score_range"], [92, 100])
        raw["criteria"]["R1.2"].update(status="Missing", grade=0)
        self.assertEqual(validate_rating(raw, not_applicable=[])["score"], 92)

    def test_reject_bad_grades(self):
        raw = rating()
        raw["criteria"]["R4.4"]["grade"] = True
        with self.assertRaises(ValueError):
            validate_rating(raw, not_applicable=[])
        with self.assertRaises(ValueError):
            validate_rating(rating(), not_applicable=["R4.4"])


class PipelineTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.run_dir = Path(tmp.name) / "experiment"

    def run_cli(self, module, *args):
        with patch.object(sys, "argv", ["test", str(self.run_dir), *args]):
            module.main()

    def stage_scripts(self):
        root = self.run_dir.parent
        bench = root / "evals/report-bench"
        scripts = bench / "scripts"
        scripts.mkdir(parents=True)
        shutil.copy(ROOT / "scripts/run.mjs", scripts)
        shutil.copy(ROOT / "scripts/review.mjs", scripts)
        (scripts / "prepare.py").symlink_to(ROOT / "scripts/prepare.py")
        (bench.parent / "_shared").mkdir()
        shutil.copy(ROOT.parent / "_shared/model-env.js", bench.parent / "_shared")
        shutil.copy(ROOT.parent / "package.json", bench.parent)
        return root, bench, scripts

    def test_api_judge_model_priority(self):
        root, bench, scripts = self.stage_scripts()
        for name in ("rubric.md", "reference.toml", "fields.md", "report.html.txt", "part-000.png"):
            (bench / name).write_text("fixture")
        mock = root / "mock.mjs"
        mock.write_text("""globalThis.fetch = async (_, { body }) =>
  Response.json({ choices: [{ message: { content: JSON.parse(body).model } }] });
""")
        base = "OPENAI_MODEL=generator\nOPENAI_API_KEY=test-key\nOPENAI_BASE_URL=https://root.invalid/v1\n"
        for setting, override, expected in [
            ("", "", "generator"),
            ('OPENAI_JUDGE_MODEL="   "', "", "generator"),
            ("OPENAI_JUDGE_MODEL=openai/vision", "", "vision"),
            ("OPENAI_JUDGE_MODEL=vision", "override", "override"),
        ]:
            with self.subTest(setting=setting, override=override):
                (root / ".env").write_text(base + setting)
                result = subprocess.run(
                    ["node", "--import", mock, scripts / "review.mjs", override, "part-000.png"],
                    cwd=bench, env=dict(os.environ, OPENAI_JUDGE_MODEL="ignored"),
                    input="review", text=True, capture_output=True, check=True,
                )
                self.assertEqual(json.loads(result.stdout), {"model": expected, "answer": expected})

    def test_run_uses_only_root_model_config(self):
        root, bench, scripts = self.stage_scripts()
        (root / ".env").write_text("OPENAI_JUDGE_MODEL=vision\nOPENAI_MODEL=test\nOPENAI_API_KEY=test-key\nOPENAI_BASE_URL=https://root.invalid/v1\n")
        (bench / ".env").write_text("OPENAI_MODEL=wrong\nOPENAI_API_KEY=wrong\n")
        harbor = root / "harbor"
        harbor.write_text("""#!/bin/sh
set -eu
test "$OPENAI_API_KEY" = test-key
test "$OPENAI_BASE_URL" = https://root.invalid/v1
test "$OPENAI_API_BASE" = "$OPENAI_BASE_URL"
test "$*" = "run --config $PWD/experiment/job.yaml --dry-run"
echo "Harbor checked"
""")
        harbor.chmod(0o700)
        path = os.pathsep.join([str(root), str(Path(sys.executable).parent), os.environ["PATH"]])
        env = dict(os.environ, PATH=path, OPENAI_API_KEY="wrong",
                   OPENAI_MODEL="wrong", OPENAI_BASE_URL="https://wrong.invalid")
        command = ["node", str(scripts / "run.mjs"), "experiment", "--cases", "01", "--dry-run"]
        for cwd in (root, bench):
            result = subprocess.run(command, cwd=cwd, env=env, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertIn("Harbor checked", result.stdout)
            run = cwd / "experiment"
            self.assertEqual(read_json(run / "plan.json")["model"], "openai/test")
            self.assertNotIn("test-key", result.stdout + result.stderr)
            for path in run.rglob("*"):
                if path.is_file():
                    self.assertNotIn(b"test-key", path.read_bytes(), path)

    def test_remote_uses_same_task_bundle(self):
        import yaml

        args = ["--model", "openai/test", "--cases", "01"]
        self.run_cli(prepare, *args)
        local = read_json(self.run_dir / "plan.json")
        self.run_dir = self.run_dir.parent / "remote"
        self.run_cli(prepare, *args, "--ant-harbor")
        self.assertEqual(local, read_json(self.run_dir / "plan.json"))
        config = self.run_dir / "job.yaml"
        self.assertEqual(config.stat().st_mode & 0o777, 0o600)
        job = yaml.safe_load(config.read_text())
        self.assertEqual(job["agents"][0]["api_key"], "${oc.env:OPENAI_API_KEY}")
        self.assertEqual(job["environment"]["backend"], "akernel")
        self.assertEqual(job["tasks"]["path"], str(self.run_dir.resolve() / "tasks"))
        self.assertTrue(job["verifier"]["disable"])

    def test_six_tasks(self):
        self.run_cli(prepare, "--model", "openai/test")
        tasks = read_json(self.run_dir / "plan.json")["tasks"]
        self.assertEqual(list(name[:2] for name in tasks), ["01", "02", "03", "04", "05", "06"])
        for name in tasks:
            task = self.run_dir / "tasks" / name
            self.assertEqual({p.name for p in task.iterdir()}, {"instruction.md", "environment", "task.toml"})
            guides = report_guides([task / "environment/terminus-skills/ava"])
            self.assertEqual(len(guides), 10)
            prompt = (task / "instruction.md").read_text()
            source = ROOT / "tasks" / name / "tests/reference.toml"
            reference = tomllib.loads(source.read_text())
            self.assertFalse(list(task.rglob("reference.toml")))
            review = packet(self.run_dir, name, "<p>Report</p>", pattern("openai/test"))
            self.assertEqual((review / "reference.toml").read_bytes(), source.read_bytes())
            self.assertTrue(prompt.startswith(reference["question"].strip()))
            self.assertNotIn(reference["reference"], prompt)
            self.assertTrue(all(prompt.count(g.instruction) == 1 for g in guides))

    def test_collect_and_detect_changes(self):
        self.run_cli(prepare, "--model", "openai/test", "--cases", "01")
        run = self.run_dir
        task, = (run / "tasks").iterdir()
        trial = run / "raw" / "reports" / (task.name + "__id")
        (trial / "agent").mkdir(parents=True)
        (trial / "artifacts/app").mkdir(parents=True)
        write_json(trial / "result.json", {"task_name": task.name, "finished_at": "today",
                                          "config": {"agent": {"model_name": "test"}}})
        steps = [{"source": "user", "message": (task / "instruction.md").read_text()}, {"source": "agent"}]
        write_json(trial / "agent/trajectory.json", {"steps": steps})
        (trial / "artifacts/app/report.html").write_text("<p>AVA CLI: test</p>")
        self.run_cli(collect)
        self.assertIn(task.name, read_json(run / "collection.json")["accepted"])
        review = packet(run, task.name, "<p>AVA CLI: test</p>", pattern("openai/test"))
        self.assertNotIn("test", (review / "report.html.txt").read_text())
        self.assertNotIn("AVA", (review / "report.html.txt").read_text())
        with self.assertRaises(SystemExit):
            self.run_cli(collect, "--strict")
        steps[0]["message"] = "truncated"
        write_json(trial / "agent/trajectory.json", {"steps": steps})
        with self.assertRaises(SystemExit):
            self.run_cli(collect)
        self.assertIn("verification failed", read_json(run / "collection.json")["errors"][task.name])
        with self.assertRaises(SystemExit):
            self.run_cli(summary)
        self.assertEqual(read_json(run / "summary.json")["errors"], 1)

    def test_baseline_and_integrity(self):
        self.run_cli(prepare, "--model", "openai/test", "--cases", "01", "--baseline")
        task, = (self.run_dir / "tasks").iterdir()
        self.assertFalse((task / "environment/terminus-skills").exists())
        self.assertEqual((task / "instruction.md").read_text().strip(),
                         (ROOT / "tasks" / task.name / "instruction.md").read_text().strip())
        (task / "instruction.md").write_text("changed")
        with self.assertRaises(ValueError):
            collect.verify_files(task, read_json(self.run_dir / "plan.json")["tasks"][task.name])

    def review_fixture(self):
        from anonymize import fingerprint
        from common import digest
        run = self.run_dir
        self.run_cli(prepare, "--model", "openai/test", "--cases", "01")
        task, = (run / "tasks").iterdir()
        dest = run / "reports" / task.name
        dest.mkdir(parents=True)
        html = "<p>Original</p>"
        (dest / "report.html").write_text(html)
        checksum = digest(dest / "report.html")
        write_json(run / "collection.json", {"accepted": {task.name: {"sha256": checksum}}, "errors": {}})
        review = packet(run, task.name, html, pattern("openai/test"))
        (review / "part-000.png").write_bytes(b"screenshot")
        write_json(run / "map.json", {task.name: {"id": review.name, "sha256": checksum, "files": fingerprint(review)}})
        answer = rating()
        answer["reason"] = "<script>danger</script>"
        answer["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        return dest, review, answer

    def test_default_api_validates_before_caching(self):
        dest, review, answer = self.review_fixture()
        with patch.object(judge.subprocess, "run") as request:
            request.return_value.stdout = json.dumps({"model": "vision", "answer": "{}"})
            with self.assertRaises(ValueError):
                self.run_cli(judge)
            self.assertFalse((dest / "review.json").exists())
            request.return_value.stdout = json.dumps({"model": "vision", "answer": json.dumps(answer)})
            self.run_cli(judge, "--model", "vision")
            command = request.call_args.args[0]
            self.assertEqual(command[0], "node")
            self.assertEqual(command[-2:], ["vision", "part-000.png"])
            self.assertEqual(request.call_args.kwargs["cwd"], review.resolve())
            self.assertEqual(read_json(dest / "judge.json"), {"provider": "api", "model": "vision"})
            self.run_cli(judge, "--offline")
            self.assertEqual(request.call_count, 2)

    def test_codex_is_opt_in(self):
        dest, _, answer = self.review_fixture()
        with patch.object(judge.subprocess, "run") as request:
            request.return_value.stdout = json.dumps(answer)
            self.run_cli(judge, "--provider", "codex")
            self.assertEqual(request.call_args.args[0][:2], ["codex", "exec"])
            self.assertNotIn("OPENAI_API_KEY", request.call_args.kwargs["env"])
            self.assertEqual(read_json(dest / "judge.json")["provider"], "codex")

    def test_offline_recalculation(self):
        run = self.run_dir
        dest, review, answer = self.review_fixture()
        write_json(dest / "review.json", answer)
        self.run_cli(judge, "--offline")
        self.run_cli(summary)
        self.assertNotIn("<script>", (run / "index.html").read_text())
        self.assertEqual(read_json(run / "summary.json")["mean_score"], 100)
        answer["criteria"]["R1.2"]["grade"] = 0
        write_json(dest / "review.json", answer)
        with self.assertRaises(ValueError):
            self.run_cli(summary)
        self.run_cli(judge, "--offline")
        self.run_cli(summary)
        self.assertEqual(read_json(run / "summary.json")["mean_score"], 92)
        (review / "fields.md").write_text("changed evidence")
        with self.assertRaises(ValueError):
            self.run_cli(judge, "--offline")
