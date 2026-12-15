import asyncio
from contextlib import suppress
from pathlib import Path

from playwright.async_api import Browser, Page, Route, TimeoutError

from ..reporting import write_json

REPORT_URL = "https://report.invalid/"
REPORT_POLICY = (
    "sandbox allow-scripts; default-src 'none'; "
    "script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; "
    "img-src data: blob: https:; font-src data: https:; connect-src https:; "
    "base-uri 'none'; form-action 'none'"
)


REVIEW_RENDERING = r"""() => {
    const root = document.scrollingElement || document.documentElement;
    const coverage = {
        viewport_width: innerWidth, page_width: root.scrollWidth,
        images: 0, plots: 0, canvases: 0, sampled_canvases: 0, containers: 0,
    };
    const findings = [];
    const visible = el => el.checkVisibility({opacityProperty: true, visibilityProperty: true});
    function flag(el, kind, evidence, anchor = el) {
        const path = [];
        for (let node = el; node; node = node.parentElement) {
            if (node.id) {
                path.unshift('#' + CSS.escape(node.id));
                break;
            }
            const index = node.parentElement ? [...node.parentElement.children].indexOf(node) + 1 : 1;
            path.unshift(node.localName + ':nth-child(' + index + ')');
        }
        const y = Math.round(anchor.getBoundingClientRect().top + scrollY);
        findings.push({kind, target: path.join(' > '), y, evidence});
    }
    for (const img of document.images) {
        if (!visible(img)) continue;
        coverage.images++;
        if (img.complete && !img.naturalWidth && (img.currentSrc || img.hasAttribute('src')))
            flag(img, 'broken_image', '图片加载结束，原始宽度为 0');
    }
    for (const plot of document.querySelectorAll(':is(div, section, figure):is(.plot, .chart, [data-chart])')) {
        const fallback = plot.nextElementSibling;
        if (!visible(plot)) {
            if (fallback?.matches('.fallback') && visible(fallback)) {
                coverage.plots++;
                flag(plot, 'plot_fallback', '绘图区已隐藏，正在显示备用内容', fallback);
            }
            continue;
        }
        coverage.plots++;
        if (/图表(加载|渲染)失败|failed to (render|load) chart/i.test(plot.innerText))
            flag(plot, 'plot_error', '绘图区显示加载或渲染失败提示');
        else if (!plot.childElementCount && !plot.textContent.trim())
            flag(plot, 'empty_plot', '绘图区没有子元素或文字');
    }
    for (const canvas of document.querySelectorAll('canvas')) {
        if (!visible(canvas) || canvas.clientWidth < 32 || canvas.clientHeight < 32) continue;
        coverage.canvases++;
        // Sample a detached thumbnail without acquiring or changing the report's context.
        try {
            const ctx = new OffscreenCanvas(64, 64).getContext('2d');
            ctx.drawImage(canvas, 0, 0, 64, 64);
            const pixels = new Uint32Array(ctx.getImageData(0, 0, 64, 64).data.buffer);
            coverage.sampled_canvases++;
            if (pixels.every(p => p === pixels[0]))
                flag(canvas, 'uniform_canvas', '64×64 缩略采样只有一种颜色，可能为空白画布');
        } catch {
            // Cross-origin pixels may be unreadable. Count only successful samples.
        }
    }
    const clips = value => value === 'hidden' || value === 'clip';
    const overflow = coverage.page_width > coverage.viewport_width + 2;
    let wide = null;
    for (const el of document.querySelectorAll('main, section, article, figure, div, p, table, td, th, img, canvas, svg')) {
        if (!el.clientWidth || !el.clientHeight || !visible(el)) continue;
        if (overflow && !wide && el.getBoundingClientRect().right >= coverage.page_width - 2)
            wide = el;
        if (el.matches('img, canvas, svg')) continue;
        coverage.containers++;
        const style = getComputedStyle(el);
        const dx = clips(style.overflowX) ? el.scrollWidth - el.clientWidth : 0;
        const dy = clips(style.overflowY) ? el.scrollHeight - el.clientHeight : 0;
        if (dx > 2 || dy > 2)
            flag(el, 'clipped_content', `容器隐藏溢出内容，横向 ${dx}px，纵向 ${dy}px`);
    }
    if (overflow)
        flag(wide || root, 'horizontal_overflow', `页面宽 ${root.scrollWidth}px，视口宽 ${innerWidth}px`);
    return {coverage, findings};
}"""


async def _save_review(page: Page, target: Path) -> None:
    try:
        async with asyncio.timeout(2):
            review = await page.evaluate(REVIEW_RENDERING)
        review["status"] = "completed"
    except Exception as error:
        review = {"status": "unavailable", "error": type(error).__name__, "coverage": {}, "findings": []}
    review["note"] = "仅供人工复核截图时的渲染疑点，未核验图表数据，不参与评分。"
    with suppress(OSError, TypeError, ValueError):
        write_json(target.with_name("rendering-review.json"), review)


async def capture(browser: Browser, report_html: str, target: Path, config: dict) -> None:
    page = await browser.new_page(
        viewport={"width": config["width"], "height": config["height"]},
        service_workers="block",
    )

    async def serve_report(route: Route) -> None:
        request = route.request
        if request.url == REPORT_URL and request.is_navigation_request():
            await route.fulfill(
                body=report_html,
                content_type="text/html; charset=utf-8",
                headers={"Content-Security-Policy": REPORT_POLICY},
            )
        elif (
            not request.is_navigation_request()
            and request.url.startswith("https://")
            and not request.url.startswith(REPORT_URL)
        ):
            await route.continue_()
        else:
            await route.abort()

    try:
        await page.route("**/*", serve_report)
        await page.goto(REPORT_URL, wait_until="load")
        # Charts can fetch assets asynchronously after the document loads.
        with suppress(TimeoutError):
            await page.wait_for_load_state("networkidle", timeout=5000)
        await page.screenshot(path=target, full_page=True)
        await _save_review(page, target)
    finally:
        await page.close()
