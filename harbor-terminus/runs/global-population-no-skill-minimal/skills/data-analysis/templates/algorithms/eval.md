# data_eval.py — 评测 / benchmark 原语（概览 / 配对对比 / 版本回归 / 维度短板 / 难度 / 一致性 / 稳定性 / 质量成本 / 稀有类 / 有序量表）

实现：`<Base directory>/templates/algorithms/data_eval.py`。输入是 model × case × score 的评测结果、打标表或 critic 评分（JSON / JSONL 嵌套字段按点路径写列名，如 `evaluation.anchor`）。

统一列参数：`--model-col`（模型/引擎/版本）、`--case-col`（用例/任务）、
`--score-col`（连续得分）、`--pass-col`（通过布尔，兼容 true/false、1/0、通过/失败）、
`--rater-col`、`--label-col`、`--confidence-col`、`--dim-col`+`--score-col`（长表维度）/
`--dim-score-col`（宽表维度列，可重复）、`--cost-col`、`--id-col`、`--text-col`（可重复）。

⚠️ 小样本纪律：配对 n < 10 时 `--compare` 不做检验，输出 `caveat` 字段并降级为
win/loss + 方向一致性；报告禁用"显著"表述。compare/regression/agreement 禁止抽样。

### --overview 得分概览

```bash
python3 <Base directory>/templates/algorithms/data_eval.py critic.json --overview \
  --score-col overall --pass-col gatingPass --model-col engine \
  [--gate-reason-col gatingFailures]
```

输出：`overall.score{n,mean,median,p25,p75,min,max,std}`、`overall.pass_rate`、
`by_model.<模型>{...}`、`gate_failure_reasons[{reason,count}]`（JSON 数组或逗号分隔均可解析）。

### --compare 配对对比

```bash
python3 <Base directory>/templates/algorithms/data_eval.py critic.json --compare \
  --model-col engine --case-col task --score-col overall [--pass-col gatingPass]
```

同一 case 多次 repeat 先聚合（得分均值、通过多数）。模型两两输出：
`score{n_cases, win/tie/loss, mean_diff, sign_consistency, test(Wilcoxon), top_gaps, caveat?}`、
`pass{a_only_pass, b_only_pass, both_pass, both_fail, test(McNemar 精确), caveat?}`。
模型 >6 个时**按记录数保留前 6 个**，输出 `dropped_models` + `note`
（要对比被丢弃的模型需先过滤数据重跑）。配对数够但**非零差值 <10 个**时
Wilcoxon 有效 n 不足，`test: null` 并带 `caveat`——同样禁用"显著"表述。

### --regression 版本回归

```bash
python3 <Base directory>/templates/algorithms/data_eval.py runs.csv --regression \
  --model-col version --case-col task --baseline v1 --target v2 \
  --pass-col passed            # 或 --score-col overall [--delta 5]
```

pass 模式输出四象限 `quadrants{fixed/regressed/stable_pass/stable_fail}`（含 case 名单）、
`net_change`、两版本通过率、`sankey{nodes,links}`（§21 直接可用）。
score 模式输出 `improved/regressed/flat` 计数与 `top_regressed`/`top_improved`
（delta 缺省 = 分数极差 5%）。`--baseline`/`--target` 的取值在模型列中不存在时
直接报错并列出 `available_values`——先核对版本值拼写再重跑。

### --dimensions 维度短板

宽表 `--dim-score-col`（可重复）或长表 `--dim-col`+`--score-col`。
输出：`matrix`（模型×维度均分）、`dim_avg`、`per_model[{model, weakest{dim,gap}, strongest}]`
（gap = 该模型该维度 − 全体均值，即**相对短板**；绝对低分维度看 `dim_avg`）。

### --difficulty 难度分层

输出：`hardest`/`easiest`（按均分/通过率排序）、`overall_mean`（全体均值，
判断 hardest 的差距量级）、`all_fail_cases`/`all_pass_cases`（score 模式下
all_pass_cases = 得分达到**观测最高分**的 case，非满分假设）、
`low_discrimination`（item-total 相关 <0.2 的题目，区分度差）、`caveat`（运行数 <6 时）。

### --agreement 一致性 / 置信度分层

多评委：`--case-col --rater-col --label-col` → `krippendorff_alpha`（nominal、容忍缺失）、
`cohen_kappa`（恰 2 评委）、`disputed_units`/`disputed_rate`。α<0.67 视为一致性不足。
单评委：`--label-col --confidence-col [--low-conf 0.8]` → `low_share`、`by_label`
低置信占比、`low_concentrated_labels`（低置信集中 ≥2 倍的标签）、`review_suggestion`。
传了 `--rater-col` 但共同标注单元不足、且有 `--confidence-col` 时，
自动降级为置信度分层并输出 `degraded` 字段说明——此时不要报告 α 类一致性结论。

### --stability 重复稳定性

```bash
python3 <Base directory>/templates/algorithms/data_eval.py critic.json --stability \
  --model-col engine --case-col task --score-col overall [--cv-threshold 0.15]
```

输出：`volatile`（CV>阈值或极差 >20% 量程的 model×case，含逐次得分）、
`by_model`（各模型平均波动）、`most_stable`。需同 model×case ≥2 次运行。

### --tradeoff 质量×成本

输出：`points[{entity, quality, cost, on_frontier, dominated_by?}]`、`frontier`。
质量取均值最大化、成本最小化的帕累托支配关系；被支配 = 有实体质量≥且成本≤（严格其一）。

### --tail 稀有类挖掘

```bash
python3 <Base directory>/templates/algorithms/data_eval.py labels.jsonl --tail \
  --label-col evaluation.anchor --text-col evaluation.note \
  --id-col identity.session_id [--tail-threshold 0.02] [--top 10]
```

输出：`distribution`（全类别计数）、`head_share`、`rare[{label, count, share,
samples[{_row, id?, <text-col 原文>}]}]`。samples 供报告逐条阅读归纳失败模式。

### --ordinal 有序量表

```bash
python3 <Base directory>/templates/algorithms/data_eval.py labels.jsonl --ordinal \
  --ordinal-col evaluation.cls \
  --ordinal-levels "极高负向,高负向,中负向,低负向,低正向,中正向,高正向" \
  [--group-col evaluation.direction]
```

levels 从最负向到最正向。正负边界优先按级别名识别（含"负/正"等词，支持 4 负 3 正
的不对称量表），识别不出回退中点切分；输出 `negative_levels`/`positive_levels` 声明边界、
`overall{distribution, negative_share, positive_share, weighted_index[-1,1]}`、
`by_group`（≤12 组）、`unmatched_values`（未命中 levels 的取值提醒）。
分布数据直接可画 §20 发散堆叠条形。
