"""Build a self-contained, offline HTML copy from verified or bundled results."""
import json
from html import escape
from pathlib import Path

ROOT = Path(__file__).resolve().parent


def build(runs, results):
    out = ROOT / "build/replay.html"
    out.parent.mkdir(exist_ok=True)
    content = (ROOT / "viewer/index.html").read_text(encoding="utf-8")
    for asset in ("style.css", "report.js"):
        content = content.replace(f"/* {asset} */", (ROOT / "viewer" / asset).read_text(encoding="utf-8"))
    content = content.replace("<!-- license -->", escape((ROOT / "data/LICENSE").read_text(encoding="utf-8")))
    payload = json.dumps([runs, results], separators=(",", ":")).replace("<", "\\u003c")
    out.write_bytes(content.replace("/* observations */", payload).encode())
    print("Offline report:", out)


if __name__ == "__main__":
    build(*(json.loads((ROOT / path).read_bytes()) for path in ("data/episodes.json", "reference.json")))
