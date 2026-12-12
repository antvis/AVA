"""Find candidate passages in a local JATS article or an arXiv HTML paper."""

import argparse
import csv
import json
import math
import re
import unicodedata
import xml.etree.ElementTree as ET
from collections import Counter
from dataclasses import dataclass
from decimal import Decimal
from functools import cached_property, lru_cache
from pathlib import Path
from urllib.parse import quote, unquote, urlsplit, urlunsplit

import snowballstemmer
from bs4 import BeautifulSoup

from arxiv_tables import Table, documented_task_rates, html_text, match_table, parse_table
from evidence_reranker import EvidenceReranker
from extract_paper_refs import element_text, reference_doi


STOP_WORDS = set("a an and are as at be been being by can could for from had has have how in into is it its may more of on or our over such than that the their them then there these they this those to was we were what when where which while who will with would".split())
NUMBER = r"[+-]?(?:\d+(?:\.\d+)?|\.\d+)"
WORD_OR_NUMBER = re.compile(r"[a-z]+|" + NUMBER)
EFFECT = re.compile(
    rf"\b(?:smd|standardis[ez]ed mean difference|cohen'?s\s+d|hedges'?\s+g|d)\b"
    rf"\s*(?:\(\s*\d{{1,3}}\s*%\s*ci\s*\)\s*)?"
    rf"(?:(?:among|for|in)\b[^.;()0-9]{{1,100}}?\b(?:was|is|of)\s*|(?:=|:|was\b|is\b|of\b)\s*)?"
    rf"({NUMBER})(?![\d%]|\.\d)"
)
INTERVAL = re.compile(rf"\b(?:ci|confidence interval)\s*[:=,]?\s*\[?\s*({NUMBER})\s*(?:to\s+|,\s*|-\s*)({NUMBER})")
SENTENCE_BREAK = re.compile(r'(?<=[.!?])\s+(?=["“(]*[A-Z])')
MINUS = str.maketrans(dict.fromkeys("−‐‑–—", "-"))
ARXIV_WATERMARK = re.compile(r"arXiv:(\d{4}\.\d{4,5})(v[1-9]\d*)(?:\s|$)")
ARXIV_APPENDIX = re.compile(r"^A[1-9]\d*(?:\.|$)")
MAIN_RESULTS = re.compile(r"\bmain(?:\s+[\w-]+){0,2}\s+(?:results?|table)\b", re.I)
SUPPLEMENTARY = re.compile(r"\b(?:appendix|appendices|supplement(?:ary|al)?(?:\s+material)?)\b", re.I)
STEMMER = snowballstemmer.stemmer("english")
FIELDS = (
    "case_id", "reference_id", "cited_doi", "claim", "citation_url", "citation_binding", "status", "ordinal",
    "section", "passage_id", "passage_url", "anchor_kind", "text", "excerpt", "bm25", "matched_words",
    "estimate_matches", "interval_only_matches", "estimate_priority", "word_bm25", "word_matches",
    "section_match", "is_gold", "char_similarity", "character_fallback", "reranker_score",
    "table_match", "table_scope_matches", "table_row", "table_column", "table_value", "table_metric", "table_paired_values",
    "table_value_kind",
    "table_match_url", "rank_limit",
)


def normalized(text):
    return unicodedata.normalize("NFKC", text).lower().translate(MINUS).replace("’", "'")


def number(text):
    return format(Decimal(text).normalize(), "f")


def terms(text):
    for word in WORD_OR_NUMBER.findall(normalized(text)):
        if word[0].isdigit() or word[0] in "+-.":
            yield number(word)
        elif len(word) > 1 and word not in STOP_WORDS:
            yield word


@lru_cache(maxsize=40000)
def stem(word):
    return STEMMER.stemWord(word) if word.isalpha() else word


def stemmed_terms(text):
    return (stem(word) for word in terms(text))


@lru_cache(maxsize=40000)
def word_fragments(word):
    return frozenset(word[start:start + size]
                     for size in (3, 4, 5) for start in range(len(word) - size + 1))


def character_fragments(words):
    return frozenset(part for word in words if word.isalpha() for part in word_fragments(word))


def statistics(text):
    text = normalized(text)
    estimates = {number(match) for match in EFFECT.findall(text)}
    interval_bounds = {number(bound) for interval in INTERVAL.findall(text) for bound in interval}
    return estimates, interval_bounds


