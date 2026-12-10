# report_check.py 参考 — 图表核对（第三步可选）、草稿核对（第四步必跑）

实现：`<Base directory>/templates/report_check.py`（断言 op 列表见 `report_data.py` 头部注释）。各分析脚本的参数与输出字段见 `<Base directory>/templates/algorithms/INDEX.md`。

第三步：事实脚本 / `chart_data.py` 把报告要用的每个图表 / 迷你图数组用代码写进 `facts.json` 的 `charts`，
可以先在这里核对（早发现早改）；第四步核对草稿时会按同一套规则再核一次。

```bash
python3 .../report_check.py --plan ./facts.json --facts ./analysis \
  [--data 原始数据.csv --value-col <数值列> [--date-col <时间列>] [--entity-col <实体列>]]
# 截面宽表（一行一个实体、每列一个类别计数，没有时间列）：只传 --entity-col
python3 .../report_check.py ./report_draft.md --facts ./facts.json --data 宽表.csv --entity-col <实体列>
```

`--data` 的三种形态：面板 / 长表（`--value-col --date-col --entity-col`，按期建池、按实体复算名次）；无时间列的长表（`--value-col`，只建数值池）；
**截面宽表**（只给 `--entity-col`）：每个数值列的列名充当"期"，`rank` / `max_in` 用 `"col": 列名` 指定列，都省略时按行合计（伪期 `__total__`）排名；
正文数字按各列的值核对，一条以列名为横轴的系列按"同一实体"核对。没有时间轴时不报 `axis_truncated` / `axis_downsampled` / `rate_without_window`。

`charts` 格式：`{"<图名>": {"labels": [...], "series": [{"name", "data"}], "mark": {"period", "text"}?, "rank": true?, "derived": "<算法>"?}}`。
`--facts` 传第三步保存的各脚本 JSON，给目录（`./analysis`）时读取其中全部 .json（charts 本身不进参考池，避免"自己对上自己"）。
`chart_data.py series / growth / share / index / composition / scatter` 写进 charts 的图带 `provenance`（输入文件绝对路径 + 参数）和 `source`（命令行）：
`--plan` 按 provenance（旧图按 source，相对路径按 facts.json 所在目录找）重跑 chart_data，和写进 facts 的数组逐点比（散点 `[x, y]` 两个分量都比）。
一致就通过，不再要求它出现在 `--data` 或脚本输出里（按月计数、构成占比、散点这类 `--data` 之外的口径不会误报）；对不上报 error `chart_source_mismatch`；
输入文件找不到、命令解析或运行失败时退回逐点核对。`kind` 为 `scatter` / `composition` 的截面图不做时间轴检查（截断 / 抽点）。

