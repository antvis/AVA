# 科研撤稿数、发文量和处理时滞数据说明

`retractions.csv` 为撤稿数据库记录粒度，同一 DOI 可能有多条记录，原因用分号分隔。原文日期与通知日期不同。原文 DOI、日期或记录类型不明确时，请报告不可计算的覆盖。 `journal_issn` 按期刊名映射，未做逐 DOI 的 Crossref 核验。
`publication-counts.jsonl` 以期刊 ISSN 和发表年为键，对应 Crossref `journal-article` 计数。原文类型和期刊匹配口径可能略有差异，计算时给出相应的敏感性和近似边界。
