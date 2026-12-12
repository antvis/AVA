"""Regressions for the evidence candidate gate."""

import tempfile
import unittest
from pathlib import Path

from find_evidence import mark_character_fallback, prepare_case


class CharacterFallbackTest(unittest.TestCase):
    def test_requires_one_shared_stem_and_character_overlap(self):
        rows = [
            {"matched_words": 3, "char_similarity": 0.6},
            {"matched_words": 1, "char_similarity": 0.25},
            {"matched_words": 1, "char_similarity": 0.13},
            {"matched_words": 0, "char_similarity": 0.5},
        ]
        mark_character_fallback(rows)
        self.assertEqual([row["character_fallback"] for row in rows], [0, 1, 0, 0])

    def test_absolute_floor_blocks_a_weak_single_match(self):
        rows = [{"matched_words": 1, "char_similarity": 0.11}]
        mark_character_fallback(rows)
        self.assertEqual(rows[0]["character_fallback"], 0)


class ArxivEvidenceScopeTest(unittest.TestCase):
    def test_main_results_keep_appendix_table_as_context(self):
        html = """
        <meta charset="utf-8">
        <div id="watermark-tr">arXiv:2301.12345v1</div>
        <article class="ltx_document">
        <section id="S3"><table class="ltx_tabular" id="primary"><caption>Table 1: Main results.</caption>
        <tr><th>Model</th><th>Cross-Domain Step SR</th></tr>
        <tr><td>Delta</td><td id="primary-score">39.6</td></tr></table></section>
        <section id="A4"><table class="ltx_tabular" id="appendix"><caption>Table 2: Success rate over seeds.</caption>
        <tr><th>Model</th><th>Cross-Domain (%)</th></tr>
        <tr><td>Delta</td><td id="appendix-score">39.6±0.2</td></tr></table></section>
        </article>
        """
        case = {"id": "check", "cited": "paper.html", "cited_doi": "10.48550/arxiv.2301.12345"}
        claim = "Delta had a 39.6% cross-domain step success rate in the main results."
        with tempfile.TemporaryDirectory() as directory:
            papers = Path(directory)
            (papers / "paper.html").write_text(html, encoding="utf-8")
            rows = {row["passage_id"]: row for row in prepare_case({**case, "claim": claim}, papers, False)}
            self.assertEqual(rows["primary"]["section_match"], 1)
            self.assertNotIn("table_match_url", rows["primary"])
            self.assertNotIn("table_match_url", rows["appendix"])
            claim = claim.replace("in the main results", "in the appendix")
            rows = {row["passage_id"]: row for row in prepare_case({**case, "claim": claim}, papers, False)}
            self.assertTrue(rows["appendix"]["table_match_url"].endswith("#appendix-score"))


if __name__ == "__main__":
    unittest.main()
