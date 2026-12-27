"""Read a complete panel. Only the analysis is allowed to hide a return."""

import csv
import hashlib
from decimal import Decimal, InvalidOperation
from io import TextIOWrapper
from pathlib import Path
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parent
INDUSTRIES = "NoDur Durbl Manuf Enrgy HiTec Telcm Shops Hlth Utils Other".split()
MONTHS = [f"2026{m:02d}" for m in range(1, 11)]
TABLE = "Average Value Weighted Returns -- Monthly"
# Fingerprint just the selected cells, so a newer ZIP with unchanged data still matches.
REFERENCE = "80227bdb1a16fea927d5e3f61b8a8193ff782cc8d26c14684fe7ccd91806993d"


def basis_points(cell):
    """Source files use percent units, e.g. 1.23 is 123 bp."""
    try:
        pct = Decimal(cell)
    except InvalidOperation as exc:
        raise ValueError(f"Invalid return: {cell!r}") from exc
    if not pct.is_finite() or pct in (Decimal("-99.99"), Decimal("-999")):
        raise ValueError(f"Missing return: {cell!r}")
    bp = pct * 100
    if bp != bp.to_integral_value() or bp < -10000:
        raise ValueError(f"Expected a whole number of bp >= -10000: {cell!r}")
    return int(bp)


def read_panel(rows, months):
    header = next(rows, [])
    if len(header) != 11 or set(header[1:]) != set(INDUSTRIES):
        raise ValueError("Expected exactly the ten industry columns")
    panel = {}
    for row in rows:
        if not row or not row[0].strip():  # Stop before the next table.
            break
        date = row[0].strip()
        if date not in months:
            continue
        month = date[:4] + "-" + date[4:]
        if month in panel or len(row) != 11:
            raise ValueError(f"Duplicate month or incomplete row: {month}")
        panel[month] = {name: basis_points(x) for name, x in zip(header[1:], row[1:])}
    if len(panel) != len(months):
        raise ValueError("Missing month in the requested window")
    return panel


def load_panel(archive=None):
    if archive is None:
        with (ROOT / "demo.csv").open(newline="", encoding="utf-8") as f:
            return read_panel(csv.reader(f), ["200001", "200002"])
    with ZipFile(archive) as z, z.open("10_Industry_Portfolios.csv") as raw:
        with TextIOWrapper(raw, encoding="utf-8-sig", newline="") as f:
            for line in f:
                if line.strip() == TABLE:
                    return read_panel(csv.reader(f, skipinitialspace=True), MONTHS)
    raise ValueError(f"Table not found: {TABLE}")


def write_long(panel, path):
    """One month and industry per row, with deterministic order and LF endings."""
    with path.open("w", newline="", encoding="utf-8") as f:
        out = csv.writer(f, lineterminator="\n")
        out.writerow(["month", "industry", "return_bp"])
        for month, returns in sorted(panel.items()):
            for industry, bp in sorted(returns.items()):
                out.writerow([month, industry, bp])
    return hashlib.sha256(path.read_bytes().split(b"\n", 1)[1]).hexdigest()
