# DingTalk AI Table · 钉钉 AI 表格

[中文说明](#中文说明) · [Six synthetic orders](orders.csv) · [Example configuration](source.json)

Use AVA to decide which region to follow up on and which product explains a drop in billing.
The read-only `dingtalk-aitable` source loads one sheet into DuckDB as `data` in Node.js.
No new runtime dependencies are needed.

## Try it

From the repository root with Node.js 22.13 or later, install dependencies and build once.

```sh
npm install --legacy-peer-deps
npm run build
npm test -- dingtalk-aitable
node examples/dingtalk-aitable/analyze.mjs --offline
```

The tests simulate DingTalk HTTP responses and run queries in DuckDB. The offline example uses the CSV fixture through AVA's JSON source. Neither contacts DingTalk or a model.

## Connect a test sheet

1. Create an internal application in your [DingTalk developer console](https://open-dev.dingtalk.com/). Enable only **AI 表格应用读权限** (`Notable.Base.Read.All`) and publish it to yourself. The operator must also be able to read the sheet.
2. Import [orders.csv](orders.csv) into a new [AI Table](https://alidocs.dingtalk.com/table). Keep exactly six rows, with the first line as headers. Make Billed and Paid numeric. Keep OrderId, Region, Period and Product as text.
3. Supply the base ID, sheet ID and operator's **union ID** in `DINGTALK_BASE_ID`, `DINGTALK_SHEET_ID` and `DINGTALK_UNION_ID`. Use the operator in the application's organization. Set `DINGTALK_ACCESS_TOKEN` to a short-lived internal app access token obtained via DingTalk's official OAuth endpoint. Keep credentials out of files, command arguments and logs. Renew expired tokens before loading again.
4. Run `node examples/dingtalk-aitable/analyze.mjs --live`. This compares the six remote rows with the CSV, then checks two SQL queries. Page size 2 exercises three pages. A failure is reported if any source row or expected aggregate differs.
5. For natural language, configure `OPENAI_MODEL`, `OPENAI_API_KEY` and optionally `OPENAI_BASE_URL` for a compatible provider. Only use the synthetic test sheet. The model can receive column names and data. Run `--fixture-analyze` for the local fixture or `--analyze` for the DingTalk sheet. Both check the two model-generated results against fixed expected rows.

For the CLI, copy [source.json](source.json) outside the repository, replace the example IDs and use `node lib/cli/index.js source @/path/to/source.json --engine duckdb` with the token environment variable set.
For the SDK, call `await ava.source({ type: 'dingtalk-aitable', options: { baseId, sheetId, operatorId, accessToken } })` and dispose the instance after use. The SDK requires the token explicitly.

## Verify the decision

| Question | Independent check |
| --- | --- |
| Which region has the most unpaid billing? | West has three orders with 1,900 billed and 900 outstanding (650 + 0 + 250). East bills more at 2,100, but only 700 is outstanding (0 + 600 + 100). |
| What drove the October to November change? | A falls from 2,150 to 450 and B from 800 to 600. Together they explain the decline from 2,950 to 1,050. A accounts for 1,700 of the 1,900 decline. |

Counting only orders with zero payment misses both partially paid West orders. Subtract payments at the order level before aggregating.

## Data contract and limits

- The app calls only Notable v1.0 GetAllFields (GET) and ListRecords (POST for reads). No writes, link resolution or automatic token refresh. The first column `_record_id` is reserved. Fields may arrive keyed by ID or name.
- Missing values become SQL NULL. Number, currency and percent fields map to DOUBLE without rescaling, checkboxes to BOOLEAN. Other fields map to VARCHAR. Numeric date values are epoch milliseconds converted to UTC ISO text. Date strings and single-select strings are preserved. People, multi-select arrays and other objects are serialized as JSON text. Explicitly cast monetary values to DECIMAL for accounting.
- Defaults: `pageSize` 100 (1–100), `maxRecords` 10,000 (1–100,000), `timeoutMs` 60,000 (1–110,000). Up to 1,000 fields, one million cells including record IDs and 16 MiB each for response bodies and expanded rows.
- HTTP 401/403: check token, permission, operator and access to the sheet. HTTP 429: retry later. Invalid pages, repeated IDs, cursor cycles, ambiguous fields and exceeded limits fail the load. Pagination cannot ensure a point-in-time snapshot across concurrent edits. Reload after editing stops.

## 中文说明

这个例子用六笔模拟订单检查两个决策。先按地区计算未回款，再找出开票额下降最多的产品。每行代表一笔订单，金额单位为元，所有订单属于同一年。

1. 在仓库根目录执行上面的安装、构建与测试命令。专项测试模拟钉钉接口，实际执行 DuckDB 查询。`--offline` 只用本地样例核对 SQL。
2. 在[钉钉开发者后台](https://open-dev.dingtalk.com/)创建企业内部应用，开通 `Notable.Base.Read.All`，仅向本人发布。在同一组织的[钉钉 AI 表格](https://alidocs.dingtalk.com/table)导入 `orders.csv`。首行作为表头，Billed 和 Paid 为数字，其余四列设为文本，不保留多余列或空行。
3. 在本机设置上文的四个钉钉环境变量。operatorId 使用有该表查看权的成员 UnionID。令牌使用企业内部应用短期访问令牌。请勿提交应用密钥、访问令牌或真实业务数据。
4. 运行 `node examples/dingtalk-aitable/analyze.mjs --live` 读取真实接口。每页两条，先逐行对账再查汇总。需接入模型时另设模型环境变量。使用 `--fixture-analyze` 对本地样例提问，或用 `--analyze` 核对钉钉测试表的两条自然语言查询。

**问题一：哪个地区应当优先催收？** 西区开票 1,900 元，未收 900 元。东区开票 2,100 元，未收 700 元。只筛选“实付为零”的订单会漏掉西区两笔部分付款的订单，导致催收顺序颠倒。

**问题二：哪个产品造成了主要降幅？** 10 月开票 2,950 元，11 月 1,050 元。产品 A 减少 1,700 元，产品 B 减少 200 元，合计减少 1,900 元。

读取上限、超时和类型映射见上表及 Data contract。空单元格保留为 NULL。日期时间戳统一转 UTC 字符串，人员、多选等复合值保留为 JSON 文本。权限不足、限流、重复记录、游标异常或超限时停止加载。分页期间如有编辑，请等待编辑完成后重新载入。
