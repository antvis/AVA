import hashlib
import unittest
from unittest.mock import patch

from harbor_terminus.scoring import html_for_judge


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
