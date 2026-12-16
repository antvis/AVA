"""Rebuild the score sheet without calling a model."""
import argparse
import csv
from html import escape
from pathlib import Path
from statistics import mean

from anonymize import validate
from common import digest, read_json, write_json
from scoring import RUBRIC, RUBRIC_VERSION

LABELS = ["分析可靠性", "分析专业性", "洞察质量", "叙事表达", "可视化表达"]
STATUS = {"scored": "已评分", "unverified": "待核验", "pending": "待评审", "error": "执行失败"}


def sheet_row(run, plan, collected, name):
    base = run / "reports" / name
    row = {"task": name, "model": plan["model"], "variant": plan["variant"]}
    if name in collected["errors"]:
        return dict(row, status="error", reason=collected["errors"][name])
    if not (base / "score.json").exists():
        return dict(row, status="pending")
    record = read_json(run / "map.json")[name]
    validate(run, name, record)
    result = read_json(base / "score.json")
    if result["review_sha256"] != digest(base / "review.json"):
        raise ValueError("Review changed. Recalculate with judge.py --offline before summarizing.")
    row.update(status="scored" if result["score"] is not None else "unverified",
               score=result["score"], coverage=result["verification_coverage"],
               bounds=result["score_range"], reason=result["reason"])
    row.update({d: result["dimensions"][d]["score"] for d in RUBRIC})
    return row


def html_row(row):
    name = escape(row["task"])
    values = "".join(f'<td>{value if value is not None else "—"}</td>'
                     for value in (row.get(k) for k in ["score", *RUBRIC]))
    detail = ""
    if "score" in row:
        detail = f'<a href="reports/{name}/score.json">评分</a> · <a href="reports/{name}/screenshot.png">长图</a>'
    reason = escape(row.get("reason", ""))
    if row.get("status") == "unverified":
        reason = f'得分区间 {row["bounds"]}，核验覆盖率 {row["coverage"]}%。{reason}'
    return f"""<tbody><tr><th>{name}</th><td>{STATUS[row["status"]]}</td>{values}<td>{detail}</td></tr>
<tr><td colspan="9">{reason}</td></tr></tbody>"""


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("run", type=Path)
    run = cli.parse_args().run.resolve()
    plan = read_json(run / "plan.json")
    collected = read_json(run / "collection.json")
    rows = [sheet_row(run, plan, collected, name) for name in plan["tasks"]]
    scores = [r["score"] for r in rows if r["status"] == "scored"]
    stats = {"total": len(rows), "scored": len(scores),
             "mean_score": round(mean(scores), 2) if scores else None,
             "errors": len(collected["errors"])}
    write_json(run / "summary.json", {**stats, "results": rows})
    fields = ["task", "model", "variant", "status", "score", *RUBRIC, "coverage", "bounds", "reason"]
    with (run / "scores.csv").open("w", newline="", encoding="utf-8-sig") as f:
        writer = csv.DictWriter(f, fields)
        writer.writeheader()
        for row in rows:
            # Keep model-generated text inert in spreadsheets.
            writer.writerow({k: "'" + v if isinstance(v, str) and v.lstrip().startswith(("=", "@", "+", "-"))
                             else v for k, v in row.items()})
    headings = "".join(f"<th>{field}</th>" for field in ["案例", "状态", "总分", *LABELS, "明细"])
    average = stats["mean_score"] if scores else "—"
    (run / "index.html").write_text(f"""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1"><title>AVA Report Benchmark</title>
<style>body{{font:15px/1.65 system-ui;margin:5vw auto;max-width:1120px;padding:0 20px;color:#173349}}
h1{{font-size:clamp(24px,4vw,40px);letter-spacing:-.035em;margin:0}}div{{overflow:auto}}
table{{border-collapse:collapse;width:100%;font-variant-numeric:tabular-nums}}
th,td{{padding:10px;text-align:left;white-space:nowrap}}thead{{background:#123649;color:white}}
tbody tr:first-child{{background:#eef5f6}}tbody td:nth-child(3){{color:#046861;font-weight:bold}}
td[colspan]{{white-space:normal;line-height:1.8;color:#465c69;padding:12px 10px 24px}}a{{color:#006b68}}</style>
<h1>AVA Report Benchmark</h1><p>{escape(plan['model'])} · {escape(plan['variant'])} · Rubric {RUBRIC_VERSION}</p>
<p>正式评分 {len(scores)}/{len(rows)} · 均分 {average} · 执行失败 {stats['errors']}</p>
<div><table><thead><tr>{headings}</tr></thead>{''.join(map(html_row, rows))}</table></div></html>""")
    print(stats)
    if len(scores) < len(rows):
        raise SystemExit("Some reports have no formal score. See summary.json.")


if __name__ == "__main__":
    main()
