"""Rebuild the minute histogram from UCI Online Retail. No network or third-party libraries."""

import argparse
import csv
import hashlib
import io
import xml.etree.ElementTree as ET
from collections import Counter
from datetime import datetime, timedelta
from pathlib import Path
from zipfile import ZipFile

BOOK_SHA256 = "43465a06f2ccf7c8b5bd2892bc7defb52f97487934fe93b16ae4c3936424676d"
TABLE = Path(__file__).resolve().parent / "data/arrivals.csv"
NS = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"


def aggregate(workbook):
    # Pinned workbook: columns A/D/E/F are InvoiceNo/Quantity/InvoiceDate/UnitPrice.
    # Numeric invoice IDs only. Credit notes have text IDs in this workbook.
    first = {}
    with (
        ZipFile(io.BytesIO(workbook)) as book,
        book.open("xl/worksheets/sheet1.xml") as sheet,
    ):
        for _, row in ET.iterparse(sheet):
            if row.tag != NS + "row":
                continue
            cells = {c.get("r")[0]: c for c in row}
            invoice = cells["A"].findtext(NS + "v")
            if cells["A"].get("t") != "s" and invoice.isdigit():
                quantity = int(cells["D"].findtext(NS + "v"))
                price = float(cells["F"].findtext(NS + "v"))
                if quantity > 0 and price > 0:
                    # Excel stores fractional days; round off binary noise at one second.
                    seconds = round(float(cells["E"].findtext(NS + "v")) * 86400)
                    first[invoice] = min(first.get(invoice, seconds), seconds)
            row.clear()
    times = (datetime(1899, 12, 30) + timedelta(seconds=s) for s in first.values())
    return Counter((t.date().isoformat(), t.minute) for t in times if t.hour == 11)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "source", type=Path, help="Official UCI zip or Online Retail.xlsx"
    )
    args = parser.parse_args()
    if args.source.suffix.lower() == ".zip":
        with ZipFile(args.source) as archive:
            workbook = archive.read("Online Retail.xlsx")
    else:
        workbook = args.source.read_bytes()
    if hashlib.sha256(workbook).hexdigest() != BOOK_SHA256:
        raise SystemExit("Workbook differs from the cited UCI release.")
    counts = aggregate(workbook)
    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["invoice_day", "minute_of_hour", "invoices"])
    writer.writerows((d, m, n) for (d, m), n in sorted(counts.items()))
    if TABLE.exists():
        if TABLE.read_text(encoding="utf-8") != buf.getvalue():
            raise SystemExit("Bundled arrivals.csv differs from UCI.")
    else:
        with TABLE.open("x", encoding="utf-8", newline="") as f:
            f.write(buf.getvalue())
    print(f"UCI OK: {sum(counts.values())} invoices in {len(counts)} nonempty minutes.")


if __name__ == "__main__":
    main()
