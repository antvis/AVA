# 向量检索平均召回率达到 95%，为什么有些查询仍会漏掉一半近邻？

固定搜两个桶时，合成数据的 2,560 条查询平均命中 95.039%，其中 48 条最多只找回 5 个近邻。**仅占约四分之一的小 gap 组贡献了其中 43 条。** 如果搜索工程师愿意承担更高的尾部扫描量，可以优先评估给这些查询多搜一个桶的策略。若有严格的单次延迟上限，应先在目标设备上复测。

## 从仓库根目录运行

AVA 4.0.2，Node.js ≥22.13。首次按仓库 CI 参数安装和构建，无需模型密钥。以下使用 PowerShell。

```powershell
npm.cmd install --legacy-peer-deps --no-package-lock
npm.cmd run build:cjs
node examples/industry-cases/ivf-probe-audit/run.mjs
```

第三行即可离线复跑主案例。首行输出是新建的系统临时目录。`experiment.mjs` 生成 queries.csv 和独立的 timing.json。`verify.mjs` 回读 CSV，检查键、完整查询集合、分组和每批分配。`run.mjs` 用本地 AVA CLI 的 source 取得临时 ID，schema 确认表 data，query 执行下列 SQL，finally 释放该 ID。每张表检查截断标志、实际行数和字段，再逐项与 Node 重算及已保存的 AVA 结果比较。整数和文本精确相等，非整数绝对误差 ≤1e-10。任一环节失败返回非零退出码。

|问题与实际 SQL|合成数据|手写数字|
|---|---|---|
|[均值、尾部与逐种子结果](sql/summary.sql)，run_seed 为 0 表示汇总|[18 行](reference/synthetic/summary.json)|[6 行](reference/digits/summary.json)|
|[按固定策略的同一查询配对](sql/pairs.sql)，all 为总计|[8 行](reference/synthetic/pairs.json)|[8 行](reference/digits/pairs.json)|
|[逐批检查再汇总违规数](sql/budget.sql)|[40 批](reference/synthetic/budget.json)|[29 批](reference/digits/budget.json)|
|Node 单独计时|[合成](reference/synthetic/timing.json)|[手写数字](reference/digits/timing.json)|

### 独立数据与测试

