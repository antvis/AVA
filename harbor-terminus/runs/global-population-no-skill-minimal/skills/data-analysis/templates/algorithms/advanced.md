# data_analyze.py 进阶方法 — 密度 / 聚类 / 降维 / 季节性分解

实现：`<Base directory>/templates/algorithms/data_analyze.py`（numpy 自实现，需要 `pip install numpy`；`--tsne` 缺 sklearn 时自动回退 PCA）。按需选用，**只在数据形态契合时启用**，不要无脑全开；启用后结果包装成「进阶可选洞察」（subtype：density / cluster / dimensionality / seasonality，计分与构件见 `templates/report_components.md`「洞察目录 → 构件映射」），与 3b 自动洞察一起按 score 进报告。进阶方法本身是用户主请求时（"帮我做聚类""做季节性分解"），让它当报告主轴，其余洞察退为佐证。

## 触发条件速查（命中才跑）

| 方法          | 启用条件（命中才跑）                                            | 主要输出字段（供写报告取数）               |
| ------------- | --------------------------------------------------------------- | ------------------------------------------ |
| `--kde`       | 一个或多个连续数值列（缺省取前 4 个），想看分布形态             | `kde.<col>.{x, density, peak_x}`           |
| `--cluster`   | ≥2 个数值特征列，想做客户/样本分群（如 RFM、画像）              | `cluster.{points, centers, silhouette, profile, naming_note}` |
| `--tsne`      | ≥3 个高维数值列，投影到 2D 画散点（`--k` 按聚类着色）观察聚集   | `tsne.points`（`method` 标注是否回退 PCA） |
| `--pca`       | 高维（≥2 列）投影到 2D 画散点（`--k` 按聚类着色）+ 看主成分占比 | `pca.{points, scree_ratio}`                |
| `--decompose` | 较长时序（≥2 个完整周期），想拆趋势与季节性                     | `decompose.{trend, seasonal, residual}`    |
| `--dbscan`    | 想识别离群/噪声点或非球形簇（KMeans 不适用时）                  | `dbscan.{points, n_noise, n_clusters, profile}` |

## 共用参数（散点类）

散点类方法（cluster/tsne/pca/dbscan）共用参数：`--label-col` 给每个点命名、
`--tooltip-col`（可重复）把关键数值拼进点名（tooltip 用 `{b}` 即可显示）、
`--max-points`（默认 200，超出随机抽样，输出 `sampled: 1`）。
特征 >2 列时坐标自动 PCA 投影到 2D（`coord_cols: ["PC1","PC2"]`）。

散点类（cluster / tsne / pca / dbscan）**务必传 `--label-col`**；要在 tooltip 显示指标就加 `--tooltip-col`（可重复）。脚本把名称 + 指标拼成现成的 `name`，每点输出 `{name, cluster, value:[x,y]}`，advchart 的 tooltip 只用 `{a}` + `{b}` 即可显示「名称 + 关键数值」。`--decompose` **务必带 `--date-col`**：脚本据此按时间排序；不给则按文件原始行序计算，若未排序则结果无意义。

### --kde 核密度估计（密度曲线）

触发：看单变量分布形态（偏态/多峰）、或双 KDE 对比两组分布（§12）。

```bash
python3 <Base directory>/templates/algorithms/data_analyze.py f.csv \
  --kde --value-col price [--value-col score]   # 可多列；缺省取前 4 个数值列
```

输出按列名分组：`kde.<列名>.{n, bandwidth, x[], density[], peak_x, mean, median}`
（Silverman 带宽，128 点网格；每列需 ≥5 个数值）。`x`/`density` 直接作折线数据。

### --cluster KMeans 聚类（散点+簇心）

触发：多数值特征分群画像（客户/门店/商品分层）。

```bash
python3 .../data_analyze.py f.csv --cluster \
  --value-col recency --value-col frequency --value-col monetary \
  [--k 3] [--label-col name] [--tooltip-col amount] [--max-points 200]
```

`--value-col` 需 ≥2 个（缺省取全部数值列，`--label-col` 指定的列不算特征）；`--k` 默认 3。
特征标准化后 k-means++ 聚类。输出：`k / n / used_cols / coord_cols / label_col`、
`centers`（原始尺度簇心）、`cluster_sizes`、`inertia`、`silhouette`（<0.2 分离度差，
报告慎下"分群清晰"结论）、`overall_means`、`profile`、`naming_note`、`sampled`、
`points[].{value:[x,y], cluster, name?}`。viz：聚类散点（§13）。

**簇画像 `profile[]`（给簇起名、写分群结论只看这里，不要盯着 centers 猜）**，每簇一项：

```json
{"cluster": 1, "size": 12, "share_pct": 15.8,
 "feature_means": {"品类A": 1836.2, "品类B": 1210.5, "...": 0},
 "vs_overall": {"品类A": 2.5, "品类B": 1.9, "...": 0},
 "vs_overall_sigma": {"品类A": 1.84, "品类B": 1.2, "...": 0},
 "distinguishing": ["品类A 偏高 ×2.5", "品类F 偏高 ×2.5"],
 "suggested_name": "整体偏高型（品类A 最突出）",
 "other_means": {"TOTAL": 4035.0}}
```

- `feature_means` 原尺度均值；`vs_overall` = 簇均值 / 全体均值（全体均值 ≤0 的特征为 null）；
  `vs_overall_sigma` = (簇均值 − 全体均值) / 全体标准差，与聚类所在的标准化空间一致。
