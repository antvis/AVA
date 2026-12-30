# 样本、许可与数据字典

Dillon Wong, [Flight Prices, Version 1](https://www.kaggle.com/datasets/dilwong/flightprices)，
[字段说明](https://github.com/dilwong/FlightPrices)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
原始记录来自 Expedia 2022 年美国境内单程报价。案例随附的数据由原始记录筛选、去重、聚合及跨日匹配得到，按同一许可提供。转载案例或在网站展示派生数据时请保留作者、来源、许可和这些变更说明。作者与数据平台未为本分析背书。

## 取样

以 4 月 17 日作为第 0 天。4 月 16 日在先导检查中只覆盖提前 1～10 天，排除这个边界日。保留之后到 10 月 5 日的日历时间轴，包含没有观测的日子。选择 ATL–BOS、LAX–IAD、JFK–LAX、DEN–SFO、ORD–MIA、DFW–DEN、BOS–SFO、EWR–ATL 双向，用于覆盖若干长短距离和两组已知对照案例。便利样本，未按客流或全国市场份额抽样。

固定搜索机场与实际起降机场一致、当地起飞日期一致、直飞、coach、非 Basic Economy、不可退款。使用 totalFare 转为整数美分。没有统一起飞时段、行李权益或座位偏好，最低报价可能来自不同航司。时间戳代表数据中的计划时间，不证明实际执飞。查价只有日期，双向报价无法保证同一分钟可买到。

同一查询日、出发日期、机场对内，以航司代码及起降时间戳识别航班特征。对重复特征取最低价，平价时按票价代码字典序。再选当天该出发日最便宜的特征，平价依次按航司、起飞、到达排序。时间变动会导致漏配，同时间同航司也可能误配。没有可靠航班号，不以 legId 作为唯一身份。选中后精确查找日历第 7 天的同特征最低报价，避免多对多关联。代码相同的子组只检验两天最低产品的代码是否一致，不能说明其他产品都消失了。

## 文件

- `data/manifest.json` 记录各步计数、日历范围、完全缺失日、固定航线及解压后快照的 SHA-256。product_rows 限于入样航线、查询日期及票价条件。duplicate_keys 是重复的额外行数，price_conflicts 按读入时与该键已见最低价不同计数。
- `data/coverage.csv` 每个日历日、方向一行，列出提前 1～60 天中有报价的天数与缺失提前期。零覆盖保留。缺失可能源于采集、产品过滤、时刻变化或库存，不能据此判定售罄。
- `data/quotes.csv.gz` 每行对应一个有可比报价的 (q, d, origin, dest)。不插值，不用上一天的价格填充。CSV 金额为整数美分，汇总中位数可出现半美分。

|字段|含义|
|---|---|
|q、d|查询日、原定出发日相对 2022-04-17 的日历天数，d−q 是提前期|
|origin、dest|有方向的实际起降机场，与搜索条件一致|
|cents|该日该出发日的含税最低可观察报价|
|carrier、dep、arr|选中报价的航空公司代码、出发和到达 Unix 秒|
|basis|该报价的 fareBasisCode|
|offers|当日该出发日去重后的特征数|
|matched7|日历第 7 天同特征的最低美分报价，未匹配或超出观察期为空|
|same_basis7|两次最低报价的票价代码相同为 1，不同为 0，缺证据为空|

matched7、same_basis7 是结果标签，只用于事后核对。阈值决策仅使用当时及更早的 cents。第 7 天最低价由 AVA 按 q+7、相同 d 和机场对重新关联。

## 可选的原始重建

日常复现无需下载原始 ZIP。需要审计时，在案例目录运行以下命令，选择有足够空间的独立目录。原始压缩包约 5.92 GB，CSV 约 31 GB。脚本逐行读取 ZIP，内存中只保留目标航线的合格特征，读取到文件末尾时校验 ZIP 成员 CRC。固定前缀与字段检查只适用于这个版本。

```sh
python3 scripts/download.py /tmp/flight-prices-v1.zip
python3 scripts/prepare.py /tmp/flight-prices-v1.zip --out /tmp/rebuilt-air
diff data/manifest.json /tmp/rebuilt-air/manifest.json
diff data/coverage.csv /tmp/rebuilt-air/coverage.csv
```

如果 Kaggle 要求登录，直接从上方数据页取得 Version 1 的 ZIP 再运行后两步。源文件与生成的完整临时表均无需提交。不同压缩库生成的 gzip 字节可能不同，比较解压后哈希。

## 快照审计与原始身份复核

固定样本从 1,881,198 行产品报价中排除 27,457 行机场或日期不符的记录，再扣除 106 行重复键，得到 1,853,635 条特征观测。135,040 个日级格有价，理论网格为 172 × 16 × 60 = 165,120 格。5 月 15、16 日没有观测。理论格不一定有可售航班。

[快照检查](scripts/audit.py)逐格对照日历和方向，用出发机场时区核对起飞日。若原特征仍出现，匹配价格不能低于七天后同日最低价。若两次选中的最低价特征相同，还能直接核对匹配价和票价代码。若后来由别的特征胜出，单靠最低价快照无法证实原特征是否真的消失，或排除所有看似合理的标签篡改。原始产品行数、冲突数也只能做算术和范围检查，需重建才能复核来源。

可选运行 `python3 scripts/identity.py /tmp/flight-prices-v1.zip`，逐端点按方向、日期、特征和价格回查 legId。对本样本的原始筛选记录复查，48,620 对中有一对 ID 不同（LAX → JFK，q=27，d=43）。ID 一致也不能保证航班号相同。该检查与重建共用源行过滤，不能检验所有入样偏差。

## 输出约定

- [公共查询](queries/base.sql)在完整日历上做范围窗口。五天缺一格就不比较该窗口。主分析在原定提前 14～35 天且 q ≤ 164 的起点上配对。同日半径分析无需未来报价，另要求完整 15 日。提前期始终相对原计划。
- JSON 通常存美分总和与计数，除以相应 n 再除以 100 得平均美元。mean_pct 为逐笔节省率的均值，单位为百分点。分位数用最近秩，偶数样本中位数取中间两数平均。图表和正文最后才舍入。
- 15 每个提前日按指标分行。flex_now、flex_later 为改期节省，fixed_wait、flex_wait 为等待成本，interaction 为前两项的后值减前值，second_day 为从 ±1 放宽至 ±2 的增量。sync_interaction 另限五个日期各自都严格涨价。正、平、负计数各除以该行 n。16 的 post 为事后分段，week 从 14 天起每七天分组，末日单列。
- 17 中四个互斥组为 no_today、missing_center、missing_neighbor、paired。其余为重叠对照，不能相加。金额仅累计有值的比较，分别用 today_n、fixed_n、wait_n、advantage_n 作分母，s0 用 n。21 只列有配对的日和方向。
- 19 的 starts 包含无终点的起点，common 要求第七天窗口完整，full 要求八次窗口都完整。early 含首日，delay 为等待天数合计。涨跌、节省和延迟按 priced 计算。20 中 delay、saved_cents、costlier、p90_cents 都只使用 common_n。22 的两个均值直接以美分给出，改期者分母为 move_n。
- 时段按查询日切分。pilot 为 q=0～50，阈值回测从 q=30 开始。bridge 为 51～92，holdout 为 93～164。末段名称沿用原查询，已反复查看。滚动历史可用此前已公开的报价，过渡期路径也可跨入后段。42 天窗口在样本开头只使用实际可见历史，仍需满足最低条数。

时间分块与随机延迟结果位于 [统计附录](results/statistics/sensitivity.json)，为 Python 辅助计算，单位为美元。重建下载时若网络中断，先核对上次的 .partial 文件，再换用新的目标文件名重试。源下载地址可能指向更新版本，脚本以 v1 大小和 CSV 成员 CRC 拒绝版本漂移。
