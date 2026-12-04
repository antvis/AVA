# 引文的证据在哪一段？

这页用公开论文演示。2019 年的餐盘研究充当待核查稿件，它引用的 Cochrane 综述是要回去找证据的原文。自己的论文也能走同一条路径，从 Word 或 PDF 复制待查的一句话，再提供对应书目的 DOI。 [用自己的稿件](evidence/README.md#从-word-或-pdf-复制一句话)

## 例一 · 同一个 0.29，写的是什么？

2019 年的餐盘研究在引言第 6 条引用中，用 **0.29** 表述较大餐具对食物摄入的效应。这里用标准差当尺子，比较使用较大或较小餐具时摄入量的差值。被引综述有两个位置都写着 0.29。 [引用所在段落](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par7) · [第 6 条书目](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#CR6)

| 被引综述的位置 | 0.29 在这里的含义 | 词干 BM25 顺序 → AVA 顺序 |
| --- | --- | --- |
| [作者回复中的 Figure 7 解释](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-sec-0138) | 餐具大小子组的**标准化效应量点估计**是 **0.29**，95% CI 为 0.07–0.51。 | 第 3 → **第 1** |
| [食物、酒精和烟草的产品类型比较](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-sec-0095) | 食物研究的点估计是 **0.38**，95% CI 为 **0.29**–0.46。0.29 是**区间下界**。 | 第 1 → 第 2 |

第一处的 0.29 是**估出来的差值**。第二处的 0.29 是**不确定性区间的下端**，估出来的差值是 0.38，范围也包括份量和包装研究。核查稿件第 6 条引文时，第一处与稿件的餐具子组和数值对得上。用被引全文生成的报告会先显示含数字的原句，下面可以展开所在段落。 [原始 Figure 7](https://pmc.ncbi.nlm.nih.gov/articles/PMC4579823/#CD011045-fig-0007)

## 例二 · 风味评分可以支撑哪半句话？

2023 年的盛餐研究用第 34 条引用讨论包装重量对风味评价的影响。核查目标选为**实际测到的结果**，将 `Results` 小节优先列出。AVA 的首个候选来自被引论文 Study 1 的结果段，可在小节内查「Another serial mediation analysis」。作者报告包装重量与更高的风味强度评分相关，风味强度还与风味评价相关。实际吃下多少仍需要查看直接测量摄入量的研究。 [引用段所在小节](https://pmc.ncbi.nlm.nih.gov/articles/PMC10456203/#sec003) · [被引论文结果](https://pmc.ncbi.nlm.nih.gov/articles/PMC5636136/#sec010)

## 手头只有书目

同一份 2019 年稿件的第 10 条引用没有把被引全文纳入样例。AVA 显示**全文缺失、证据待核查**，保留引文和 DOI，仍可另查撤稿公告。 [引用所在段落](https://pmc.ncbi.nlm.nih.gov/articles/PMC6714429/#Par8) · [公告核查示例](WALKTHROUGH.md)

[复跑这三条引文](evidence/README.md) · [核对查询预期结果](evidence/expected-shortlist.json) · [数据与署名](DATA_LICENSES.md)