- `distinguishing`：按 σ 偏离最大的 1–2 个特征及方向（第二个 ≥0.5σ 才列）。按 σ 而不是按倍数排，
  是因为均值接近 0 的小计数特征（1.5 → 5 就是 ×3）会抢走簇名。
- `suggested_name` 规则：所有特征都 ≥1.3 倍 → "整体偏高型（X 最突出）"；都 ≤0.7 倍 → "整体偏低型（X 最突出）"；
  最大偏离 <0.25σ → "接近全体均值型"；否则取 `distinguishing[0]` 的特征，如 "品类A 偏高型"。
  报告里的簇名直接用它或在它基础上改写，**不要按"低 / 中 / 高 / 极高"这类量级词随手起**。
- `other_means`：未参与聚类的数值列（`--tooltip-col` 优先，再补其余数值列，最多 12 个）在每簇的均值。
  想按总量 / 总分等**未参与聚类的指标**命名或排序簇时，先看这里——各簇在该指标上未必单调
  （"极高"簇的平均总量可能比"高"簇还低），`naming_note` 字段就是这条提醒。

### --tsne t-SNE 降维散点

触发：高维数据的邻域结构可视化（比 PCA 更能拉开簇）。

```bash
python3 .../data_analyze.py f.csv --tsne \
  --value-col f1 --value-col f2 --value-col f3 [--k 3] [--label-col name]
```

缺 sklearn 自动回退 PCA：`method` 字段为 `tsne` 或 `pca_fallback`
（回退时 `coord_cols` 为 `["Dim-1","Dim-2"]`，报告里注明是线性投影）。
`--k` ≥2 时用 KMeans 给点着色（`points[].cluster`），否则 `k: null`。
输出：`method / used_cols / coord_cols / n / label_col / sampled / k / points`。
需 ≥2 个数值特征列且 ≥5 行。

### --pca PCA 降维（散点+碎石图）

触发：降维可视化 + 回答"几个主成分解释了多少方差 / 哪些原始变量主导"。

```bash
python3 .../data_analyze.py f.csv --pca \
  --value-col f1 --value-col f2 --value-col f3 [--k 3] [--label-col name]
```

输出：`n_components`、`explained_variance_ratio[]` / `cumulative_ratio[]`、
`scree_ratio[]`（全部主成分方差占比，画碎石图）、`loadings[]`（各主成分对
原始列的载荷，解释轴含义）、`points / sampled / k / used_cols / coord_cols / label_col`。
需 ≥2 个数值特征列且 ≥3 行；`--k` 同 --tsne 用于着色。

### --decompose 时序季节性分解

触发：拆"趋势 vs 季节 vs 残差"，或回答"这个指标的周期性有多强"。

```bash
python3 .../data_analyze.py f.csv --decompose \
  --value-col amount [--date-col date] [--period-len 12] [--period M]
```

取第一个 `--value-col`；`--date-col` 给定时先按日期排序（强烈建议给）。
`--period-len` 缺省按 `--period` 推（D→7、W→52、M→12、Q→4）；需 ≥2 个完整周期。
输出：`model / period / n`、`observed[] / trend[] / seasonal[] / residual[]`
（等长序列，画三联折线）、`seasonal_index[]`（单周期季节因子）、
`seasonal_strength`（0-1，≥0.6 才说"季节性显著"）、`scope`。

### --dbscan 密度聚类

触发：不规则形状簇、或要显式识别噪声/离群点（KMeans 做不到）。

```bash
python3 .../data_analyze.py f.csv --dbscan \
  --value-col x --value-col y [--eps 0.8] [--min-samples 5] [--label-col name]
```

`--eps` 默认 0.8（**标准化空间**的邻域半径）、`--min-samples` 默认 5。
样本 >3000 会拒跑（提示先 `--sample`）。输出：`eps / min_samples`、
`n_clusters`、`n_noise`（噪声点数）、`cluster_sizes`、
`points[].{value:[x,y], cluster, name?}`（`cluster: -1` 为噪声点，散点单独着色）、
`used_cols / coord_cols / label_col`、`overall_means`、`profile`（结构与 `--cluster` 相同，
噪声点不进画像）、`naming_note`。全是噪声 → 调大 eps；只有 1 簇 → 调小 eps。

## Python API（需 numpy，入参为数值数组 / 矩阵，便于组合计算）

```python
from data_analyze import (kde_1d, kmeans, pca, tsne_embed,
                          seasonal_decompose, dbscan)

# 从 records(list[dict]) 构造数值矩阵 X（丢弃含缺失/非数值的行）；series 为单列数值序列
def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None
cols = ['recency', 'frequency', 'monetary']
X = [row for row in ([_num(r.get(c)) for c in cols] for r in records)
     if all(v is not None for v in row)]
series = [x for x in (_num(r.get('amount')) for r in records) if x is not None]

kde  = kde_1d([float(r['price']) for r in records])              # 密度曲线 {x, density, peak_x}
km   = kmeans(X, k=4)                                            # X 为 n×d 矩阵 → {labels, centers, silhouette}
pc   = pca(X, n_components=2)                                    # → {projection, scree_ratio, loadings}
emb  = tsne_embed(X)                                             # → {coords, method}（缺 sklearn 自动 pca_fallback）
dec  = seasonal_decompose(series, period=12)                    # → {trend, seasonal, residual, seasonal_strength}
db   = dbscan(X, eps=0.8, min_samples=5)                        # → {labels(-1=噪声), n_clusters, n_noise}
```