class PassageIndex:
    """Rank within one known cited document using BM25 and explicit estimate matches."""

    def __init__(self, texts, tokenizer=stemmed_terms):
        self.tokenizer = tokenizer
        self.words = [Counter(tokenizer(text)) for text in texts]
        self.stats = [statistics(text) for text in texts]
        self.lengths = [sum(words.values()) for words in self.words]
        self.average_length = sum(self.lengths) / max(1, len(self.lengths)) or 1
        self.document_frequency = Counter(word for words in self.words for word in words)

    @cached_property
    def fragments(self):
        return [character_fragments(words) for words in self.words]

    def features(self, claim):
        query = set(self.tokenizer(claim))
        claim_estimates, _ = statistics(claim)
        document_count = len(self.words)
        idf = {
            word: math.log1p((document_count - freq + 0.5) / (freq + 0.5))
            for word in query if (freq := self.document_frequency[word])
        }
        for words, length, (estimates, bounds) in zip(self.words, self.lengths, self.stats):
            shared = sorted(query.intersection(words))
            length_penalty = 1.2 * (0.25 + 0.75 * length / self.average_length)
            score = sum(idf[word] * 2.2 * words[word] / (words[word] + length_penalty) for word in shared)
            lexical_count = sum(word.isalpha() for word in shared)
            matches = claim_estimates & estimates
            bounds_only = (claim_estimates & bounds) - matches
            yield {
                "bm25": round(score, 10),
                "matched_words": lexical_count,
                "estimate_matches": ",".join(sorted(matches)),
                "interval_only_matches": ",".join(sorted(bounds_only)),
                "estimate_priority": int(bool(matches) and lexical_count >= 2),
            }


def scores(claim, word_index, stem_index):
    query = character_fragments(stemmed_terms(claim))
    for word_features, stem_features, parts in zip(
        word_index.features(claim), stem_index.features(claim), stem_index.fragments,
    ):
        scale = math.sqrt(len(query) * len(parts))
        similarity = len(query & parts) / scale if scale else 0.0
        yield {
            **stem_features,
            "word_bm25": word_features["bm25"],
            "word_matches": word_features["matched_words"],
            "char_similarity": similarity,
        }


def mark_character_fallback(rows):
    """Let a one-word match fill spare slots if its wording is also close."""
    peak = max((row["char_similarity"] for row in rows), default=0.0)
    cutoff = max(0.12, 0.35 * peak)
    for row in rows:
        row["character_fallback"] = int(row["matched_words"] == 1 and row["char_similarity"] >= cutoff)


def evidence_sentence(text, claim_words, features):
    """Show a verbatim sentence with the ranked match, alongside the parent paragraph."""
    desired_estimates = set(filter(None, features["estimate_matches"].split(",")))
    desired_bounds = set(filter(None, features["interval_only_matches"].split(",")))

    def score(sentence):
        estimates, bounds = statistics(sentence)
        return (
            len(estimates & desired_estimates),
            len((bounds - estimates) & desired_bounds),
            len(claim_words.intersection(stemmed_terms(sentence))),
        )

    return max(SENTENCE_BREAK.split(text), key=score)


def doi(text):
    raw = text.strip()
    resolver = re.match(r"https?://(?:dx\.)?doi\.org/([^?#]*)", raw, flags=re.I)
    value = unquote(resolver[1]) if resolver else re.sub(r"^doi:\s*", "", raw, flags=re.I)
    if not re.fullmatch(r"10\.\d+(?:\.\d+)*/\S+", value):
        return ""
    return re.sub(r"[A-Z]", lambda m: m[0].lower(), value)


def load_article(path):
    root = ET.parse(path).getroot()
    if root.tag == "article":
        return root
    articles = root.findall("article")
    if len(articles) == 1:
        return articles[0]
    raise ValueError(f"Expected one JATS article in {path}")


@dataclass(frozen=True)
class Passage:
    text: str
    paragraph_id: str
    section_id: str
    section: str
    references: frozenset
    kind: str = "paragraph"
    table: Table | None = None


def passages(article, include_abstract=True):
    def visit(node, title, section_id):
        if node.tag == "sec":
            title = element_text(node.find("title")) or title
            section_id = node.get("id", section_id)
        if node.tag == "p":
            text = element_text(node)
            if text:
                references = frozenset(ref for item in node.findall(".//xref[@ref-type='bibr']")
                                       for ref in item.get("rid", "").split())
                yield Passage(text, node.get("id", ""), section_id, title, references)
            return
        for child in node:
            if child.tag != "ref-list":
                yield from visit(child, title, section_id)

    if include_abstract:
        for abstract in article.findall("./front/article-meta/abstract"):
            yield from visit(abstract, "Abstract", abstract.get("id", ""))
    body = article.find("body")
    if body is not None:
        yield from visit(body, "Body", body.get("id", ""))