| error 类型 | 含义 | 怎么修 |
| --- | --- | --- |
| `chart_value_not_found` | 有 `--entity-col` 时，一条序列过半的点属于某实体，则全部点都必须等于该实体真实值；否则整条序列必须按顺序原样出现在某个脚本输出数组里。迷你图写了 `unit`（"百万欧元"）时，数据按该单位换算后查，事实清单里已是显示单位的值（3324.9）原样也认。散点 `[x, y]` 的 x、y 都要找得到 | 用代码从脚本输出取数；`--data` 之外口径的序列用 `chart_data.py series … --into` 生成（带 source，按命令重算核对）；真正的派生序列加 `derived` 写明算法 |
| `chart_source_mismatch` | chart_data 写入的图，facts 里的数组和按 provenance / source 重跑的结果对不上（数组被手改过，含散点的 x） | 改命令重跑 `chart_data.py --into`，不手改数组 |
| `axis_truncated` | labels 止于数据最新一期之前 | 补到最新一期，或在 `title` 写明截止期 |
| `mark_off_axis` / `mark_label_mismatch` | 标注期不在 labels 里，或与标注文字里的年份不一致 | 降采样时保留事件期；标注期与文字一致 |
| `plan_no_charts` / `plan_format` | 没有 charts，或 data 与 labels 不等长 | 按格式补齐 |
| `chart_length_mismatch` | 系列长度 ≠ 横轴标签数 | 用代码按 labels 逐期取数 |
| `rank_mismatch` / `rank_unverified` | 排名序列与明细数据逐期复算的名次不符 / 系列名在数据里找不到。排名图的判定：charts 带 `rank: true`，或 advchart 的**数值型** y 轴 `inverse: true`（§18 bump）；横向条形图把**类目** y 轴设 `inverse: true` 只是从上到下排序，按普通数值核对 | `--data` 传拆掉汇总行的明细；用 panel.charts.rank_series |
| `mark_value_mismatch` | markPoint 纵坐标 ≠ 该系列该期的值 | 标注值取自系列本身 |
| `axis_downsampled` | 数据有逐期全量且 ≤100 期，图上却隔期抽点 | 画逐期全量 |
| `waterfall_base_mismatch` | 瀑布图占位值 ≠ 逐步累计值（容差按各项数值的显示精度；按项着色的 `{"value": …, "itemStyle": …}` 写法按 value 取数） | `chart_data.py waterfall` |
| `projection_not_constant_rate` | 外推系列各期增速不一致（手写外推） | `chart_data.py catchup` / `forecast` |
| `fake_check_line` | step-summary 里的核对凭证不是 report_check 的输出格式 | 真正跑核对，原样粘贴 `check_line` |
| `data_handling_missing` / `data_handling_vague` | `--plan`：第一步 schema 的 `must_handle` 有某一项，facts.json 的 `data_handling` 里没有这个 id 的处理说明 / 量级错误、整批金额、空列表这三类的说明里没有数字（条数 / 合计）。`--facts` 要传 `./analysis`（含 schema 输出），找不到时只出 warning `schema_not_found` | 按该项的 `do` 处理数据，再写 `{"<id>": "怎么处理 + 涉及多少行 / 剔除前后合计"}`，报告数据说明照写 |
| `exceeds_total` | facts 里的金额（`--plan`）或草稿正文里带货币单位的金额，超过数据里任何金额列清洗后的合计（`quality.amount_totals` 的 `clean` 最大值）：把量级错误行、重复挂在每行上的整批金额加进去了 | 按 data_handling 剔除 / 去重后重算。确实要引用原始错误总额时 facts 键名带 `raw`、正文句子写明"直接求和 / 原始 / 虚高" |
| `entity_split` | `--plan`：同一个 ID（税号 / 编码）的两种名称写法出现在同一张图或同一份名单里，被当成两个实体（对照表来自 schema 的 `<stem>.aliases.json`） | 分组 / 排名 / 集中度改按 ID 列算，显示名写进 `names` |
| `markline_average` | advchart 的 markLine 用了 `"type": "average" / "max" / "min"`：ECharts 只对图上那条系列算，Top-N 图上得到的是前 N 的平均，和正文的全量平均矛盾，且无法核对 | 平均值 / 阈值在事实脚本里算好，写成 `{"yAxis": <facts 里的值>, "name": "全部 N 个实体的平均值 X"}`，label 写明范围（markPoint 的 `type: max/min` 是系列自身极值，允许） |

`derived` 序列：`pct_change` 按原始数据复算；其他派生序列能在脚本输出里按 (标签, 值) 找到就通过，找不到给 warning。
`rank: true` 的排名序列按明细数据逐期复算名次。瀑布图（`kind: waterfall`）按累计值核对占位。有 errors 时退出码 1，
通过时输出 `check_line`（`CHECK_OK charts=N sha=<facts.json 的 12 位 sha>`），step-summary 原样引用。

### 草稿模式（第四步必跑）：`report_check.py ./report_draft.md --title "<≤15 字短标题>" --facts ./facts.json --facts ./analysis [--data ...]`

