"""Prepare a separate, anonymous review packet for each accepted report."""
import hashlib
import re
import secrets
import shutil

from common import ROOT, digest, read_json


def pattern(model):
    names = ["@antv/ava", "AVA CLI", "AVA", "@antv", "GPT-Vis", "Skill", "Skills", "技能",
             model.rsplit("/", 1)[-1]]
    names.extend(["GLM", "Kimi", "DeepSeek", "智谱", "月之暗面", "深度求索"])
    return r"(?<![a-z])(?:" + "|".join(re.escape(n) for n in names) + r")(?![a-z])"


def omit_runtime(match):
    known = "be18eb20bfc94470d939275acff07214786f991b68a52251385de871441c7671"
    if hashlib.sha256(match[1].strip().encode()).hexdigest() == known:
        return ""
    return match[0]


def packet(run, name, html, aliases):
    review = run / "blind" / secrets.token_hex(8)
    review.mkdir(parents=True, mode=0o700)
    inputs = run / "tasks" / name / "environment/input"
    csv, = inputs.glob("*.csv")
    shutil.copyfile(csv, review / csv.name)
    shutil.copyfile(inputs / "README.md", review / "fields.md")
    shutil.copyfile(ROOT / "tasks" / name / "tests/reference.toml", review / "reference.toml")
    shutil.copyfile(ROOT / "rubric/v1.md", review / "rubric.md")
    # Remove only the known bundled runtime, leaving custom scripts as inert evidence.
    html = re.sub(r"(?is)<script>(.*?)</script>", omit_runtime, html)
    # Strip styling, metadata and external scripts. Preserve inline chart data as inert text.
    html = re.sub(r"(?is)<!--.*?-->|<style\b.*?</style>|<(?:meta|link)\b[^>]*>|<script\b[^>]*\bsrc=[^>]*>\s*</script>", "", html)
    html = re.sub(r"""(?is)\s(?:style|class|href|src|on\w+)=(?:"[^"]*"|'[^']*')""", "", html)
    (review / "report.html.txt").write_text(re.sub(aliases, "[匿名]", html, flags=re.I))
    return review


def fingerprint(review):
    return {f.name: digest(f) for f in sorted(review.iterdir()) if f.is_file()}


def validate(run, name, record):
    review = run / "blind" / record["id"]
    report = run / "reports" / name / "report.html"
    if (digest(report) != record["sha256"] or record["sha256"] !=
            read_json(run / "collection.json")["accepted"][name]["sha256"]
            or fingerprint(review) != record["files"]):
        raise ValueError(f"Review inputs changed for {name}")
    return review
