from pathlib import Path

from playwright.async_api import Browser, Route

REPORT_URL = "https://report.invalid/"
STATIC_POLICY = (
    "default-src 'none'; style-src 'unsafe-inline'; img-src data:; "
    "base-uri 'none'; form-action 'none'"
)


async def capture(browser: Browser, report_html: str, target: Path, config: dict) -> None:
    page = await browser.new_page(
        viewport={"width": config["width"], "height": config["height"]},
        java_script_enabled=False,
        service_workers="block",
    )

    async def serve_report(route: Route) -> None:
        if route.request.url == REPORT_URL and route.request.is_navigation_request():
            await route.fulfill(
                body=report_html,
                content_type="text/html; charset=utf-8",
                headers={"Content-Security-Policy": STATIC_POLICY},
            )
        else:
            await route.abort()

    try:
        await page.route("**/*", serve_report)
        await page.goto(REPORT_URL, wait_until="load")
        await page.screenshot(path=target, full_page=True)
    finally:
        await page.close()
