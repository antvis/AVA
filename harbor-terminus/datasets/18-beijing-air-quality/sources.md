# 北京十二站空气质量数据来源

- Song Chen（2017），[Beijing Multi-Site Air Quality](https://archive.ics.uci.edu/dataset/501/beijing+multi+site+air+quality+data)，UCI Machine Learning Repository，[DOI 10.24432/C5RK5G](https://doi.org/10.24432/C5RK5G)，许可为 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)。
- 空气质量观测来自北京市环境监测中心的 12 个国控站点。数据发布者为各站匹配了中国气象局最近气象站的数据。观测期为 2013 年 3 月 1 日至 2017 年 2 月 28 日。
- 固定 2026-12-15 获取的 [UCI 501 原始压缩包](https://archive.ics.uci.edu/static/public/501/beijing+multi+site+air+quality+data.zip)。外层 ZIP 的 SHA-256 为 `b04da438b2f331ac0ffd45aebdfec0d20d2367feb5f6948c4b1f7ce1191e33c4`，内层 `PRSA2017_Data_20130301-20170228.zip` 的 SHA-256 为 `d1b9261c54132f04c374f762f1e5e512af19f95c95fd6bfa1e8ac7e927e3b0b8`。
- 只取内层 ZIP 中的 12 个站点 CSV，按文件名升序依次拼接，保留一行表头。用 UTF-8、逗号分隔、LF 和必要的引号写出 `beijing-air-quality.csv`。将缺测标记 `NA` 统一写为空字段，未插值或删除记录。保留站内顺序、原列名和全部 420,768 行、18 列的观测值及原始行号。[字段说明](environment/input/README.md)按 UCI 变量定义翻译整理。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 离线文件 SHA-256

```text
ecf00fb05d8e220614cb71b9f2c0ddca431f9331d2be3f3d7516609102143255  beijing-air-quality.csv
```
