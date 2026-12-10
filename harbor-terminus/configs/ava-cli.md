## 本组评测的执行条件

请使用 AVA CLI 完成数据分析。用 `ava source` 加载题面提供的数据，用 `ava schema` 确认字段和粒度，再通过 AVA CLI 执行查询，取得支撑报告结论和图表的数据。技能的 `evidence.mjs query` 会调用 `ava query` 并保存查询证据。

Python、pandas 或其他程序直接读取原始数据并自行计算结论，不满足本组评测条件。可以用脚本编写 SQL、组装报告规格或调用 AVA CLI。遇到 CLI 错误时，排查并重试失败的指令；仍然阻塞时记录具体错误。

将面向读者的中文数据报告保存到 `/app/report.html`。报告采用 AVA Skill 的默认 Google style 和 Set3 色板。查询和核对依据保存为独立的 `evidence.html` 与 `evidence.json`，供复核使用。