`--title`：报告短标题（1–15 字、单行，不合格报 `title_invalid`），第五步 start / end 块的 title 用它；没传给 warning `title_missing`。

默认输出是折叠版：`check_line`（通过时）和 `errors` 全量在最前，`warnings` 按类型归并（每处一行、说明截短，同类超过 6 处只列前 6），`suggestions` 只给类型 / 处数 / 一条代表说明——一次跑完整个输出都看得到，不用 `head` / `tail` 截看。加 `--verbose` 打印全量。`where` 里的"正文第 N 行"就是草稿文件的行号（代码块已按原行数占位），可直接定位。

输出分三层，目的不同：
- **`errors`**：报告里的数字、判断、排序、计数准不准。有 errors 就没有 `check_line`。每条先核实——数字找不到就算出来写进 facts；判断没验证就算出名单 / 名次加断言，对的保留、错的改掉。
- **`warnings`**：需要确认的点（口径没写时间窗、四舍五入命中、同一组数据画两遍、外部知识句……），看过确认没问题可以不改。
- **`suggestions`**：文风 / 版式建议（结论先行三项、图标题不是结论、对比表该画图、结尾没收束、后续建议太长、实体名没本地化）。不影响 `check_line`，力求准确、生动、易懂即可，酌情采纳。

核对内容：
- 图表数值（advchart、迷你图的两种写法：块级 ```advminichart 与行内 `minichart:{...}`）按 `--plan` 的规则逐点对照数据与事实；正文 / kpi-row 里带单位或小数的数字必须能在 facts.json 或脚本输出里找到（`number_not_in_facts`；不带单位的整数只给 warning）。
- 句后行内断言 `<!--check {...}-->` 逐条复算（`claim_false` / `claim_check_broken` / `check_json`）。引用：`"{文件名.json:字段路径}"` 取脚本输出，`"{键}"` 取 facts.json；字段路径支持 `a.b[0].c`、`[-1]`、`[entity=India]`（列表里按字段匹配）、`[#]`（长度），以及字典按键取值 `region_contrib[East Asia & Pacific].share`（键里可以有空格和点）；`chart` 指 facts.json 的 charts；op 列表见 `report_data.py` 头部注释（含 `rank`：在 `--data` 的明细上复算名次；`max_in`：实体在哪些列 / 期上名次 ≤ N）。`rank` 的 `col` / `entity` 和 `max_in` 的 `expect` 都可以写 facts.json `names` 里的显示名（"殴打"），核对时换回原名。
  - 截面宽表的 `rank`：`{"op": "rank", "entity": "门店 7", "col": "类别 A", "expect": 1}`（按某一列）、`{"op": "rank", "entity": "门店 7", "expect": 1}`（省略 col：按行合计）。
  - `max_in`："门店 7 在类别 A、B、C 三类中都排第一" → `{"op": "max_in", "entity": "门店 7", "expect": ["类别 A", "类别 B", "类别 C"]}`（`"mode": "contains"` 只要求包含）；"在 6 类中排第一" → `{"op": "max_in", "entity": "门店 7", "expect_n": 6}`；"在 3 类中进前三" → 加 `"rank": 3`。不成立时说明里列出实际名单和每列的实际名次，照着改句子即可。`max_in` 同时覆盖该行的名次（`ordinal_unchecked`）和全称概括（`claim_generalization`）要求。
- **先自动核，核不了才要断言**：传了 `--data` 时，句中点了唯一实体（编号型"门店 7"或实体名 / 显示名）的名次（"门店 12 排第 2 名"按行合计；"类别 A 排第 1 名，类别 B 排第 15 名"按离名次最近的前置列）和"最多 / 最高 / 最大 / 最少 / 最低 / 最小"直接在数据上复算；比较句两边的数都在句中的（"A 1,200 低于 B 1,500""6,000 是平均 1,500 的 4.0 倍""A 与 B 相差 X""A 38.35% 比 B 的 33.32% 高 5.03 个百分点"）直接按句中数字核方向 / 倍数 / 差值。核出来不成立报 `claim_false`；成立计入 `claims`。这些句子不需要作者写断言。
  - 配对规则：**只在比较词所在的那一句里找数，不跨句配对**（"从 1 家增加到 11 家以上。两端相差 21.3 个百分点"不会拿 1 和 11 算差，而是要求断言）；**量词 / 单位不同的两个数不配对**（"11 家"与"21.3 个百分点"、"33.32%"与"7,318 起"）；"相差 X 个百分点"要两边都是百分比。
  - 不当作操作数的数字：行首列表序号（"1."、"**2.**"）、年份 / 月 / 日、编号（前缀"门店 7""区域 3"，后缀"37 号区""36、37 号区"）、名次"第 2"；"头部 10%""前 20%"这类分位定义里的百分数不当作待核数字。
  - 一行里有多句比较：每句分别核；带数字却核不了的句子仍报 `comparison_unchecked`（同一行已有比较句自动核过时，不带数字的定性比较句如"高出一大截"不再单独要求）。
- 逐行的判断规则：名次（自动核不了的"第 N 名"要有对应的 rank / argmax / topn / max_in，`ordinal_unchecked`）；最高级（`superlative_unchecked`；断言引用的名单被脚本 `filtered` 声明过、或图表带 `filter`，句中没写门槛时 `superlative_on_filtered`）；全称概括（`claim_generalization`，要 members / all / count / max_in；"全部实体中最……"这类限定范围的最高级不算）；外部知识句标 `<!--external-->`，没有推测语气时 `external_unhedged`，warning `claim_external` 汇总。
- `comparison_unchecked`（error，只在自动核不了时报）：正文行（含加粗的图表标题行，`#` 标题不查）里有比较词（远超 / 高于 / 低于 / 超过 / 不到 / 多于 / 大于 / 相差 / 高出 / 领先 / 落后 / "是……的 X 倍"……）、句中至少 2 个数字、又没有任何 `<!--check-->` 断言——"标准差 X 远超均值 Y"这种方向写反的句子没有机制能发现。加 `{"op": ">", "a": …, "b": …}`（相等用 `==`；倍数句断言倍数本身 `{"op": "==", "a": "{倍数键}", "b": 2.4}`）。"超过 1,900 起"这类紧跟数字的约数修饰不算比较词；同一行已报 `superlative_unchecked` 时不重复报。
- 结论先行（三项 suggestion，草稿和最终输出都查）：`title_is_topic`（主标题是话题词——以"报告 / 分析 / 概览 / 探索 / 总结 / 研究 / 洞察"结尾、或"XX 走势 / 分布 / 对比"、或不含数字且 ≤ 12 字；要写主线结论句，含关键数字）；`no_lead_conclusions`（主标题之后、第一个 `##` 之前的编号结论行 `1.` / `**1**` 少于 3 条）；`no_kpi_row`（全文没有 ```kpi-row 代码块）。
- 最后一个 `##` 章节要收束（suggestion `no_closing`：要有"意味着 / 值得跟踪 / 接下来"一类的回扣）；增速 / 份额 / 贡献没写时间窗给 warning `rate_without_window`（只在传了 `--date-col` 的时序 / 面板数据上报；截面数据没有时间窗）。
- `number_rounded_hit`（warning）：正文 / kpi-row / 图表标题里带 `%` 或"倍"的数字只是靠显示精度容差撞上事实值（"50%" 命中 49.6、"2 倍" 命中 2.36，|差| > 0.05），没写"约 / 近"——改写精确值，或在事实脚本里登记四舍五入后的值，或加"约"。`number_not_in_facts` 的判定不变。
- 边界标记：草稿里不写 `xiaohu-report-start` / `xiaohu-report-end`（`marker_in_draft`）。第五步输出时才加上。
- 表述：`"翻了 X 倍"`、伪造的核对凭证。
- `bar_axis_truncated`（error：柱状图数值轴不从 0 起会夸大差距；折线不从 0 起且未注明给 warning）；suggestion：`chart_title_not_conclusion`（图标题只描述内容、无数字）、`label_not_localized`（中文报告图上有英文实体名；facts.json 的 `names` 对照里的显示名核对时换回原名）。
- 热力图：`heatmap_index_out_of_range`（格子的 x / y 索引或名称在轴 data 里找不到）、`heatmap_axis_duplicate`（轴标签重复）、`heatmap_axis_mismatch`（相关性热力图两轴标签不是同一份 columns）；warning `heatmap_id_column`（相关矩阵轴上有 id / 编号列）。
- 饼图（warning）：`pie_tiny_sectors`（≥2 个占比 <1% 的扇区，合并成「其他」）、`pie_too_many`（advchart >8 个扇区 / 迷你饼图 >5 项）。
- 草稿开头的 `<!--mainline ...-->` 主线注释和 `<!--palette {...}-->` 视觉编码注释和其他 HTML 注释一样不参与核对，第五步输出时删掉。
- `advchart_too_simple`（警告）：单系列、≤ 3 个数值、没有 markPoint / markLine / markArea 的 advchart（柱 / 折 / 饼）——信息量太小，改成行内迷你图 + 一句话。
- `prose_run_no_chart`（警告）：连续 ≥ 3 段带数字的正文之间没有任何 advchart / 迷你图 / kpi-row——给带数字的结论句加行内迷你图。
- `minichart_no_color`（警告）：迷你折线 / 柱图没写 `color`，会落到渲染器默认色（折线红、柱图蓝）而和 palette 不一致——补上该实体的 palette 色。
- `chart_duplicate_data`（**error**）：某处迷你图（advminichart / 行内 `minichart:`）的数值数组与某张 advchart 的一条系列完全相同——同一组数据不画两遍，迷你图改画句子里说到的那几个数（子集 / 两项对比 / 单实体），或者删掉迷你图。
- `chart_duplicate_series`（**error**）：两张 advchart 的某条系列数值完全相同——同一组数据画了两张图，保留一张，另一张换切面（子集 / 占比 / 排名）或删掉。
- `too_many_charts` / `too_many_minicharts`（error）：advchart > 10 张 / 迷你图 > 10 处。一条洞察一张图（通常 4–8 张）；迷你图只给开头 / 结尾 / bullet 里真正需要提醒的关键数配。
- `axis_max_truncates` / `axis_min_truncates`（error）：数值轴声明的 `max` 小于系列最大值（或 `min` 大于最小值），那一段线被裁出图外、标注也消失（如纵轴上限 850 把 2014–2015 年 880–1083 的整段裁掉）。删掉 max / min 或设成覆盖全部数据；堆叠 / 瀑布图不查 min。
- `bar_axis_truncated` 对瀑布图（有透明占位柱的堆叠柱）不再报：期初总量很大时允许 `yAxis.min` 设在期初附近，在标题 / 正文写明"纵轴从 X 起"（否则 warning `axis_truncated_unmarked`）。
- `title_count_mismatch`（error）：图标题写了"N 个 / N 国 / 前 N 名"，类目轴（或饼图）里的条目数不是 N。补齐条目或改标题，Top-N 连续截取不跳项。
- `minichart_mixed_source`（error）：时间轴迷你图的点没有全部落在 `facts.charts` 的同一条系列上——把美元价格和指数值连成一条线、把两个实体的值拼在一起都会被抓到（逐点核对对这种图是盲的，每个值单独看都存在）。迷你图的点全部从同一条已登记系列里取。没有任何系列覆盖这些期时不报（交给逐点核对）。
- `palette_color_mismatch` / `entity_color_inconsistent` / `palette_color_reused`（error）：advchart 系列的颜色和 `<!--palette-->` 里该实体的色值不同 / 同一实体在不同图里颜色不同（且没写进 palette）/ palette 里一个色值对应多个含义（如 `#fb8072` 既是"正"又是"焦点"）。焦点 = 主角实体自己的颜色，不另设色。
- `claim_list_unchecked`（error）：名单句——"41 个国家……包括中国、泰国""前 10 名中有 4 个欧洲国家""印度 1960 年并不在前十"——同一行没有断言。点名成员用 `members`（`"mode": "contains"`），"前 N 里有 K 个"先把名单算进 facts 再 `members`，"在 / 不在前 N"用 `rank` 或 `topn`。名单对不上就改句子。
- `chart_title_not_conclusion` 从 suggestion 提到 **warning**：图标题只描述画了什么（以走势 / 分布 / 对比 / 排名 / 变化 / 构成结尾、没有数字）。满篇"XX 走势"的标题让读者看不出每张图的结论。`chart_titles_mostly_topic`（error）：≥ 3 张 advchart 里描述式标题超过一半。
- `unique_unchecked`（error）："唯一 / 只有一只 / 仅有一个"必须有 `count … expect 1` 断言（满足条件的实体数 = 1）；argmax / rank 只证明"最极端"，证明不了"唯一"。
- `count_unchecked`（error）："9 年里 6 年上涨""连续三年翻倍""几乎不超过 5%"这类计数 / 连续性判断要 `count`（或 trend + strict）断言；不完整首末期先排除再数。
- `ordinal_unchecked` 扩展："次之 / 其次 / 第二"= 名次 2，"领先 / 居首 / 最大的是"= 名次 1，和"第 N"一样自动核或要求 rank 断言。
- `external_unmarked`（error）：句里有"导致 / 因为 / 主因 / 来自"类词 + 产品 / 估值 / 泡沫 / 疫情 / 政策 / 基建项目这类数据里没有的因素，又没标 `<!--external-->`、没有推测语气。
- `ratio_of_percent`（error）："807% 是 39.7% 的 20 倍"——两个百分比相除的"倍"（财富倍数其实 6.5 倍），改成期末财富之比或不写"倍"。
- `interval_unsupported`（error）：写了"95% 区间 / 置信区间 / 仍在正常波动范围内"却没给出区间两端；脚本 `within_normal_range` 为 null（历史 ±2σ 跨度 > 100 个百分点）时不得写"正常范围"。
- `partial_period_unmarked`（error）：`--data` 的首末日期落在不完整的年 / 月里，图的横轴画了这一期却没标"（至 7 月）/ 不完整"——合计天然偏低，读者会当成骤降。
- `pie_not_composition`（error）：饼图 / 迷你饼图画的是收益 / 指数 / 增速 / 均值 / 价格 / 回撤这类不能相加的量，或含负值；`pie_sum_not_100`（warning）：扇区像百分比但合计不是 100。
- `minichart_too_few_points` / `minichart_too_many_points`（error）：迷你折 / 柱图 < 3 个值（直接写数字）或 > 12 个值（整条序列用 advchart）。`minichart_label_format`（error）：时间标签不是 2013-05 / 2013 / 2013Q2 这类标准写法（"13/3"既对不上数据期也绕过来源核对）。
- `chart_duplicate_data` 改为容差比较（0.6%，四舍五入差异也算同一组数）；`minichart_subset_of_chart`（error）：迷你图 ≥ 3 个值且占某条 advchart 系列一半以上的点——把主图缩小再画一遍。
- `field_name_in_prose`（error）：正文出现 `extra_details.increments`、`value_col` 这类字段名 / 代码标识（palette 和 names 里登记的实体名、全大写代码不算）。`process_word_in_prose`（error）：正文或数据说明出现"导入脚本 / 展开嵌套 / normalized / 事实清单 / advchart"等过程用语。
- `mixed_language_title`（warning）：中文报告的标题里夹英文单词（实体名、全大写代码不算）。
- `closing_after_data_note`（error）：「数据说明」之后还有 `##` 章节——数据说明是正文最后一节，结尾收束要在它前面。
- `ranking_should_be_horizontal`（suggestion）：≥ 6 个非时间类目的竖柱、标签旋转或较长，改横向条形。

通过时 `check_line` 为 `CHECK_OK numbers=N claims=C sha=<草稿的 12 位 sha>`。
`table_should_be_chart`（suggestion）：≥3 行的"名称 + 同单位数值"Markdown 表格（带日期列的明细、单位混排的指标汇总、文字说明为主的表不算），改画条形 / 分组条形 / 哑铃 / 堆叠 / 折线。
`followup_too_many` / `followup_too_long` / `followup_too_technical`（suggestion）：「建议的后续分析」超过 4 条、单条超过 30 字、含列名 / 代码格式 / 统计术语。

### 最终输出模式（离线评测用，技能流程不跑）：`report_check.py <已输出的报告>.md --final --draft ./report_draft.md [--facts ./facts.json --facts ./analysis --data ...]`

技能流程里第五步不跑这一条：模型把核对通过的草稿删四种注释、包 start / end 块、建议放 end 之后直接输出。这一模式留给离线评测：把模型**实际输出到对话里**的内容存成文件来核，看有没有在 start 之前或最后一条建议之后夹带"分析已完成……报告已通过数据核对……已写入工作区"这类过程文字。

断言注释在第五步按要求删掉了，名次 / 最高级 / 比较句已在草稿上核过，所以 `--final` **不再要求断言、不再从句中数字复算**（否则删了断言的正文永远过不了）。它只核：

| error 类型 | 含义 |
| --- | --- |
| `marker_unfenced` | 标记行不是代码块（没有三反引号，或写成 ```` ```xiaohu-report-start``` ```` 一行） |
| `marker_missing` / `marker_duplicate` / `marker_order` | 缺 start 或 end 的合法代码块（一行围栏 + 一行 JSON + 一行围栏）/ 不止一对 / end 在 start 前 |
| `marker_json` / `marker_title_mismatch` | 块内不是 `{"title": "…"}` / start 与 end 的 title 不一致 |
| `process_text` | start 之前有过程文字（"第五步 — 输出报告""核对通过，下面是报告"；step-summary 代码块允许），或 start 与 `#` 主标题之间夹了文字 |
| `report_wrapped` | 整份报告被包进 ```` ```markdown ```` 代码块 |
| `comment_left` | 残留 `<!--check-->` / `<!--external-->` / `<!--mainline-->` / `<!--palette-->` 注释 |
| `followup_inside_report` / `text_after_end` | 「建议的后续分析」放在 end 之前 / end 之后除了建议还有别的正文 |
| `text_after_followups` | 建议的 bullet 之后还有文字（"分析已完成""已通过核对""写入了工作区"……）——回复到最后一条建议就结束 |
| `final_body_mismatch` | 传了 `--draft`：start 与 end 之间的正文 ≠ 草稿删掉四种注释后的正文（逐行比，忽略行尾空白和空行），end 之后的建议 ≠ 草稿里的建议；追问模式只输出片段（正文没有 `#` 主标题）时，片段每一行都必须在草稿里出现。要改先 Edit 草稿、重跑草稿核对，再按草稿组装输出 |

没传 `--draft` 给 warning `final_no_draft`。传了 `--facts` 时图表数值 / 正文数字按草稿模式的规则照常核（不含断言要求与比较句复算）。
通过时 `check_line` 为 `CHECK_OK final=1 numbers=N sha=<最终输出的 12 位 sha>`（草稿的 `check_line` 仍是 step-summary 要引用的那一行）。
