# 科研撤稿数、发文量和处理时滞数据来源

- [论文](https://doi.org/10.1371/journal.pone.0068397)
- [数据发布页](https://www.crossref.org/documentation/retrieve-metadata/retraction-watch/)

按 Crossref 公共发布文档保留数据来源和使用口径。Retraction Watch 公共数据库固定到 [GitLab 提交 00847eca](https://gitlab.com/crossref/retraction-watch-data/-/commit/00847eca30f6683932da4cf07a2f90643209a64b)。归档 SHA-256 为 `151d2781f0bcbdcda69bcd92ed57a6735228308ae93da89b240d97d2d8bb1ca3`。
从源表按可复核的期刊名映射选取 PLOS ONE、Scientific Reports、BioMed Research International 和 The Scientific World Journal，保留事件标识、原文、通知和原因，舍弃作者与备注等字段。
Crossref REST API 发文量查询于 2026-12-08 固定。逐行附原始请求 URL 与 `message.total-results`。选取 2017–2022 年发表队列，文章类型过滤 `journal-article`。这是四刊的观察面板。

## 离线文件 SHA-256

```text
5c52d76166a40d38ea79708e5eb921b63dbef1d5f0f44c833bee1dfbaaaf7604  README.md
b0ce4e80971187df77d54d1d766fec030fdece1b949d3c9b3400d0f4703c5a9a  publication-counts.jsonl
99f4d41a6755f1c5f1a3c234069a4afa068666cd8c7e6ace6e07e795f3ca4fe9  retractions.csv
```