[UCI Optical Recognition of Handwritten Digits](https://archive.ics.uci.edu/dataset/80/optical+recognition+of+handwritten+digits)，Alpaydin & Kaynak (1998)，[DOI](https://doi.org/10.24432/C50P49)，[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。可以直接指定包含原始 .tra 和 .tes 的目录，或先下载到仓库外。

```powershell
Invoke-WebRequest 'https://archive.ics.uci.edu/static/public/80/optical+recognition+of+handwritten+digits.zip' -OutFile ../digits.zip
Expand-Archive ../digits.zip ../digits
node examples/industry-cases/ivf-probe-audit/run.mjs --uci ../digits
node --test examples/industry-cases/ivf-probe-audit/audit.test.mjs
node examples/industry-cases/ivf-probe-audit/replay.mjs 42 148
node examples/industry-cases/ivf-probe-audit/replay.mjs 42 35
node examples/industry-cases/ivf-probe-audit/replay.mjs 2026 0 ../digits
```

[digits.mjs](digits.mjs) 核对原文件 SHA-256、行数及 65 列整数。保留前 64 维（0–16），去掉末列类别（0–9）。以同一线性同余生成器、种子 2026 对 3,823 条训练记录从末尾向前 Fisher–Yates 洗牌，前 512 条校准，后 3,311 条按新顺序编号建库。1,797 条测试记录保持原顺序。没有使用类别、归一化或根据测试结果改参数。

## 三个判断

|数据与策略|Recall@10|严重漏检次数（比例）|总桶数 / 均桶|平均 / P95 扫描条数|P50 / P95 微秒|
|---|---:|---:|---:|---:|---:|
|合成 fixed|95.039%|48 (1.875%)|5120 / 2|276.81 / 401|14.7 / 24.7|
|合成 adaptive|96.477%|20 (0.781%)|5126 / 2.002|274.87 / 515|14.7 / 27.5|
|合成 offline|96.492%|19 (0.742%)|5120 / 2|274.44 / 515|14.7 / 27.8|
|数字 fixed|92.643%|66 (3.673%)|3594 / 2|218.72 / 318|30.2 / 46.1|
|数字 adaptive|94.819%|23 (1.280%)|3670 / 2.042|223.97 / 387|31.4 / 55.4|
|数字 offline|94.352%|31 (1.725%)|3594 / 2|219.20 / 378|30.8 / 55.1|

1. **哪些查询值得多搜？** 最近两个中心的平方距离接近时，gap 小，分桶边界附近可能有近邻散落到其他桶。合成小 gap 组 624 条中有 43 条严重漏检，中间组为 5/1318，大 gap 组为 0/618。数字小 gap 组也占固定策略严重漏检的 54/66。gap 只反映中心间的相对差距，无法保证第三桶一定有用。
2. **多给的桶能解释全部收益吗？** 逐批相同桶数下，两份数据仍分别多命中 372、307 个近邻，扫描总量变化为 −6,045、+873。说明在这些批次里重新分配有价值。桶大小不同，同桶数没有控制扫描量。数字在线版多用 76 桶、多扫 9,446 条，比离线版少 8 次严重漏检。在线与离线的分配对象也不同，无法把差异全部归于额外预算。
3. **谁付出了代价？** 在线版合成改善 / 持平 / 退步为 237 / 2313 / 10，消除 28 次严重漏检，新增 0 次。数字对应 211 / 1532 / 54，消除 43 次，新增 0 次。数字小 gap 组多命中 462 个，大 gap 组少命中 71 个，净增 391 个。离线版两组数据分别有 15、72 条退步，严重漏检分别消除 29、35 次，均无新增。

**按 ID 核查。** 种子 42、查询 148 的 gap 约 0.194819。固定查桶 3、26，扫描 293 条，命中 5 个。追加桶 4 后扫描 531 条，找回 3825、1698、3089、3634、3854，全部命中。反例是查询 35，gap 约 0.642958。由桶 25、1 缩至桶 25，扫描从 265 降至 140，却漏掉桶 1 的 ID 2525，命中从 10 降至 9。回放共享训练索引，另算距离并全排序，按桶归属筛选后与有界精排逐 ID 比较。

## 生成、口径与边界

自制教学版 [IVF-Flat](https://github.com/facebookresearch/faiss/wiki/Faster-search)。[ivf.mjs](ivf.mjs) 以种子 42–46 各生成 32 个 16 维标准高斯中心。每次均匀选簇并加 0.8 倍标准高斯噪声，依次生成库 4096、评测 512、校准 512 条。两类数据都用前 32 条库向量初始化，仅在库上做 12 轮 Lloyd 更新，空桶保留中心，最后重新分桶并检查唯一归属。全库按平方欧氏距离、库 ID 升序取前十。IVF 按同距离、桶号升序选桶，对未压缩向量按同一规则精排。

queries.csv 每行对应一次策略评测，合成 7680 行，数字 5391 行。

- `dataset, seed, query_id, strategy` 联合唯一。ID 从 0 开始。配对用前三列，防止跨种子或跨数据集误连。
- `gap` 为 1 − d1/d2，d1、d2 是最近、次近中心的平方距离，d2 为零取 gap=0。`lo, hi` 为独立校准 gap 升序下标 128、384，评测前冻结。`band` 对三策略一致。低于 lo 为 low，达到 hi 为 high，其余 middle。
- `batch_id` 为原始查询序号整除 64。`probes` 为访问桶数。fixed 恒为 2，adaptive 按 low / middle / high 依次为 3 / 2 / 1。offline 每批按 gap、查询 ID 升序，两端各取 floor(n/4) 条分别查 3、1 桶，其余查 2 桶。整批 128 桶，数字尾批 5 条共 10 桶。离线分配依赖同批查询。
- `scanned` 为访问的库向量数，不含中心。`hits` 为精排结果与全库前十的 ID 交集大小，`recall10` 始终除以 10，候选不足不补齐。`severe` 在命中 ≤5 时记 1。

Windows 10.0.26300、i7-13650HX、Node 24.17.0。每种策略预热一遍，再循环轮换顺序测 6 轮，hrtime.bigint 计入中心距离、选桶、候选距离及前十精排。训练、穷举、读写和 SQL 在计时外。按策略合并单次耗时，扫描与耗时分位数均取升序第 ceil(p×n) 个值。重复计时不增加质量样本数。离线计时未含预分配、批排序及等待，不能据此比较在线端到端延迟。两份数据在线 P95 扫描和本次 P95 延迟都上升，未证明提速。微秒级耗时受 JIT、GC 和机器负载影响。合成分布已做预实验，数字只补充一种分布，不能据此推断生产效果。
