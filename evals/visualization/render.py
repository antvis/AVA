"""Render archived AVA pages offline with their original, hash-checked GPT-Vis bundles."""
import argparse
import asyncio
import hashlib
import json
from pathlib import Path

from playwright.async_api import async_playwright

BUNDLES = {
    "1.4.1": "be18eb20bfc94470d939275acff07214786f991b68a52251385de871441c7671",
    "1.6.0": "5498d8f73f26f818378b660d65d08203e7eedbbb14c14e6dc58bf189407567f1",
    "1.6.1": "71d75261ab636f3d3e3a131e68b53cd6b8ea63e3e4196c1c8acc68f2aff67c0c",
}


def load_bundle(folder, version):
    data = (folder / f"{version}.js").read_bytes()
    if hashlib.sha256(data).hexdigest() != BUNDLES[version]:
        raise ValueError(f"Unexpected GPT-Vis bundle for {version}")
    return data


async def capture(browser, path, bundles):
    html = path.read_text()
    version = next(v for v in bundles if f"gpt-vis@{v}/" in html or f"gpt-vis/{v}/" in html)
    errors = []
    page = await browser.new_page(viewport={"width": 800, "height": 480}, service_workers="block")
    try:
        page.on("pageerror", lambda err: errors.append(str(err)[:250]))

        async def intercept(route):
            # Never make external requests, even for content inside a generated config.
            if route.request.resource_type == "script" and "gpt-vis" in route.request.url:
                await route.fulfill(body=bundles[version], content_type="application/javascript",
                                    headers={"Access-Control-Allow-Origin": "*"})
            else:
                await route.abort()

        await page.route("**/*", intercept)
        await page.set_content(html, wait_until="load", timeout=15000)
        await page.wait_for_timeout(1800)
        state = await page.locator("#container").evaluate("""node => ({
          text: node.innerText,
          children: node.childElementCount,
          graphics: node.querySelectorAll('canvas,svg').length
        })""")
        mounted = bool(state["children"] and (state["graphics"] or state["text"].strip()) and not errors)
        if mounted:
            await page.screenshot(path=path.with_name("preview.png"))
        record = {"version": version, "mounted": mounted, "errors": errors, **state}
        path.with_name("render.json").write_text(json.dumps(record, ensure_ascii=False, indent=2))
        print(path.parent.parent.name, path.parent.name, mounted, flush=True)
    finally:
        await page.close()


async def main(args):
    bundles = {v: load_bundle(args.bundles, v) for v in BUNDLES}
    async with async_playwright() as playwright:
        browser = await playwright.chromium.launch(chromium_sandbox=True)
        try:
            while True:
                finished = (args.run / "complete.json").exists()
                pending = [p.with_name("chart.html") for p in args.run.glob("*/*/result.json")
                           if p.with_name("chart.html").exists() and not p.with_name("render.json").exists()]
                for i in range(0, len(pending), 3):
                    await asyncio.gather(*(capture(browser, p, bundles) for p in pending[i:i+3]))
                if not args.watch or finished:
                    break
                await asyncio.sleep(4)
        finally:
            await browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("run", type=Path)
    parser.add_argument("bundles", type=Path)
    parser.add_argument("--watch", action="store_true", help="Render new results until the comparison completes")
    asyncio.run(main(parser.parse_args()))