def load_arxiv_html(path):
    document = BeautifulSoup(path.read_bytes(), "html.parser")
    article = document.select_one("article.ltx_document")
    identity = ARXIV_WATERMARK.match(html_text(document.select_one("#watermark-tr")))
    if not article or not identity:
        raise ValueError(f"Expected an arXiv HTML article with a version watermark in {path}")
    for formula in article.select("math"):
        if formula.find_parent(["table", "figcaption"]):
            continue  # The table reader uses visible MathML, including the displayed trial fractions.
        tex = formula.get("alttext") or html_text(formula.find("annotation", encoding="application/x-tex"))
        if tex:
            formula.replace_with(f" {tex} ")
    identifier, version = identity.groups()
    return article, f"10.48550/arxiv.{identifier}", f"https://arxiv.org/html/{identifier}{version}"


def arxiv_passages(article):
    step_task_rates = documented_task_rates(html_text(article))
    for node in article.select("p.ltx_p, table.ltx_tabular"):
        if node.find_parent(class_="ltx_bibliography"):
            continue
        abstract = node.find_parent(class_="ltx_abstract")
        section = abstract or node.find_parent("section")
        section_id = section.get("id", "") if section else ""
        heading = section.find(["h2", "h3", "h4", "h5", "h6"], recursive=False) if section else None
        title = "Abstract" if abstract else html_text(heading) or "Body"
        if node.name == "table":
            table = parse_table(node, step_task_rates=step_task_rates)
            if table and node.get("id"):
                title = SENTENCE_BREAK.split(table.caption, maxsplit=1)[0]
                yield Passage(table.text, node["id"], section_id, title, frozenset(), "table", table)
        else:
            text = html_text(node)
            if text:
                yield Passage(text, node.get("id", ""), section_id, title, frozenset())


def page_link(base, anchor):
    if not base or not anchor:
        return ""
    url = urlsplit(base)
    if url.scheme not in {"http", "https"} or not url.hostname or url.username or url.password:
        raise ValueError("Article page must be a public HTTP(S) URL")
    return urlunsplit(url._replace(fragment=quote(anchor, safe="")))


def bind_citation(case, directory, claim):
    if not case.get("citing"):
        cited_doi = doi(case.get("cited_doi") or "")
        if not cited_doi:
            raise ValueError(f"{case['id']}: a manually selected claim needs a valid cited_doi")
        return {
            "reference_id": case.get("reference_id") or "手工选定引文",
            "cited_doi": cited_doi,
            "citation_url": page_link(case.get("citing_page"), case.get("citing_paragraph")),
            "citation_binding": "manual",
        }

    citing = load_article(directory / case["citing"])
    reference_id = case["reference_id"]
    selected_id = case.get("citing_paragraph")
    contexts = [p for p in passages(citing, include_abstract=False)
                if reference_id in p.references and claim in p.text
                and (selected_id is None or p.paragraph_id == selected_id)]
    if len(contexts) != 1:
        raise ValueError(f"{case['id']}: claim must identify one paragraph containing {reference_id}")
    context = contexts[0]
    references = [r for r in citing.findall("./back/ref-list/ref") if r.get("id") == reference_id]
    if len(references) != 1:
        raise ValueError(f"{case['id']}: expected one bibliography entry for {reference_id}")
    return {
        "reference_id": reference_id,
        "cited_doi": doi(reference_doi(references[0])),
        "citation_url": page_link(case.get("citing_page"), context.paragraph_id or context.section_id),
        "citation_binding": "jats",
    }


