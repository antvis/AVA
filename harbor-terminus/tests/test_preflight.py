import json
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from harbor_terminus.preflight import review_html


class PreflightTest(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.report = Path(folder.name) / "report.html"
        self.result = self.report.with_name("preflight.json")

    @unittest.skipUnless(shutil.which("node"), "Node.js required for static preflight")
    async def test_errors_are_separate_from_original_artifact(self):
        for value, status in [("60", "blocked"), ("50", "needs-review")]:
            original = f"<h1>比例</h1><p>1 / 2 = {value}%</p>"
            self.report.write_text(original, encoding="utf-8")
            self.assertEqual(await review_html(self.report), status)
            self.assertEqual(self.report.read_text(encoding="utf-8"), original)
            review = json.loads(self.result.read_text(encoding="utf-8"))
            self.assertEqual(review["status"], status)
            self.assertEqual(review["checks"]["explicitRatios"], 1)

    async def test_missing_or_stalled_node_does_not_interrupt_benchmark(self):
        for error in (FileNotFoundError(), subprocess.TimeoutExpired("node", 1)):
            with patch("harbor_terminus.preflight.subprocess.run", side_effect=error):
                self.assertEqual(await review_html(self.report), "unavailable")
                self.assertEqual(json.loads(self.result.read_text())["error"], type(error).__name__)
