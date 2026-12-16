"""Run the same static checks for all variants, independently of blind scoring."""

import asyncio
import json
import subprocess
from pathlib import Path

from .reporting import write_json


SCRIPT = Path(__file__).resolve().parents[3] / "skills/ava/scripts/report/preflight.mjs"


async def review_html(report: Path) -> str:
    # Never run a script from the generated report or from a trial's skill bundle.
    try:
        result = await asyncio.to_thread(
            subprocess.run, ["node", str(SCRIPT), str(report.resolve())],
            capture_output=True, timeout=10, check=False,
        )
        if result.returncode not in (0, 1):
            raise ValueError("Checker unavailable")
        review = json.loads(result.stdout)
        if review["status"] != ("blocked" if result.returncode else "needs-review"):
            raise ValueError("Invalid checker response")
    except (OSError, subprocess.TimeoutExpired, KeyError, ValueError, TypeError) as error:
        review = {"status": "unavailable", "error": type(error).__name__}
    try:
        write_json(report.with_name("preflight.json"), review)
    except OSError:
        return "unavailable"
    return review["status"]
