"""Build the offline chronology replay from three pinned public inputs."""

import argparse
import calendar
import csv
import gzip
import hashlib
import io
import json
import re
import zipfile
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import date, datetime
from pathlib import Path


INPUT_HASHES = {
    "retracted": "383a5fe99850646ea0ae9de40b00e0e40c185765dc7e6ace1e5c91296ccb0d34",
    "other_notice": "9854a593a0fe88ce7a9d362cfb3b4b00f16a92b5a72d3bd40bc41678b6a68b3e",
    "december_watch": "137ec7f38f1a484bfb774b245987a71d4541037a9845df7e10b6a39308cf8cdc",
}
FIELDS = (
    "cohort", "citing_omid", "cited_doi", "citing_date_raw", "citing_date_min",
    "citing_date_max", "source_resolved_date", "source_event_date", "source_notice_types",
    "dec_retraction_date", "dec_record_id", "dec_notice_doi",
)
GROUPS = ("cohort", "date_change", "source_order", "december_order")
DOI = re.compile(r"10\.[0-9]+(?:\.[0-9]+)*/\S+\Z")
ASCII_LOWER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


def check_hash(stream, name):
    digest = hashlib.sha256()
    for block in iter(lambda: stream.read(1024 * 1024), b""):
        digest.update(block)
    if digest.hexdigest() != INPUT_HASHES[name]:
        raise ValueError(f"SHA-256 mismatch for {name}. Use the pinned file in the README.")


@contextmanager
def watch_csv(path):
    if zipfile.is_zipfile(path):
        with zipfile.ZipFile(path) as archive:
            [member] = [name for name in archive.namelist()
                        if name.rsplit("/", 1)[-1] == "retraction_watch.csv"]
            with archive.open(member) as stream:
                check_hash(stream, "december_watch")
            with archive.open(member) as stream, io.TextIOWrapper(stream, encoding="utf-8-sig", newline="") as text:
                yield text
    else:
        with path.open("rb") as stream:
            check_hash(stream, "december_watch")
        with path.open(encoding="utf-8-sig", newline="") as stream:
            yield stream


def december_retractions(path):
    """Index the earliest dated Retraction per original DOI and retain its evidence."""
    events = {}
    with watch_csv(path) as stream:
        for row in csv.DictReader(stream):
            if row["RetractionNature"].strip().lower() != "retraction":
                continue
            doi = row["OriginalPaperDOI"].strip().translate(ASCII_LOWER)
            if not DOI.fullmatch(doi) or not row["RetractionDate"].strip():
                continue
            day = datetime.strptime(row["RetractionDate"].split()[0], "%m/%d/%Y").date().isoformat()
            record_id = int(row["Record ID"])
            notice = row["RetractionDOI"].strip().translate(ASCII_LOWER)
            event = (day, record_id, notice if DOI.fullmatch(notice) else "")
            if doi not in events or event < events[doi]:
                events[doi] = event
    return events


def citing_bounds(raw):
    """Keep the precision of an ISO day, month or year as an inclusive interval."""
    try:
        if re.fullmatch(r"[0-9]{4}", raw):
            year = int(raw)
            return date(year, 1, 1).isoformat(), date(year, 12, 31).isoformat()
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}", raw):
            year, month = map(int, raw.split("-"))
            last = calendar.monthrange(year, month)[1]
            return date(year, month, 1).isoformat(), date(year, month, last).isoformat()
        if re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", raw):
            date.fromisoformat(raw)
            return raw, raw
    except ValueError:
        pass
    return "", ""


def chronology(earliest, latest, notice):
    if not notice:
        return "no_dated_retraction"
    if not earliest:
        return "citing_date_missing"
    if latest < notice:
        return "before"
    if earliest > notice:
        return "after"
    return "same_day" if earliest == latest else "overlap_uncertain"


def date_change(source, december):
    if source == december:
        return "same_date" if source else "neither_date"
    if not source:
        return "december_only"
    return "source_only" if not december else "date_changed"


