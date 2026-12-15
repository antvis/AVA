import hashlib
import json
import re
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock, patch

import httpx

from harbor_terminus.__main__ import evaluate, load
from harbor_terminus.reporting import summarize
from harbor_terminus.scoring import GATE_CAPS, RUBRICS, WEIGHTS, html_for_judge, score, validate_rating

CONFIGS = Path(__file__).resolve().parents[1] / "configs"


def perfect_rating():
    return {
        "reason": "Verified",
        "criteria": {
            code: {"status": "Scored", "grade": 4, "evidence": "Table 1", "rationale": "Checked", "issues": []}
            for code in WEIGHTS
        },
        "quality_gates": {code: {"triggered": False, "evidence": "Checked"} for code in GATE_CAPS},
    }


class RubricTest(unittest.TestCase):
    def test_judge_configs_and_prompt_tables_match_scorer(self):
        for path, version, totals in [
            ("judge-v1.toml", "1.0", [25, 20, 25, 15, 15]),
            ("judge-v2.toml", "2.0", [25, 12, 30, 13, 20]),
            ("judge.toml", "3.0", [20] * 5),
        ]:
            with self.subTest(version=version):
                judge = load(CONFIGS / path)
                self.assertEqual(judge["rubric_version"], version)
                prompt = (CONFIGS / judge["prompt"]).read_text(encoding="utf-8")
                self.assertEqual(prompt.splitlines()[0], f"# AVA 数据分析报告评分规则 v{version}")
                dimensions = re.findall(r"^### R\d .+?（(\d+) 分）", prompt, re.MULTILINE)
                self.assertEqual(list(map(int, dimensions)), totals)
                if version == "3.0":
                    self.assertEqual(RUBRICS[version], RUBRICS["2.0"])
                else:
                    self.assertEqual([sum(group.values()) for group in RUBRICS[version].values()], totals)
                rows = re.findall(r"^\| (R\d\.\d) [^|]+\| (\d+) \|", prompt, re.MULTILINE)
                expected = [item for group in RUBRICS[version].values() for item in group.items()]
                self.assertEqual([(code, int(weight)) for code, weight in rows], expected)
                gates = re.findall(r"^\| (G\d+) \| [^|]+\| (\d+) \|", prompt, re.MULTILINE)
                self.assertEqual([(code, int(cap)) for code, cap in gates], list(GATE_CAPS.items()))
                result = validate_rating(perfect_rating(), not_applicable=[], rubric_version=version)
                self.assertEqual(result["score"], 100)
                self.assertEqual([d["score"] for d in result["dimensions"].values()], totals)

    def test_legacy_default_and_renormalized_scores(self):
        rating = perfect_rating()
        rating["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        rating["criteria"]["R3.2"].update(status="Missing", grade=0)
        v1 = validate_rating(rating, not_applicable=["R4.4"])
        v2 = validate_rating(rating, not_applicable=["R4.4"], rubric_version="2.0")
        self.assertEqual((v1["rubric_version"], v1["applicable_weight"], v1["score"]), ("1.0", 96, 92.71))
        self.assertEqual((v2["rubric_version"], v2["applicable_weight"], v2["score"]), ("2.0", 98, 90.82))
        self.assertEqual(v2["dimensions"]["insight"]["score"], 21)
        self.assertEqual(v2["verification_coverage"], 100)

    def test_v3_redistributes_only_within_dimension(self):
        rating = perfect_rating()
        rating["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        for code in ("R4.1", "R4.2", "R4.3"):
            rating["criteria"][code]["grade"] = 3
        result = validate_rating(rating, not_applicable=["R4.4"], rubric_version="3.0")
        self.assertEqual([d["score"] for d in result["dimensions"].values()], [20, 20, 20, 15, 20])
        self.assertEqual(result["dimensions"]["narrative"]["applicable_weight"], 20)
        self.assertEqual((result["applicable_weight"], result["score"]), (100, 95))
        json.dumps(result)

    def test_v3_unknown_missing_and_gate_bounds_follow_effective_weights(self):
        rating = perfect_rating()
        rating["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        rating["criteria"]["R4.1"].update(status="Unverifiable", grade=None)
        rating["criteria"]["R2.2"].update(status="Missing", grade=0)
        rating["criteria"]["R5.4"]["grade"] = 3
        for code in ("G02", "G05"):
            rating["quality_gates"][code]["triggered"] = True
        result = validate_rating(rating, not_applicable=["R4.4"], rubric_version="3.0")
        self.assertIsNone(result["score"])
        self.assertEqual(result["verification_coverage"], 92.73)
        self.assertEqual(result["dimensions"]["narrative"]["score_range"], [12.73, 20])
        self.assertEqual(result["raw_score_range"], [86.48, 93.75])
        self.assertEqual(result["score_range"], [49, 49])

    def test_v3_sums_exact_points_before_rounding_and_capping(self):
        rating = perfect_rating()
        rating["criteria"]["R4.4"].update(status="Not Applicable", grade=None)
        rating["criteria"]["R3.4"]["grade"] = 3
        rating["criteria"]["R4.2"]["grade"] = 3
        rating["quality_gates"]["G05"]["triggered"] = True
        result = validate_rating(rating, not_applicable=["R4.4"], rubric_version="3.0")
        self.assertEqual(result["dimensions"]["insight"]["score"], 18.67)
        self.assertEqual(result["dimensions"]["narrative"]["score"], 18.64)
        # 100 - 4/3 - 15/11, not the sum of the displayed dimension scores.
        self.assertEqual(result["raw_score"], 97.30)
        self.assertEqual(result["score"], 69)

    def test_v3_whole_dimension_excluded_or_no_applicable_items(self):
        rating = perfect_rating()
        rating["criteria"]["R2.2"]["grade"] = 0
        excluded = list(RUBRICS["3.0"]["insight"])
        for code in excluded:
            rating["criteria"][code].update(status="Not Applicable", grade=None)
        result = validate_rating(rating, not_applicable=excluded, rubric_version="3.0")
        self.assertIsNone(result["dimensions"]["insight"]["score"])
        self.assertEqual((result["applicable_weight"], result["score"]), (80, 93.75))
        for item in rating["criteria"].values():
            item.update(status="Not Applicable", grade=None)
        result = validate_rating(rating, not_applicable=list(WEIGHTS), rubric_version="3.0")
        self.assertEqual(result["applicable_weight"], 0)
        self.assertIsNone(result["score_range"])
        self.assertIsNone(result["verification_coverage"])

    def test_unknown_scores_keep_ranges_and_use_lowest_gate(self):
        rating = perfect_rating()
        rating["criteria"]["R3.2"].update(status="Unverifiable", grade=None)
        rating["criteria"]["R2.2"].update(status="Missing", grade=0)
        rating["criteria"]["R5.4"]["grade"] = 3
        for code in ("G02", "G05"):
            rating["quality_gates"][code]["triggered"] = True
        result = validate_rating(rating, not_applicable=[], rubric_version="2.0")
        self.assertIsNone(result["score"])
        self.assertEqual(result["verification_coverage"], 91)
        self.assertEqual(result["raw_score_range"], [86.75, 95.75])
        self.assertEqual(result["score_range"], [49, 49])

    def test_applicability_and_version_validation(self):
        rating = perfect_rating()
        for version in ("4.0", 2.0, None):
            with self.assertRaisesRegex(ValueError, "rubric_version"):
                validate_rating(rating, not_applicable=[], rubric_version=version)
        for item in rating["criteria"].values():
            item.update(status="Not Applicable", grade=None)
        with self.assertRaisesRegex(ValueError, "applicability"):
            validate_rating(rating, not_applicable=[], rubric_version="2.0")
        result = validate_rating(rating, not_applicable=list(WEIGHTS), rubric_version="2.0")
        self.assertEqual(result["applicable_weight"], 0)
        for key in ("score", "score_range", "verification_coverage"):
            self.assertIsNone(result[key])

    def test_summaries_separate_rubrics_and_execution_only(self):
        trial = {"dataset": "d", "variant": "a", "status": "scored"}
        summaries = summarize([
            {**trial, "score": 60},
            {**trial, "rubric_version": "2.0", "score": 90},
            {**trial, "rubric_version": "3.0", "score": 75},
            {**trial, "rubric_version": "1.0", "score": 80},
            {**trial, "status": "executed"},
        ])["summaries"]
        means = [(s.get("rubric_version"), s["mean_score"]) for s in summaries]
        self.assertEqual(means, [(None, None), ("1.0", 70), ("2.0", 90), ("3.0", 75)])


class JudgeVersionTest(unittest.IsolatedAsyncioTestCase):
    async def test_empty_report_and_mismatched_prompt_skip_judge(self):
        client = AsyncMock()
        inputs = {"not_applicable": ["R4.4"]}
        for kwargs, version, weight in [
            ({}, "1.0", 96), ({"rubric_version": "2.0"}, "2.0", 98), ({"rubric_version": "3.0"}, "3.0", 100),
        ]:
            result = await score(client, "judge", "custom", " ", [], inputs, **kwargs)
            self.assertEqual((result["rubric_version"], result["applicable_weight"]), (version, weight))
            self.assertEqual(result["score"], 0)
            self.assertTrue(result["quality_gates"]["G04"]["triggered"])
        prompt = (CONFIGS / "report-judge.md").read_text(encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "rubric_version"):
            await score(client, "judge", prompt, "<html>", [], inputs, rubric_version="2.0")
        client.post.assert_not_awaited()

    async def test_job_records_version_in_all_scoring_outputs(self):
        async def capture(browser, html, path, config):
            path.write_bytes(b"image")

        rating = perfect_rating()
        rating["criteria"]["R3.2"]["grade"] = 0
        response = httpx.Response(200, json={"choices": [{"message": {"content": json.dumps(rating)}}]})
        with (
            tempfile.TemporaryDirectory() as folder,
            patch("harbor_terminus.__main__.required_env", return_value="test"),
            patch("harbor_terminus.runner.run", return_value="<html>Report</html>"),
            patch("harbor_terminus.__main__.capture", capture),
            patch("harbor_terminus.__main__.async_playwright") as playwright,
            patch("httpx.AsyncClient") as client,
        ):
            playwright.return_value.__aenter__.return_value.chromium.launch = AsyncMock()
            client.return_value.__aenter__.return_value.post = AsyncMock(return_value=response)
            root = Path(folder)
            (root / "cases").mkdir()
            (root / "cases/dataset.toml").write_text('tasks = ["one"]')
            legacy = root / "legacy.toml"
            legacy.write_text(f'''prompt = "{CONFIGS}/report-judge.md"
model_env = "JUDGE_MODEL"
base_url_env = "JUDGE_BASE_URL"
api_key_env = "JUDGE_API_KEY"
timeout_sec = 1
''')
            for judge, version, expected in [
                (legacy, "1.0", 93), (CONFIGS / "judge-v2.toml", "2.0", 91), (CONFIGS / "judge.toml", "3.0", 94),
            ]:
                job = root / "job.toml"
                job.write_text(f'''datasets = ["cases"]
terminus = "{CONFIGS}/terminus.toml"
capture = "{CONFIGS}/capture.toml"
judge = "{judge}"
output = "runs-{version}"
[[variants]]
name = "base"
''')
                self.assertEqual(await evaluate(job, None, backend="local"), 0)
                run, = (root / f"runs-{version}").iterdir()
                trial = run / "base/cases/one"
                report = json.loads((run / "report.json").read_text())
                result = json.loads((trial / "result.json").read_text())
                rating = json.loads((trial / "score.json").read_text())
                self.assertEqual(report["results"], [result])
                for entry in (result, rating, report["summaries"][0]):
                    self.assertEqual(entry["rubric_version"], version)
                self.assertEqual(report["summaries"][0]["mean_score"], expected)


class JudgeHtmlTest(unittest.TestCase):
    def test_removes_only_the_standalone_runtime(self):
        runtime = "!function(t,e){t.GPTVis=e()}(self,function(){});"
        data = '<script type="application/json" id="chart">[{"value":41.7}]</script>'
        chart_code = '<script>new GPTVis.GPTVis({container}).render(config);</script>'
        report = '<h1>人口增长</h1>\n<script>\n' + runtime + '\n</script>\n' + data + '\n' + chart_code
        recognized = hashlib.sha256(runtime.encode()).hexdigest()

        with patch("harbor_terminus.scoring.GPT_VIS_141_SHA256", recognized):
            judge_html = html_for_judge(report)
            self.assertNotIn(runtime, judge_html)
            self.assertIn('<h1>人口增长</h1>', judge_html)
            self.assertIn(data, judge_html)
            self.assertIn(chart_code, judge_html)
            mixed = '<script>' + runtime + 'const data = [{"value":41.7}];</script>'
            self.assertEqual(html_for_judge(mixed), mixed)
