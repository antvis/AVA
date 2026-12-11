"""Regressions for ambiguous numeric cells and repeated percentages."""

import tempfile
import unittest
from pathlib import Path

from bs4 import BeautifulSoup

from arxiv_tables import match_table, parse_table
from find_evidence import arxiv_passages, load_arxiv_html, normalized, stemmed_terms


def scope_words(text):
    return (word for word in stemmed_terms(text) if word.isalpha())


def match(html, claim, *, step_task_rates=False):
    table = parse_table(BeautifulSoup(html, "html.parser").table, step_task_rates=step_task_rates)
    return match_table(table, normalized(claim), scope_words)


class TableEvidenceTest(unittest.TestCase):
    def test_raw_score_distinguishes_equal_values_and_similar_model_names(self):
        table = """
        <table><caption>Comparison of macro-averaged metrics.</caption>
        <tr><th>Model</th><th>Acc.</th><th>Prec.</th><th>Rec.</th><th>F1</th></tr>
        <tr><td>o1-mini</td><td>0.84</td><td>0.84</td><td>0.84</td><td id="mini">0.84</td></tr>
        <tr><td>o1</td><td>0.84</td><td id="precision">0.84</td><td>0.84</td><td id="f1">0.84</td></tr></table>
        """
        hit = match(table, "The o1 judge reported a macro F1 of 0.84.")
        self.assertEqual((hit["table_anchor"], hit["table_metric"], hit["table_value_kind"]), ("f1", "macro f1", "score"))
        self.assertEqual(match(table, "o1 reported a precision of 0.84.")["table_anchor"], "precision")
        self.assertFalse(match(table, "o1 reported a micro F1 of 0.84."))
        self.assertFalse(match(table, "o1 reported an F1 of 84%."))

    def test_composite_system_labels_keep_the_retriever_and_model_size(self):
        table = """
        <table><caption>Retrieval system scores.</caption>
        <tr><th>System</th><th>F1</th></tr>
        <tr><td>BM25_Delta-7B</td><td id="small">0.68</td></tr>
        <tr><td>BM25_Delta-13B</td><td id="large">0.68</td></tr>
        <tr><td>TF12_Delta-13B</td><td id="other-retriever">0.68</td></tr></table>
        """
        self.assertEqual(match(table, "BM25 with Delta-13B produced an F1 of 0.68.")["table_anchor"], "large")
        self.assertEqual(match(table, "TF12 with Delta-13B produced an F1 of 0.68.")["table_anchor"],
                         "other-retriever")
        self.assertFalse(match(table, "BM25 with Delta produced an F1 of 0.68."))

    def test_row_spanning_headers_keep_the_metric_and_split(self):
        table = """
        <table><caption>Held-out scores for fine-tuned Delta-13B.</caption>
        <tr><td rowspan="2">Split</td><td>Element</td><td>Text</td><td rowspan="2">Overall</td></tr>
        <tr><td>IoU</td><td>F1</td></tr>
        <tr><td>Category</td><td id="wrong-metric">28.7</td><td id="right">28.7</td><td>24.0</td></tr>
        <tr><td>Website</td><td>28.7</td><td>22.5</td><td>19.0</td></tr></table>
        """
        claim = "For fine-tuned Delta-13B in the category split, text F1 was 28.7."
        hit = match(table, claim)
        self.assertEqual((hit["table_anchor"], hit["table_column"], hit["table_metric"]),
                         ("right", "Text / F1", "f1"))
        self.assertFalse(match(table, claim.replace("category", "website")))
        self.assertFalse(match(table, claim.replace("Delta-13B", "Delta-7B")))
        self.assertFalse(match(table, claim.replace("F1", "precision")))

    def test_grouped_pass_rate_keeps_level_and_context_labels(self):
        table = """
        <table><caption>Constraint pass rate for the planning models.</caption>
        <tr><td></td><td colspan="2">Direct planning</td><td colspan="2">Two-stage planning</td></tr>
        <tr><td></td><td colspan="2">Public tasks</td><td colspan="2">Private tasks</td></tr>
        <tr><td>Task set</td><td>Context 16k</td><td>Context 32k</td><td>Context 16k</td><td>Context 32k</td></tr>
        <tr><td>L2</td><td>2.7</td><td>1.3</td><td id="comparison">2.7</td><td id="target">2.7</td></tr>
        <tr><td>L3</td><td>2.7</td><td>1.3</td><td>2.7</td><td id="wrong-level">2.7</td></tr></table>
        """
        hit = match(table, "In two-stage planning on L2 at 32k, the constraint pass rate was 2.7%.")
        self.assertEqual((hit["table_anchor"], hit["table_column"]),
                         ("target", "Two-stage planning / Private tasks / Context 32k"))
        self.assertFalse(match(table, "In two-stage planning at 32k, the constraint pass rate was 2.7%."))

    def test_multiple_scores_in_one_cell_follow_the_metric_order(self):
        table = """
        <table><caption>Task and scenario goal completion scores (TGC | SGC).</caption>
        <tr><td></td><td>Test-N</td><td>Test-C</td></tr>
        <tr><td>Agent</td><td>TGC | SGC</td><td>TGC | SGC</td></tr>
        <tr><td>Delta</td><td id="normal">44.6 | 23.2</td><td>23.2 | 7.9</td></tr>
        <tr><td>Beta</td><td>22.6 | 7.9</td><td>22.1 | 5.9</td></tr></table>
        """
        claim = "On Test-N, Delta reported a scenario goal completion score of 23.2."
        hit = match(table, claim)
        self.assertEqual((hit["table_anchor"], hit["table_metric"], hit["table_value"]),
                         ("normal", "scenario goal completion", "23.2"))
        self.assertEqual(hit["table_paired_values"], "task goal completion 44.6 · scenario goal completion 23.2")
        self.assertEqual(match(table, claim.replace("scenario goal completion", "SGC"))["table_anchor"], "normal")
        self.assertFalse(match(table, claim.replace("scenario goal completion", "task goal completion")))
        self.assertFalse(match(table, claim.replace("Test-N", "Test-C")))
        self.assertFalse(match(table.replace("44.6 | 23.2", "44.6 | 23.2 | 8"), claim))
        self.assertFalse(match(table.replace("44.6 | 23.2", "44.6 / 23.2"), claim))
        self.assertFalse(match(table.replace("Task and scenario goal completion scores", "Two scores"), claim))

    def test_visible_scores_ignore_latexml_padding_and_use_documented_short_labels(self):
        table = """
        <table><caption>F1, Precision and Recall scores for the predictor.</caption>
        <tr><td></td><td>Test-N</td><td>Test-C</td></tr>
        <tr><td>Model</td><td>F1 | P | R</td><td>F1 | P | R</td></tr>
        <tr><td>Delta</td><td>80 | 81 | 79</td>
        <td id="test-c">71<span class="ltx_phantom">x</span> | 74 | 71</td></tr></table>
        """
        claim = "On Test-C, Delta reported a recall of 71."
        hit = match(table, claim)
        self.assertEqual((hit["table_anchor"], hit["table_metric"], hit["table_paired_values"]),
                         ("test-c", "recall", "f1 71 · precision 74 · recall 71"))
        self.assertFalse(match(table, claim.replace("recall", "precision")))
        self.assertFalse(match(table.replace("Precision and Recall", "other metrics"), claim))

    def test_subscript_rate_columns_recover_scored_rows_and_keep_benchmarks_separate(self):
        table = """
        <table><caption>Success Rates (SR) on PhoneBench and WebBench.</caption>
        <thead>
        <tr><th>Agent</th><th>Input</th><th>SR<sub>PhoneBench</sub></th><th>SR<sub>WebBench</sub></th></tr>
        <tr><th>Human</th><th>screen</th><th id="human-phone">80.0</th><th>100.0</th></tr>
        <tr><th>Beta</th><th>screen</th><th>15.5</th><th id="beta-web">66.1</th></tr>
        </thead>
        <tbody><tr><td>Delta</td><td>a11y tree</td><td>67.7</td><td id="delta-web">67.7</td></tr>
        <tr><td>Delta</td><td>SoM (screen + a11y tree)</td><td>29.8</td>
        <td id="delta-som-web">67.7</td></tr></tbody></table>
        """
        human = "On PhoneBench, the human using the screen achieved a success rate of 80.0%."
        delta = "On WebBench, Delta using an accessibility tree achieved a success rate of 67.7%."
        self.assertEqual(match(table, human)["table_anchor"], "human-phone")
        self.assertEqual(match(table, "On WebBench, Beta using the screen had a success rate of 66.1%.")["table_anchor"],
                         "beta-web")
        self.assertEqual(match(table, delta)["table_anchor"], "delta-web")
        som = delta.replace("an accessibility tree", "SoM (screen and accessibility tree)")
        self.assertEqual(match(table, som)["table_anchor"], "delta-som-web")
        self.assertFalse(match(table, delta.replace("WebBench", "PhoneBench").replace("67.7%", "29.8%")))
        self.assertFalse(match(table, human.replace("PhoneBench", "WebBench")))
        self.assertFalse(match(table, delta.replace("On WebBench, ", "")))
        self.assertFalse(match(table, delta.replace("using an accessibility tree ", "")))

    def test_scoped_success_rate_rejects_conflicting_model_releases(self):
        table = """
        <table><caption>Success rates (SR) on PhoneBench and WebBench.</caption>
        <tr><th>Agent</th><th>Input</th><th>Base model</th>
        <th>SR<sub>PhoneBench</sub></th><th>SR<sub>WebBench</sub></th></tr>
        <tr><td>Delta</td><td>a11y tree</td><td>GPT-4 Turbo</td><td id="target">30.6</td><td>59.7</td></tr>
        <tr><td>Beta</td><td>a11y tree</td><td>Gemini 1.5 Pro</td><td>14.7</td><td>55.2</td></tr></table>
        """
        claim = "In PhoneBench, Delta with GPT-4 Turbo and an accessibility tree achieved a success rate of 30.6%."
        self.assertEqual(match(table, claim)["table_anchor"], "target")
        self.assertEqual(match(table, claim.replace("GPT-4 Turbo", "GPT4-T"))["table_anchor"], "target")
        for model in ("GPT-4.1", "GPT-4o", "Gemini 1.5 Pro"):
            with self.subTest(model=model):
                self.assertFalse(match(table, claim.replace("GPT-4 Turbo", model)))

    def test_plain_percentages_reject_conflicting_model_variants(self):
        table = """
        <table><caption>Success rate (%) on PhoneBench.</caption>
        <tr><th>Method</th><th>Gemini 1.5 Flash</th></tr>
        <tr><td>Delta</td><td id="target">57</td></tr></table>
        """
        claim = "On PhoneBench, Delta with Gemini 1.5 Flash achieved a 57% success rate."
        self.assertEqual(match(table, claim)["table_anchor"], "target")
        self.assertFalse(match(table, claim.replace("Flash", "Pro")))

        caption_only = table.replace("on PhoneBench.", "on PhoneBench with Gemini 1.5 Flash.")
        caption_only = caption_only.replace("<th>Gemini 1.5 Flash</th>", "<th>Overall</th>")
        self.assertEqual(match(caption_only, claim)["table_anchor"], "target")
        self.assertFalse(match(caption_only, claim.replace("Flash", "Pro")))

        gpt_table = table.replace("Gemini 1.5 Flash", "GPT-4o")
        gpt_claim = claim.replace("Gemini 1.5 Flash", "GPT-4o")
        self.assertEqual(match(gpt_table, gpt_claim)["table_anchor"], "target")
        self.assertFalse(match(gpt_table, gpt_claim.replace("GPT-4o", "GPT-4o mini")))

    def test_named_score_filters_conditions_before_looking_for_its_value(self):
        table = """
        <table><caption>Agent evaluation.</caption>
        <tr><th>Model</th><th>Offline Macro F1</th><th>Online Macro F1</th><th>Online Micro F1</th></tr>
        <tr><td>Delta</td><td>0.84</td><td id="delta-online">0.62</td><td>0.84</td></tr>
        <tr><td>Beta</td><td>0.84</td><td>0.84</td><td>0.84</td></tr></table>
        """
        self.assertEqual(match(table, "Delta's online macro F1 was 0.62.")["table_anchor"], "delta-online")
        self.assertFalse(match(table, "Delta's online macro F1 was 0.84."))
        self.assertFalse(match(table, "Delta's online F1 was 0.84."))

    def test_repeated_metric_headers_use_the_parenthesized_split(self):
        table = """
        <table><caption>Accuracy in the benchmark.</caption>
        <thead><tr><th>Model</th><th>Accuracy</th><th>Accuracy</th></tr></thead>
        <tbody><tr><td></td><td>(seed)</td><td>(expanded)</td></tr>
        <tr><td>Delta</td><td id="seed">29.7</td><td id="expanded">29.7</td></tr>
        <tr><td>Beta</td><td>19.1</td><td>18.7</td></tr></tbody></table>
        """
        hit = match(table, "Delta scored 29.7% accuracy on seed tasks.")
        self.assertEqual((hit["table_anchor"], hit["table_column"]), ("seed", "Accuracy / (seed)"))
        self.assertFalse(match(table, "Delta scored 29.7% accuracy."))

    def test_step_and_whole_task_rates_use_the_documented_columns(self):
        table = """
        <table><caption>Held-out benchmark scores.</caption>
        <thead><tr><th></th><th colspan="2">Cross-Task</th><th colspan="2">Cross-Domain</th></tr>
        <tr><th>Model</th><th>Step SR</th><th>SR</th><th>Step SR</th><th>SR</th></tr></thead>
        <tr><td>Delta</td><td>42.0</td><td>2.0</td><td id="step">39.6</td><td id="task">2.0</td></tr>
        <tr><td>Beta</td><td>42.0</td><td>3.0</td><td>41.1</td><td>3.0</td></tr></table>
        """
        claim = "In the cross-domain setup, Delta completed 2.0% of entire tasks."
        self.assertEqual(match(table, claim, step_task_rates=True)["table_anchor"], "task")
        self.assertFalse(match(table, claim))
        self.assertFalse(match(table, claim.replace("2.0%", "3.0%"), step_task_rates=True))
        hit = match(table, "Delta's cross-domain step success rate was 39.6%.", step_task_rates=True)
        self.assertEqual((hit["table_anchor"], hit["table_metric"]), ("step", "step success rate"))

    def test_resolve_rate_respects_the_context_budget(self):
        table = """
        <table><caption>Model resolve rates with BM25 retrieval.</caption>
        <tr><th>Model</th><th>13k</th><th>27k</th><th>50k</th></tr>
        <tr><td>Delta 2</td><td>1.96</td><td id="expected">1.87</td><td>1.22</td></tr>
        <tr><td>Bench-Llama</td><td>0.70</td><td>0.31</td><td>0.00</td></tr></table>
        """
        claim = "With a 27k limit for BM25 retrieval, Delta 2 resolved 1.87% of the Bench tasks."
        self.assertEqual(match(table, claim)["table_anchor"], "expected")
        self.assertFalse(match(table, claim.replace("27k", "13k")))

    def test_count_over_total_with_explicit_percentage(self):
        table = """
        <table><caption>Question outcomes under the two-hour limit.</caption>
        <thead><tr><th>Total questions in campaign</th><th>1,255∗</th></tr></thead>
        <tbody>
        <tr><td>Solved by human</td><td id="solved">367 / 1,255 (29.2%)</td></tr>
        <tr><td>Human timeout</td><td>888 / 1,255 (70.8%)</td></tr></tbody></table>
        """
        claim = "In the two-hour evaluation, human solvers answered 29.2% of questions."
        hit = match(table, claim)
        self.assertEqual((hit["table_anchor"], hit["table_row"], hit["table_column"], hit["table_value"]),
                         ("solved", "Solved by human", "", "367 / 1,255 (29.2%)"))
        self.assertIn("Total questions in campaign\t1,255∗",
                      parse_table(BeautifulSoup(table, "html.parser").table).text)
        self.assertFalse(match(table, claim.replace("29.2%", "367%")))

    def test_trial_fraction_needs_denominator_and_documented_metric(self):
        table = r"""
        <table class="ltx_tabular" id="transfer"><caption>Transfer results. Fractions count successful trials.</caption>
        <tr><th>Agent</th><th>Compass</th><th>Bucket</th></tr>
        <tr><td>Delta</td><td id="compass">30 (<math alttext="\nicefrac{{2}}{{3}}">
        <semantics><mrow><mn>𝟐</mn><mo>/</mo><mn>𝟑</mn></mrow>
        <annotation encoding="application/x-tex">\nicefrac{{2}}{{3}}</annotation></semantics>
        </math>)</td><td>31 (1/3)</td></tr>
        <tr><td>Beta</td><td>28 (1/3)</td><td>29 (2/3)</td></tr></table>
        """
        claim = "Delta made a compass in two out of three transfer attempts."
        with tempfile.TemporaryDirectory() as directory:
            paper = Path(directory) / "paper.html"
            paper.write_text(f'<div id="watermark-tr">arXiv:2301.12345v1</div>'
                             f'<article class="ltx_document">{table}</article>', encoding="utf-8")
            article, _, _ = load_arxiv_html(paper)
        passage, = arxiv_passages(article)
        hit = match_table(passage.table, normalized(claim), scope_words)
        self.assertEqual((hit["table_anchor"], hit["table_metric"]), ("compass", "trial_fraction"))
        self.assertFalse(match(table, "Delta made a compass in two out of four trials."))
        self.assertFalse(match(table.replace("Fractions count successful trials.", ""), claim))
        self.assertFalse(match(table, "Delta made a compass in two out of three questions."))

    def test_explicit_search_setting_disambiguates_the_same_value(self):
        table = """
        <table><caption>Game of 24 results.</caption>
        <tr><th>Method</th><th>Success</th></tr>
        <tr><td>ToT (b=1)</td><td id="greedy">74%</td></tr>
        <tr><td>ToT (b=5)</td><td id="wide"><math><munder accentunder="true">
        <mrow><mn>74</mn><mo>%</mo></mrow><mo>¯</mo></munder></math></td></tr></table>
        """
        claim = "On Game of 24, Tree of Thoughts reached 74% success when b = 5."
        self.assertEqual(match(table, claim)["table_anchor"], "wide")
        self.assertFalse(match(table, claim.replace("b = 5", "b = 2")))

    def test_count_and_rate_cells_follow_their_own_panel_headers(self):
        table = """
        <table><caption>Web agent benchmark results.</caption>
        <tr><th></th><th>Shopping</th><th>Recipes</th></tr>
        <tr><td>Delta</td><td id="shopping">8 (40%)</td><td>3 (15%)</td></tr>
        <tr><th></th><th>News</th><th>Google</th></tr>
        <tr><th></th><th></th><th>Search</th></tr>
        <tr><td>Delta</td><td>2 (10%)</td><td id="search">8 (40%)</td></tr></table>
        """
        result = match(table, "Delta achieved a 40% success rate on Google Search.")
        self.assertEqual((result["table_anchor"], result["table_column"], result["table_value"]),
                         ("search", "Google / Search", "8 (40%)"))
        self.assertFalse(match(table, "Delta achieved an 8% success rate on Google Search."))
        self.assertFalse(match(table, "Delta achieved a 40% success rate."))

    def test_count_columns_are_scoped_and_ignore_hidden_math_annotations(self):
        table = """
        <table><caption>Agent benchmark specifications.</caption>
        <tr><th>Benchmark</th><th># Task Templates</th><th>Success Rate (%)</th></tr>
        <tr><td>Delta</td><td id="count"><math><semantics><mn>1,230</mn>
        <annotation encoding="application/x-tex">1,230</annotation></semantics></math></td><td>35</td></tr>
        <tr><td>Beta</td><td>35</td><td id="beta">60</td></tr></table>
        """
        result = match(table, "Delta has 1,230 task templates in the benchmark.")
        self.assertEqual((result["table_anchor"], result["table_metric"], result["table_value"]), ("count", "count", "1,230"))
        self.assertFalse(match(table, "Delta has 35 task templates in the benchmark."))
        self.assertFalse(match(table, "The benchmark has 1,230 episodes."))

    def test_paired_scores_follow_documented_order(self):
        table = r"""
        <table><caption>Agent results. “A/B” indicates that both “progress rate” and “success rate” are reported.</caption>
        <tr><th>Model</th><th>Browser</th></tr>
        <tr><td>Delta</td><td id="pair">\textbf{39.4}/\textbf{15.1}</td></tr></table>
        """
        hit = match(table, "Delta's success rate in the browser was 15.1%.")
        self.assertEqual((hit["table_anchor"], hit["table_metric"], hit["table_value"]), ("pair", "success rate", "15.1"))
        self.assertEqual(hit["table_paired_values"], "progress rate 39.4 · success rate 15.1")
        self.assertFalse(match(table, "Delta's success rate in the browser was 39.4%."))
        self.assertFalse(match(table, "Delta's progress rate and success rate in the browser were 39.4% and 15.1%."))
        unlabelled = table.replace("“A/B” indicates that both “progress rate” and “success rate” are reported.", "")
        self.assertFalse(match(unlabelled, "Delta's success rate in the browser was 15.1%."))

    def test_same_value_with_stronger_row_and_column_context(self):
        broad = """
        <table><caption>Benchmark success rate (%) for agent workflows across apps.</caption>
        <tr><th>Model</th><th>Workflow success rate</th></tr>
        <tr><td>Delta</td><td>6.57</td></tr></table>
        """
        precise = """
        <table><caption>Agent benchmark results.</caption>
        <tr><th>Task subset</th><th>Success rate (%)</th></tr>
        <tr><td>Multi-app workflow</td><td id="precise">6.57</td></tr></table>
        """
        claim = "The benchmark success rate on workflows across multiple apps was 6.57%."
        left, right = match(broad, claim), match(precise, claim)
        self.assertEqual(right["table_anchor"], "precise")
        self.assertGreater(right["table_scope_matches"], left["table_scope_matches"])

    def test_uncertainty_is_not_used_as_the_reported_score(self):
        table = r"""
        <table><caption>Agent success rate (%).</caption><tr><th>Model</th><th>Success rate (%)</th><th>SE</th></tr>
        <tr><td>Delta</td><td>18.3(\pm 3.47)</td><td>\pm 1.25</td></tr></table>
        """
        hit = match(table, "Delta's success rate averaged 18.3%.")
        self.assertEqual(hit["table_row"], "Model Delta")
        self.assertEqual(hit["table_value"], "18.3(± 3.47)")
        self.assertFalse(match(table, "Delta's success rate averaged 3.47%."))

    def test_equally_matching_cells_require_a_qualifier(self):
        table = """
        <table><caption>Agent success rate (%).</caption>
        <tr><th>Model</th><th>Offline</th><th>Online</th></tr>
        <tr><td>Delta</td><td id="offline">15</td><td id="online">15</td></tr></table>
        """
        self.assertFalse(match(table, "Delta's success rate was 15%."))
        hit = match(table, "Delta's online success rate was 15%.")
        self.assertEqual(hit["table_anchor"], "online")

    def test_equal_values_with_a_shared_row_link_require_a_group(self):
        table = """
        <table><caption>Success rate (%).</caption>
        <tr><th>Method</th><th>Public tasks</th><th>Private tasks</th></tr>
        <tr id="results"><td>Delta</td><td>57</td><td>57</td></tr></table>
        """
        self.assertFalse(match(table, "Delta achieved a 57% success rate."))
        hit = match(table, "Delta achieved a 57% success rate on private tasks.")
        self.assertEqual((hit["table_anchor"], hit["table_column"]), ("results", "Private tasks"))

    def test_panels_keep_shared_caption_and_distinct_pass_columns(self):
        html = """
        <figure><figcaption>Stream performance (%).</figcaption>
        <table class="ltx_figure_panel">
        <tr><td>Model</td><td colspan="2">Dependent stream</td></tr>
        <tr><td></td><td>1-SR</td><td>2-SR</td></tr>
        <tr><td>Delta</td><td id="first">50</td><td id="second">50</td></tr></table>
        <table class="ltx_figure_panel"><tr><td>Model</td><td>Conventional stream</td></tr>
        <tr><td>Delta</td><td>52</td></tr></table></figure>
        """
        hit = match(html, "Delta's success rate on the dependent stream's second pass (2-SR) was 50%.")
        self.assertEqual(hit["table_anchor"], "second")
        self.assertEqual(hit["table_column"], "Dependent stream / 2-SR")


if __name__ == "__main__":
    unittest.main()
