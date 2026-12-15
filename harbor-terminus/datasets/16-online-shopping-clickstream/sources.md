# 孕装网店点击记录来源

- [Clickstream Data for Online Shopping](https://archive.ics.uci.edu/dataset/553/clickstream+data+for+online+shopping)（2019），UCI Machine Learning Repository，[DOI 10.24432/C5QK7X](https://doi.org/10.24432/C5QK7X)，许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- UCI 的数据集引文未署个人作者。按随附数据字典要求引用 Mariusz Łapczyński、Sylwester Białowąs（2013），[Discovering Patterns of Users’ Behaviour in an E-Shop – Comparison of Consumer Buying Behaviours in Poland and Other European Countries](https://www.ue.katowice.pl/fileadmin/_migrated/content_uploads/13_M.Lapczynski_S.Bia%C5%82owas_Discovering_patterns_of_users%E2%80%99.pdf)，Studia Ekonomiczne 151，144–153 页。
- 固定 2026-12-15 获取的 [UCI 553 原始压缩包](https://archive.ics.uci.edu/static/public/553/clickstream+data+for+online+shopping.zip)。ZIP 的 SHA-256 为 `de43f67460aeb49fd879cb7db3d7d654a5f83e8d6ec466820573ef8a6255a7c6`，其中 `e-shop clothing 2008.csv` 的 SHA-256 为 `fcc167bbd0badd4c9685bd8543097e318f8228e48075335db7cd781cee88115d`。
- 将原表从分号分隔改为逗号分隔，使用 UTF-8 和 LF，命名为 `clickstream.csv`。保留原列名、行序、全部 165,474 行和 14 列取值。[字段说明](environment/input/README.md)按压缩包内的数据字典翻译整理。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 离线文件 SHA-256

```text
d7008052e647f7bb7f1aedc49734818b8471d5a8be3f12cfc1f0dba2cd3fa5e2  clickstream.csv
```
