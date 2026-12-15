import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import AsyncMock

from playwright.async_api import async_playwright

from harbor_terminus.capture import capture


class CaptureReviewTests(unittest.IsolatedAsyncioTestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.screenshot = Path(folder.name) / "screenshot.png"
        self.review = self.screenshot.with_name("rendering-review.json")
        self.viewport = {"width": 640, "height": 480}

    async def test_rendered_objects_and_coverage(self):
        report = """<!doctype html>
            <img id="broken" src="data:image/png,invalid">
            <img hidden src="data:image/png,invalid">
            <div class="plot" id="failed">图表渲染失败</div>
            <div class="plot" id="missing" hidden></div><div class="fallback">备用表格</div>
            <div class="plot" hidden></div><div class="fallback" hidden>备用表格</div>
            <div class="chart" id="empty"></div>
            <div id="graphs"><canvas></canvas><canvas class="chart"></canvas></div>
            <script>document.querySelector('canvas.chart').getContext('2d').fillRect(0,0,60,40)</script>
            <div id="crop" style="width:90px;overflow:hidden"><div style="width:160px">内容</div></div>
            <div style="width:90px;overflow:auto"><div style="width:160px">可滚动</div></div>
            <div id="wide" style="width:800px">横向溢出</div>
        """
        async with async_playwright() as api:
            browser = await api.chromium.launch(chromium_sandbox=True)
            try:
                await capture(browser, report, self.screenshot, self.viewport)
            finally:
                await browser.close()
        self.assertTrue(self.screenshot.read_bytes().startswith(b"\x89PNG"))
        review = json.loads(self.review.read_text(encoding="utf-8"))
        self.assertEqual(review["status"], "completed")
        self.assertEqual(review["coverage"]["images"], 1)
        self.assertEqual(review["coverage"]["plots"], 3)
        self.assertEqual(review["coverage"]["sampled_canvases"], 2)
        self.assertGreater(next(f["y"] for f in review["findings"] if f["kind"] == "plot_fallback"), 0)
        self.assertCountEqual([(f["kind"], f["target"]) for f in review["findings"]], [
            ("broken_image", "#broken"),
            ("plot_error", "#failed"),
            ("plot_fallback", "#missing"),
            ("empty_plot", "#empty"),
            ("uniform_canvas", "#graphs > canvas:nth-child(1)"),
            ("clipped_content", "#crop"),
            ("horizontal_overflow", "#wide"),
        ])

    async def test_review_failure_after_one_capture(self):
        browser = AsyncMock()
        page = browser.new_page.return_value
        page.evaluate.side_effect = RuntimeError("private report details")
        await capture(browser, "<p>report</p>", self.screenshot, self.viewport)
        page.goto.assert_awaited_once()
        page.screenshot.assert_awaited_once_with(path=self.screenshot, full_page=True)
        page.close.assert_awaited_once()
        self.assertEqual([call[0] for call in page.method_calls[-3:]], ["screenshot", "evaluate", "close"])
        review = json.loads(self.review.read_text(encoding="utf-8"))
        self.assertEqual(review["status"], "unavailable")
        self.assertEqual(review["error"], "RuntimeError")

    async def test_capture_failure_still_propagates(self):
        browser = AsyncMock()
        page = browser.new_page.return_value
        page.screenshot.side_effect = OSError("no space")
        with self.assertRaises(OSError):
            await capture(browser, "<p>report</p>", self.screenshot, self.viewport)
        page.evaluate.assert_not_awaited()
        page.close.assert_awaited_once()
        self.assertFalse(self.review.exists())

    async def test_unwritable_review_does_not_interrupt_capture(self):
        self.review.mkdir()
        browser = AsyncMock()
        page = browser.new_page.return_value
        page.evaluate.return_value = {"coverage": {}, "findings": []}
        await capture(browser, "<p>report</p>", self.screenshot, self.viewport)
        page.screenshot.assert_awaited_once()
        page.close.assert_awaited_once()
