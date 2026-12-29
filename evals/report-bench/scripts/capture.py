import argparse
import asyncio
import hashlib
import struct
from contextlib import suppress
from pathlib import Path

from playwright.async_api import Browser, Error, Page, Route, TimeoutError, async_playwright

from common import ROOT, digest, read_json, write_json
from anonymize import fingerprint, packet, pattern, validate

REPORT_URL = "https://report.invalid/"
REPORT_POLICY = (
    "sandbox allow-scripts; default-src 'none'; "
    "script-src 'unsafe-inline' https:; style-src 'unsafe-inline'; "
    "img-src data: blob:; font-src data:; connect-src 'none'; frame-src 'none'; worker-src 'none'; "
    "base-uri 'none'; form-action 'none'"
)


# Only fetch exact, pinned chart bundles; never forward report-controlled query strings.
BUNDLES = {
    ("@antv/gpt-vis", "1.6.2", "dist/umd/index.min.js"): "0b601bb8407dc412d5b7c2d988eb370286a0a984cf070e06014a4c699e35df8c",
    ("@antv/gpt-vis", "1.6.0", "dist/umd/index.min.js"): "5498d8f73f26f818378b660d65d08203e7eedbbb14c14e6dc58bf189407567f1",
    ("@antv/gpt-vis", "1.4.1", "dist/umd/index.min.js"): "be18eb20bfc94470d939275acff07214786f991b68a52251385de871441c7671",
    ("@antv/g2", "5.4.8", "dist/g2.min.js"): "7e7d346cab68c002a889dc6145bfc1f9ae1391be82ce8d514fb106ef3a6e6412",
    ("@antv/g2", "5.4.8", "dist/g2.lite.min.js"): "de0a0f317f2da544c97aad033c1d0c0b35208007d66d36a880b9042a7a2d5989",
}


async def serve_bundle(route):
    for (package, version, filename), expected in BUNDLES.items():
        urls = [f"https://cdn.jsdmirror.com/npm/{package}@{version}/{filename}",
                f"https://registry.npmmirror.com/{package}/{version}/files/{filename}",
                f"https://cdn.jsdelivr.net/npm/{package}@{version}/{filename}",
                f"https://unpkg.com/{package}@{version}/{filename}"]
        if route.request.url not in urls:
            continue
        cached = ROOT / "runs" / "bundles" / expected
        cached.parent.mkdir(exist_ok=True, parents=True)
        if cached.is_file() and digest(cached) == expected:
            data = cached.read_bytes()
        else:
            for url in urls:
                try:
                    response = await route.fetch(url=url, max_redirects=0, timeout=8000)
                    data = await response.body()
                except Error:
                    continue
                if hashlib.sha256(data).hexdigest() == expected:
                    cached.write_bytes(data)
                    break
            else:
                break
        return await route.fulfill(body=data, content_type="application/javascript",
                                   headers={"access-control-allow-origin": "*"})
    await route.abort()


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


async def _save_review(page: Page, target: Path, failed: list) -> None:
    try:
        async with asyncio.timeout(2):
            review = await page.evaluate(REVIEW_RENDERING)
        review["findings"].extend(failed)
        review["status"] = "completed"
    except Exception as error:
        review = {"status": "unavailable", "error": type(error).__name__, "coverage": {}, "findings": []}
    review["note"] = "仅供人工复核截图时的渲染疑点，未核验图表数据，不参与评分。"
    with suppress(OSError, TypeError, ValueError):
        write_json(target.with_name("rendering-review.json"), review)


async def capture(browser: Browser, report_html: str, target: Path, aliases: str, review: Path) -> None:
    page = await browser.new_page(
        viewport={"width": 1280, "height": 800},
        service_workers="block", accept_downloads=False,
    )

    async def serve_report(route: Route) -> None:
        request = route.request
        if request.url == REPORT_URL and request.is_navigation_request():
            await route.fulfill(
                body=report_html,
                content_type="text/html; charset=utf-8",
                headers={"Content-Security-Policy": REPORT_POLICY},
            )
        elif request.resource_type == "script" and request.method == "GET":
            await serve_bundle(route)
        else:
            await route.abort()

    failed = []
    page.on("requestfailed", lambda req: failed.append({"kind": "resource_failed", "type": req.resource_type}))
    page.on("response", lambda res: failed.append({"kind": "resource_http", "status": res.status}) if res.status >= 400 else None)
    try:
        await page.context.route("**/*", serve_report)
        await page.context.route_web_socket("**/*", lambda socket: socket.close())
        await page.goto(REPORT_URL, wait_until="load")
        # Charts can fetch assets asynchronously after the document loads.
        with suppress(TimeoutError):
            await page.wait_for_load_state("networkidle", timeout=5000)
        await page.evaluate("""async () => {
            for (const image of document.images) image.loading = 'eager';
            await document.fonts.ready;
        }""")
        with suppress(TimeoutError):
            await page.wait_for_load_state("networkidle", timeout=5000)
        if not (await page.locator("body").inner_text()).strip():
            raise ValueError("Empty rendered report")
        await page.screenshot(path=target, full_page=True, animations="disabled")
        await _save_review(page, target, failed)
        # Redact text after rendering, so scripts and chart inputs still execute unchanged.
        await page.evaluate(r"""pattern => {
            const regex = new RegExp(pattern, 'gi');
            const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
            while (walker.nextNode()) {
                const text = walker.currentNode;
                if (!text.parentElement.closest('style,script,noscript')) {
                    const masked = text.data.replace(regex, '[匿名]');
                    if (masked !== text.data) text.data = masked;
                }
            }
        }""", aliases)
        size = await page.evaluate("() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]")
        for index, y in enumerate(range(0, size[1], 1600)):
            height = min(1600, size[1] - y)
            png = await page.screenshot(full_page=True, animations="disabled",
                                        clip={"x": 0, "y": y, "width": size[0], "height": height})
            if struct.unpack(">II", png[16:24]) != (size[0], height):
                raise ValueError("Incomplete review screenshot")
            (review / f"part-{index:03}.png").write_bytes(png)
    finally:
        await page.close()


async def main():
    cli = argparse.ArgumentParser(description="Render reports and prepare anonymous packets")
    cli.add_argument("run", type=Path)
    cli.add_argument("--browser", default="chrome", choices=["chrome", "chromium"])
    args = cli.parse_args()
    run = args.run.resolve()
    aliases = pattern(read_json(run / "plan.json")["model"])
    mapping = run / "map.json"
    records = read_json(mapping) if mapping.exists() else {}
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(channel=args.browser, chromium_sandbox=True)
        for name, accepted in read_json(run / "collection.json")["accepted"].items():
            if name in records:
                validate(run, name, records[name])
                continue
            dest = run / "reports" / name
            report = dest / "report.html"
            if digest(report) != accepted["sha256"]:
                raise ValueError(f"Report modified after collection: {name}")
            html = report.read_text()
            review = packet(run, name, html, aliases)
            await capture(browser, html, dest / "screenshot.png", aliases, review)
            records[name] = {"id": review.name, "sha256": accepted["sha256"], "files": fingerprint(review)}
            write_json(mapping, records)
            print(f"{name}: {len(list(review.glob('part-*.png')))} screenshots")
        await browser.close()


if __name__ == "__main__":
    asyncio.run(main())
