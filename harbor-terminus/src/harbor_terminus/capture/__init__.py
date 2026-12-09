from contextlib import suppress
from pathlib import Path

from playwright.async_api import Browser, Route, TimeoutError

REPORT_URL = "https://report.invalid/"
REPORT_POLICY = (
    "sandbox allow-scripts; default-src 'none'; "
    "script-src 'unsafe-inline' https:; style-src 'unsafe-inline' https:; "
    "img-src data: blob: https:; font-src data: https:; connect-src https:; "
    "base-uri 'none'; form-action 'none'"
)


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
    finally:
        await page.close()