def project(path, cohort, events):
    with path.open("rb") as stream:
        check_hash(stream, cohort)
    retracted = cohort == "retracted"
    event_col = "retraction_date" if retracted else "earliest_notice_date"
    with gzip.open(path, "rt", encoding="utf-8", newline="") as stream:
        for entry in csv.DictReader(stream):
            doi = entry["cited_doi"].strip().translate(ASCII_LOWER)
            raw = entry["citing_pub_date_raw"].strip()
            earliest, latest = citing_bounds(raw)
            resolved = entry["citing_pub_date_resolved"]
            original = date.fromisoformat(entry[event_col]).isoformat()
            current, record_id, notice = events.get(doi, ("", "", ""))
            types = "Retraction" if retracted else entry["notice_types"]
            yield (cohort, entry["citing_omid"], doi, raw, earliest, latest,
                   resolved, original, types, current, record_id, notice)


def summarize(totals):
    return [dict(zip(GROUPS, group), index_rows=totals[group][0],
                 unique_pairs=totals[group][1], start_date_after_rows=totals[group][2],
                 start_date_after_pairs=totals[group][3]) for group in sorted(totals)]


def build(args):
    events = december_retractions(args.watch)
    counts = Counter()
    full = defaultdict(lambda: [0, 0, 0, 0])
    sample = defaultdict(lambda: [0, 0, 0, 0])
    pair_labels = {}
    selected_pairs = set()
    args.out.mkdir(parents=True, exist_ok=True)
    with (args.out / "full.csv").open("w", encoding="utf-8", newline="") as full_stream, \
         (args.out / "sample.csv").open("w", encoding="utf-8", newline="") as sample_stream:
        full_writer = csv.writer(full_stream, lineterminator="\n")
        sample_writer = csv.writer(sample_stream, lineterminator="\n")
        full_writer.writerow(FIELDS)
        sample_writer.writerow(FIELDS)
        for cohort, path in (("retracted", args.citations), ("other_notice", args.controls)):
            for row in project(path, cohort, events):
                _, citing, cited, _, earliest, latest, resolved, anchor, _, current, _, _ = row
                original = anchor if cohort == "retracted" else ""
                group = (cohort, date_change(original, current),
                         chronology(earliest, latest, original), chronology(earliest, latest, current))
                start_date_after = resolved > anchor
                pair = (citing, cited)
                label = (group, start_date_after)
                first_pair = pair not in pair_labels
                if not first_pair and pair_labels[pair] != label:
                    raise ValueError(f"Conflicting chronology for citation pair {pair}")
                pair_labels[pair] = label
                full_writer.writerow(row)
                counts[cohort] += 1
                bucket = full[group]
                bucket[0] += 1
                bucket[1] += first_pair
                bucket[2] += start_date_after
                bucket[3] += start_date_after and first_pair
                if first_pair and sample[group][1] < 3:
                    selected_pairs.add(pair)
                if pair in selected_pairs:
                    sample_writer.writerow(row)
                    sample_bucket = sample[group]
                    sample_bucket[0] += 1
                    sample_bucket[1] += first_pair
                    sample_bucket[2] += start_date_after
                    sample_bucket[3] += start_date_after and first_pair

    # Counts from the Dataverse V2 deposit. The other-notice baseline uses its
    # earliest notice of any type, including corrections and expressions of concern.
    observed = {cohort: (counts[cohort],) + tuple(
        sum(bucket[index] for group, bucket in full.items() if group[0] == cohort)
        for index in range(1, 4)
    ) for cohort in counts}
    published = {"retracted": (999842, 979533, 330834, 323756),
                 "other_notice": (202543, None, 116448, 115733)}
    for cohort, target in published.items():
        if any(value != actual for value, actual in zip(target, observed[cohort]) if value is not None):
            raise ValueError(f"Published baseline differs for {cohort}: {observed[cohort]}")
    result = {"input_sha256": INPUT_HASHES, "sample": summarize(sample), "full": summarize(full)}
    (args.out / "expected.json").write_text(json.dumps(result, indent=2) + "\n", encoding="utf-8")
    print(f"Prepared {sum(counts.values()):,} source rows and {sum(row[0] for row in sample.values())} sample rows")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--citations", type=Path, required=True, help="Dataverse post_retraction_citations.csv.gz")
    parser.add_argument("--controls", type=Path, required=True, help="Dataverse unfiltered_list_citations.csv.gz")
    parser.add_argument("--watch", type=Path, required=True, help="pinned December Retraction Watch CSV or ZIP")
    parser.add_argument("--out", type=Path, required=True, help="directory for generated replay files")
    build(parser.parse_args())
