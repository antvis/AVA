"""Extract references and body citation locations from local JATS XML files."""

import argparse
import csv
import re
import xml.etree.ElementTree as ET
from collections import Counter, defaultdict
from datetime import date
from pathlib import Path


def element_text(element):
    if element is None:
        return ""
    return " ".join("".join(element.itertext()).split())


def publication_date(article):
    dates = article.findall("./front/article-meta/pub-date")
    electronic = [
        item for item in dates
        if item.get("pub-type") == "epub" or item.get("publication-format") == "electronic"
    ]
    for item in electronic:
        try:
            return date(*(int(item.findtext(part) or "") for part in ("year", "month", "day"))).isoformat()
        except ValueError:
            continue
    return ""


def reference_doi(ref):
    for item in ref.iter("pub-id"):
        if item.get("pub-id-type") == "doi" and element_text(item):
            return element_text(item)

    for item in ref.iter("ext-link"):
        href = item.get("{http://www.w3.org/1999/xlink}href", "")
        if re.match(r"^https?://(?:dx\.)?doi\.org/", href, re.IGNORECASE):
            return href
    return ""


def body_citations(body):
    counts = Counter()
    locations = defaultdict(dict)

    def visit(element, sections, paragraph):
        if element.tag == "sec":
            label = element_text(element.find("title")) or element.get("id") or "Untitled section"
            sections = (*sections, label)
        if element.tag == "p":
            paragraph = element.get("id")
        if element.tag == "xref" and element.get("ref-type") == "bibr":
            label = " / ".join(sections) or "Body"
            if paragraph:
                label += " [" + paragraph + "]"
            for ref_id in dict.fromkeys(element.get("rid", "").split()):
                counts[ref_id] += 1
                locations[ref_id][label] = None

        for child in element:
            visit(child, sections, paragraph)

    if body is not None:
        visit(body, (), None)
    return counts, locations


def paper_rows(list_id, path):
    article = ET.parse(path).getroot()
    if article.tag != "article":
        raise ValueError(f"{path} must contain a JATS article")

    references = article.findall("./back/ref-list/ref")
    if not references:
        raise ValueError(f"No back-matter reference list in {path}")

    published_on = publication_date(article)
    body = article.find("body")
    counts, locations = body_citations(body)
    used_ids = set()
    for ref in references:
        ref_id = ref.get("id")
        if not ref_id or ref_id in used_ids:
            raise ValueError(f"Missing or repeated reference ID in {path}: {ref_id}")
        used_ids.add(ref_id)
        yield (
            list_id, ref_id, published_on, reference_doi(ref),
            "" if body is None else counts[ref_id],
            " | ".join(locations[ref_id]),
        )


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("papers", metavar="ID=JATS_XML", nargs="+")
    parser.add_argument("--out", type=Path, required=True)
    args = parser.parse_args()

    rows = []
    list_ids = set()
    for paper in args.papers:
        list_id, sep, filename = paper.partition("=")
        if not sep or not list_id or not filename or list_id in list_ids:
            parser.error("Specify each paper as a unique ID=JATS_XML pair")
        list_ids.add(list_id)
        rows.extend(paper_rows(list_id, Path(filename)))

    with args.out.open("w", encoding="utf-8", newline="") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(("list_id", "reference_id", "list_date", "doi", "body_xref_count", "body_locations"))
        writer.writerows(rows)


if __name__ == "__main__":
    main()
