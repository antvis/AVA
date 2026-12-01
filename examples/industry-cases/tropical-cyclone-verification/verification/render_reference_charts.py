"""Independent reference graphics, not AVA or G2 output."""
import csv,json
from pathlib import Path
import matplotlib
matplotlib.use('Agg')
import matplotlib.pyplot as plt
root=Path(__file__).resolve().parents[1];out=root/'charts';out.mkdir(exist_ok=True)
with (root/'data/snapshot_daily.csv').open() as f:rows=[r for r in csv.DictReader(f) if r['logical_date']>='2026-10-20']
fig,ax=plt.subplots(figsize=(9,4.8),layout='constrained');x=[r['logical_date'][5:] for r in rows]
for k,label in [('forecast_objects','Forecast objects'),('due_by_time','Due by cutoff'),('effective_verified','Fully verified'),('effective_partial','Partially verified'),('effective_not_verified','Not verified')]:
 ax.plot(x,[int(r[k]) for r in rows],marker='o',markersize=3,label=label)
ax.set_title('October 20–31 | Cumulative forecast and verification coverage',loc='left',fontweight='bold');ax.set_ylabel('Records (snapshot counts)');ax.set_xlabel('Archive date (Asia/Shanghai)');ax.grid(axis='y',alpha=.23);ax.legend(ncol=2,fontsize=8,loc='upper left');ax.tick_params(axis='x',rotation=35);fig.savefig(out/'daily-coverage.svg');plt.close(fig)
r=json.loads((root/'reference-results/expected-results.json').read_text())['01-verification-coverage'][0];labels=['VERIFIED','PARTIAL_VERIFIED','NOT_VERIFIED'];raw=[r['raw_verified'],r['raw_partial'],r['raw_not_verified']];eff=[r['effective_verified'],r['effective_partial'],r['effective_not_verified']]
fig,ax=plt.subplots(figsize=(8,4.6),layout='constrained');x=range(3);bars=ax.bar([i-.19 for i in x],raw,.38,label='Raw ledger');ax.bar_label(bars,padding=3);bars=ax.bar([i+.19 for i in x],eff,.38,label='Effective replay');ax.bar_label(bars,padding=3);ax.set_xticks(list(x),labels,fontsize=9);ax.set_ylim(0,165);ax.set_ylabel('Due forecast records');ax.set_title('October freeze | Raw vs effective verification',loc='left',fontweight='bold');ax.legend();ax.grid(axis='y',alpha=.2);fig.savefig(out/'correction-replay.svg');plt.close(fig)
