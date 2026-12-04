# 引文的证据在哪一段？

投稿前，选出一句需要核查的主张。AVA 从对应的被引全文里排出候选，给出原文位置。核查时要把研究对象、对照条件、测量指标和数值一起对上。

## 例一 · 同一个 0.29，写的是什么？

2019 年的餐盘研究在引言第 6 条引用中，用 **0.29** 表述较大餐具对食物摄入的效应。先打开引文，再看被引综述中的两个位置。 [引用所在段落](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par7) · [第 6 条书目](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#CR6)

| 被引综述的位置 | 0.29 在这里的含义 | 词干 BM25 顺序 → AVA 顺序 |
| --- | --- | --- |
| [作者回复中的 Figure 7 解释](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-sec-0138) | 餐具大小子组的**标准化效应量点估计**是 **0.29**，95% CI 为 0.07–0.51。 | 第 3 → **第 1** |
| [食物、酒精和烟草的产品类型比较](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-sec-0095) | 食物研究的点估计是 **0.38**，95% CI 为 **0.29**–0.46。0.29 是**区间下界**。 | 第 1 → 第 2 |

在第一处可用「Figure 7 shows」定位段落，或直接打开[原始 Figure 7](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-fig-0007)。它支持引用中的餐具子组数值。第二处把餐具、份量或包装研究纳入更宽的比较。沿第二处引用会用错效应量和适用范围。

## 例二 · 风味评分可以支撑哪半句话？

2023 年的盛餐研究用第 34 条引用讨论包装重量对风味评价的影响。核查目标选为**实际测到的结果**，将 `Results` 小节优先列出。AVA 的首个候选来自被引论文 Study 1 的结果段，可在小节内查「Another serial mediation analysis」。作者报告包装重量与更高的风味强度评分相关，风味强度还与风味评价相关。实际吃下多少仍需要查看直接测量摄入量的研究。 [引用段所在小节](https://pmc.ncbi.nlm.nih.gov/articles/PMC10456203/#sec003) · [被引论文结果](https://pmc.ncbi.nlm.nih.gov/articles/PMC5636136/#sec010)

## 手头只有书目

同一份 2019 年稿件的第 10 条引用没有把被引全文纳入样例。AVA 显示**全文缺失、证据待核查**，保留引文和 DOI，仍可另查撤稿公告。 [引用所在段落](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par8) · [公告核查示例](WALKTHROUGH.md)

[复跑这三条引文](evidence/README.md) · [核对查询预期结果](evidence/expected-shortlist.json) · [数据与署名](DATA_LICENSES.md)
