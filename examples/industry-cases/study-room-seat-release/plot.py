"""Plot the policy trade-off from the AVA output, with one panel per scenario."""
import json
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

results = Path(__file__).resolve().parent / "results"
rows = json.loads((results / "strategies.json").read_text())["data"]
fig, axes = plt.subplots(1, 3, figsize=(10.8, 3.8), sharex=True, sharey=True, layout="constrained")
titles = {"quiet": "Low walk-in demand", "peak": "High walk-in demand", "late": "More late arrivals"}
colors = {5: "#a33c29", 10: "#b56d13", 15: "#087c71", 60: "#344255"}
for axis, (scenario, title) in zip(axes, titles.items()):
    points = [row for row in rows if row["scenario"] == scenario and row["period"] == "all"]
    for index, row in enumerate(points):
        cutoff = row["cutoff"]
        axis.scatter(row["denied"], row["seated"], color=colors[cutoff], s=48, zorder=3)
        offset = (6, -9 if index % 2 else 5)
        if scenario == "quiet":
            offset = {5: (8, 8), 10: (24, -1), 15: (8, -10), 60: (8, -8)}[cutoff]
        direction = "left"
        if row["denied"] > max(item["denied"] for item in rows) * 0.85:
            offset = (-8, offset[1])
            direction = "right"
        axis.annotate("Baseline" if cutoff == 60 else f"{cutoff} min",
                      (row["denied"], row["seated"]), xytext=offset,
                      textcoords="offset points", ha=direction, fontsize=8)
    axis.set_title(title, loc="left", fontsize=11)
    axis.grid(axis="y", alpha=0.22)
    axis.spines[["top", "right"]].set_visible(False)
    axis.set_xlim(-8, max(row["denied"] for row in rows) * 1.16 + 5)
    axis.set_ylim(-12, max(row["seated"] for row in rows) * 1.13 + 5)
axes[0].set_ylabel("Walk-ins seated")
fig.supxlabel("Late reservation holders denied a seat")
fig.suptitle("Study-room seat release: who gets a seat?", x=0.03, ha="left", fontsize=15)
fig.savefig(results / "policy-tradeoff.png", dpi=180, facecolor="#fbfaf7")