def prepare_case(case, directory, include_text, reranker=None):
    claim = " ".join(case["claim"].split())
    if not claim:
        raise ValueError(f"{case['id']}: provide the part of the citing sentence you want to check")
    citation = {
        "case_id": case["id"], "claim": claim if include_text else "",
        **bind_citation(case, directory, claim),
    }
    expected_doi = citation["cited_doi"]
    if not expected_doi:
        yield {**citation, "status": "missing_reference_doi"}
        return
    cited_file = case.get("cited")
    if not cited_file or not (directory / cited_file).is_file():
        yield {**citation, "status": "full_text_missing"}
        return
    path = directory / cited_file
    is_arxiv = path.suffix.lower() in {".html", ".htm"}
    if is_arxiv:
        cited, actual_doi, cited_page = load_arxiv_html(path)
        source_passages = arxiv_passages(cited)
    else:
        cited = load_article(path)
        actual_doi = doi(cited.findtext("./front/article-meta/article-id[@pub-id-type='doi']", ""))
        cited_page = case.get("cited_page")
        source_passages = passages(cited)
    if actual_doi != expected_doi:
        yield {**citation, "status": "cited_doi_mismatch"}
        return

    body = None if is_arxiv else cited.find("body")
    candidates = list(source_passages)
    has_body = (any(passage.section != "Abstract" for passage in candidates) if is_arxiv else
                body is not None and any(element_text(paragraph) for paragraph in body.iter("p")))
    if not has_body:
        yield {**citation, "status": "full_text_missing"}
        return
    texts = [passage.text for passage in candidates]
    ranked_input = list(scores(claim, PassageIndex(texts, terms), PassageIndex(texts)))
    mark_character_fallback(ranked_input)
    if reranker:
        reranker.apply(claim, texts, ranked_input, known_paper=True)
    section_hint = case.get("section_hint", "").casefold()
    claim_words = set(stemmed_terms(claim))

    def scope_words(text):
        return (word for word in stemmed_terms(text) if word.isalpha())

    search_claim = normalized(claim)
    main_results = (is_arxiv and not section_hint and bool(MAIN_RESULTS.search(search_claim))
                    and not SUPPLEMENTARY.search(search_claim))
    table_matches = {}
    main_tables = set()
    for ordinal, (passage, features) in enumerate(zip(candidates, ranked_input), 1):
        if not passage.table or (main_results and ARXIV_APPENDIX.match(passage.section_id)):
            continue
        if main_results and features["matched_words"] >= 2 and MAIN_RESULTS.search(passage.section):
            scope = set(scope_words(passage.text)) - set(scope_words(passage.section))
            if len(scope & claim_words) >= 2:
                main_tables.add(ordinal)
        if hit := match_table(passage.table, search_claim, scope_words):
            anchor = hit.pop("table_anchor") or passage.paragraph_id
            table_matches[ordinal] = {**hit, "table_match_url": page_link(cited_page, anchor)}
    if not table_matches and not any(
        row["matched_words"] >= 2 or row["character_fallback"] or "reranker_score" in row for row in ranked_input
    ):
        yield {**citation, "status": "no_candidate_passage"}
        return

    for ordinal, (passage, features) in enumerate(zip(candidates, ranked_input), 1):
        yield {
            **citation, **features, **table_matches.get(ordinal, {}),
            "status": "candidate", "ordinal": ordinal, "section": passage.section,
            "passage_id": passage.paragraph_id or passage.section_id,
            "passage_url": page_link(cited_page, passage.paragraph_id or passage.section_id),
            "anchor_kind": passage.kind if passage.paragraph_id else "section" if passage.section_id else "",
            "section_match": int(
                ordinal in main_tables or (bool(section_hint) and passage.section.casefold() == section_hint)
            ),
            "text": passage.text if include_text else "",
            "excerpt": (evidence_sentence(passage.text, claim_words, features)
                        if include_text and passage.kind == "paragraph" else ""),
        }


def write_csv(path, rows):
    with path.open("w", encoding="utf-8", newline="") as stream:
        sink = csv.DictWriter(stream, fieldnames=FIELDS, lineterminator="\n")
        sink.writeheader()
        sink.writerows(rows)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("requests", type=Path, nargs="?", help="JSON array of citation review requests")
    parser.add_argument("--claim", help="check a sentence copied from your draft")
    parser.add_argument("--doi", help="DOI of the paper cited in the copied sentence")
    parser.add_argument("--cited", type=Path, help="local JATS XML or arXiv HTML of the cited paper")
    parser.add_argument("--cited-page", help="optional public article URL with JATS anchors")
    parser.add_argument("--papers", type=Path, help="directory for article files, defaults to the request file directory")
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--metadata-only", action="store_true", help="omit full-text excerpts and claims from CSV output")
    parser.add_argument("--reranker-model", type=Path, help="directory of the optional local CPU model")
    args = parser.parse_args()
    if args.requests:
        if any((args.claim, args.doi, args.cited, args.cited_page)):
            parser.error("Use either a request file or --claim and --doi")
        cases = json.loads(args.requests.read_text(encoding="utf-8-sig"))
        directory = args.papers or args.requests.parent
    else:
        if not (args.claim or "").strip() or not doi(args.doi or ""):
            parser.error("Provide a request file or --claim with a valid --doi")
        cases = [{"id": "my-draft", "claim": args.claim, "cited_doi": args.doi,
                  "cited": args.cited, "cited_page": args.cited_page}]
        directory = args.papers or Path.cwd()
    ids = {case["id"] for case in cases}
    if len(ids) != len(cases) or not ids:
        parser.error("Each request needs a unique id")
    sources = [directory / case[field] for case in cases for field in ("citing", "cited") if case.get(field)]
    if args.requests:
        sources.append(args.requests)
    if any(args.out.resolve() == path.resolve() for path in sources):
        parser.error("Output must be different from the input files")
    try:
        reranker = EvidenceReranker(args.reranker_model) if args.reranker_model else None
        rows = [row for case in cases for row in prepare_case(case, directory, not args.metadata_only, reranker)]
        write_csv(args.out, rows)
    except (OSError, ValueError) as error:
        parser.exit(1, f"{error}\n")
    print(f"Prepared {len(rows)} evidence rows from {len(cases)} selected claims")


if __name__ == "__main__":
    main()
