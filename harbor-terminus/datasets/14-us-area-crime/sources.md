# 地区犯罪事件数据来源

- [小虎对照评测](https://yuque.antfin.com/banxuan.zyx/vufy91/hshe4mxaivol988k)列出的原文件为 `Ccrimeeventdata.txt`。本案例从[对照报告](https://yuque.antfin.com/ix/xiaohu/rts5n3k4b3b078m7)内嵌的完整 `RAW` 行数组和 `CATS` 字段数组导出 `crime-events.csv`，保留 76 个地区和全部 10 类计数。核对了 ID、列数和事件总计，原 TXT 的字节内容尚未核验。
- 评审采用[通用评分规则](../../configs/report-judge.md)和[核查参考](judge-input.toml)。

## 离线文件 SHA-256

```text
e597a56741ff492304ca0e56089d4a04bb8bd7563bf81c1b3292867c8567e8c7  crime-events.csv
```
