# DingTalk AI Table · 钉钉 AI 表格

[中文说明](#中文说明) · [Synthetic orders](orders.json) · [Import CSV](orders.csv) · [AI usage](AI_USAGE.md) · [Example configuration](source.json)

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

The tests simulate DingTalk HTTP responses and run queries in DuckDB. The offline example supplies synthetic OpenAPI responses from orders.json to the same DingTalk loader. It verifies three two-row pages, typed registration, six rows and two aggregates. Neither contacts DingTalk or a model.

## Connect a test sheet

1. **Create an internal app and grant read-only access.**
   - An **unverified** DingTalk test organization is sufficient (verified on an internal test team showing `未认证服务商`, where the logged-in account is `钉钉开发者` and the app's sole `拥有者`).
   - Sign in to the [DingTalk developer console](https://open-dev.dingtalk.com/), go to **应用开发 → 企业内部应用 → 钉钉应用**, and create an internal app. No extra capabilities (小程序 / H5微应用 / 机器人) are needed under **添加应用能力**.
   - Go to **开发配置 → 权限管理**, open the **`文档`** tab (it is **not** under `AI` or `智能填表`), and enable **`Notable.Base.Read.All`** (**`AI\u202F表格应用读权限`**, approval: `无需审批`). The two default permissions `snsapi_base` and `qyapi_base` are already enabled automatically.
   - **Important search trap (why searching `"AI 表格"` / `"AI表格"` / `"多维表"` fails):**
     - The read permission's display name contains a **hidden Unicode narrow no-break space (`U+202F`)** between `AI` and `表格`, whereas the write permission (`Notable.Base.Write.All`) has no space.
     - Searching **`"AI 表格"`** (ASCII space `U+0020`) returns **0 matches** (`全部（0）`).
     - Searching **`"AI表格"`** (no space) returns **only `Notable.Base.Write.All` (write)** and hides the read permission!
     - Searching **`"多维表"`** returns **0 matches**.
     - *(Console UI quirk: when a search returns `[]`, the tab updates to `全部（0）` while leaving stale rows visible.)*
     - **What works:** click the **`文档`** tab directly, or search **`表格`**, or search the exact code **`Notable.Base.Read.All`**.
   - Go to **应用发布 → 版本管理与发布**, publish version `1.0.0` with **可见范围** set to **`仅我可见`** (once published, the app header shows `已上线` and the list badge shows `部分成员可见`).
2. **Import the synthetic sheet and gather the three IDs.**
   - In [AI Table](https://alidocs.dingtalk.com/table) under the same organization, create a blank table and use **导入 Excel → 导入新数据表** to import [orders.csv](orders.csv). Keep the six rows with the first line as headers; set `Billed` and `Paid` as **number** and `OrderId`, `Region`, `Period`, `Product` as **text**.
   - **`DINGTALK_BASE_ID`**: From [alidocs.dingtalk.com/i/desktop](https://alidocs.dingtalk.com/i/desktop), open the table and check the URL (`https://alidocs.dingtalk.com/i/nodes/<baseId>?iframeQuery=...`). The segment after `/i/nodes/` is `baseId` (also shown under **表格标题 → 基本信息 → 表格 ID**).
   - **`DINGTALK_UNION_ID`**: Obtain the operator's `unionId` via DingTalk API Explorer (e.g. `topapi/v2/user/get` or `GET /v1.0/contact/users/{userId}` with your `userId`, or from your app's SSO login `code`). Make sure that member can open and read the imported sheet in the table's **分享 / 协作者** settings.
   - **`DINGTALK_SHEET_ID`**: Click the imported `orders` sub-sheet (not the default blank sheet). You can read `sheetId=<SHEET_ID>` directly from the URL's `iframeQuery` parameter, or call `GET https://api.dingtalk.com/v1.0/notable/bases/{baseId}/sheets?operatorId={unionId}` with header `x-acs-dingtalk-access-token: <ACCESS_TOKEN>`.
3. **Exchange app credentials for a short-lived `accessToken`.**
   - From **凭证与基础信息**, copy `Client ID` (`AppKey`) and `Client Secret` (`AppSecret`), then request:
     ```sh
     curl -sS -X POST "https://api.dingtalk.com/v1.0/oauth2/accessToken" \
       -H "Content-Type: application/json" \
       -d '{"appKey":"<APP_KEY>","appSecret":"<APP_SECRET>"}'
     ```
   - The response returns `{"accessToken":"<ACCESS_TOKEN>","expireIn":7200}`. Keep credentials out of files, commits, command history and logs, and renew expired tokens before reloading.
4. **Export placeholders and run `--live` / `--analyze`.**
   ```sh
   export DINGTALK_BASE_ID="<BASE_ID>"
   export DINGTALK_SHEET_ID="<SHEET_ID>"
   export DINGTALK_UNION_ID="<OPERATOR_UNION_ID>"
   export DINGTALK_ACCESS_TOKEN="<ACCESS_TOKEN>"

   node examples/dingtalk-aitable/analyze.mjs --live
   ```
   - Expected `--live` output: `Loaded DingTalk sheet with page size 2.`, exact match assertions against `orders.json` (6 rows across 3 pages), two summary tables (`West` balance `900` / `East` balance `700`; `A` delta `-1700` / `B` delta `-200`), and `PASS --live`.
   - For natural language (`--analyze`), also set `OPENAI_MODEL`, `OPENAI_API_KEY`, and optionally `OPENAI_BASE_URL` for a compatible provider (only against the synthetic test sheet; columns and rows are sent to the model):
     ```sh
     export OPENAI_MODEL="<MODEL_NAME>"
     export OPENAI_API_KEY="<API_KEY>"
     # Optional: export OPENAI_BASE_URL="<COMPATIBLE_BASE_URL>"

     node examples/dingtalk-aitable/analyze.mjs --analyze
     ```
   - Expected `--analyze` output: everything from `--live`, plus `Natural-language result verified.` after each of the two prompts and `PASS --analyze`. Use `--fixture-analyze` to test the model against the local fixture instead (which also prints `answer.sql`).

For the CLI, copy [source.json](source.json) outside the repository, replace the example IDs and use `node lib/cli/index.js source @/path/to/source.json --engine duckdb` with the token environment variable set.
For the SDK, call `await ava.source({ type: 'dingtalk-aitable', options: { baseId, sheetId, operatorId, accessToken } })` and dispose the instance after use. The SDK requires all four values explicitly. The CLI fills omitted IDs from the same environment variables. Explicit options win.

## What the live API returned

The live check in DingTalk API Explorer used [GetAllFields](https://open-dev.dingtalk.com/apiExplorer#/?devType=org&api=notable_1.0%23GetAllFields) before and after [ListRecords](https://open-dev.dingtalk.com/apiExplorer#/?devType=org&api=notable_1.0%23ListRecords). The web form required a filter, so the check used `OrderId notEmpty`. Every sample row has an order ID. The connector itself sends no filter.

- With `maxResults=2`, three pages returned six distinct record IDs. The last page had `hasMore: false` and `nextToken: ""`.
- The six fields were stable, but their order differed from the CSV. Both amount fields were declared as `number` and returned as strings. For example, AVA-005 had `Billed: "100"` and `Paid: "0"`. The offline fixture reproduces this shape with invented IDs and cursors.
- All six rows matched the sample after converting the amounts. Totals were 4,000 billed and 2,400 paid. This was an Explorer check. The AVA tests used simulated HTTP responses.

## Verify the decision

| Question | Independent check |
| --- | --- |
| Which region has the most unpaid billing? | West has three orders with 1,900 billed and 900 outstanding (650 + 0 + 250). East bills more at 2,100, but only 700 is outstanding (0 + 600 + 100). |
| What drove the October to November change? | A falls from 2,150 to 450 and B from 800 to 600. Together they explain the decline from 2,950 to 1,050. A accounts for 1,700 of the 1,900 decline. |

Counting only orders with zero payment misses both partially paid West orders. Subtract payments at the order level before aggregating.

## Data contract and limits

- The app calls only Notable v1.0 [GetAllFields](https://open-dev.dingtalk.com/apiExplorer#/?devType=org&api=notable_1.0%23GetAllFields) (GET) and ListRecords (POST for reads). No writes, link resolution or automatic token refresh. The first column `_record_id` is reserved. Fields may arrive keyed by ID or name.
- Missing values become SQL NULL. Number, currency and percent fields map directly from decimal strings to `DECIMAL(38,6)` without floating-point rounding or rescaling; values with more than 32 integer digits or 6 non-zero fractional digits fail the load. Checkboxes map to BOOLEAN. Date fields map to TIMESTAMPTZ at millisecond precision: numeric timestamps are milliseconds since the Unix epoch, ISO strings preserve their instant (with UTC assumed when the offset is missing), and non-zero sub-millisecond fractions fail the load. Other fields map to VARCHAR, preserving single-select strings. People, multi-select arrays and other objects are serialized as JSON text.
- Defaults: `pageSize` 100 (1–100), `maxRecords` 10,000 (1–100,000), `timeoutMs` 60,000 (1–110,000). Up to 1,000 fields, one million cells including record IDs and 16 MiB each for response bodies and expanded rows.
- HTTP 401/403: check token, permission, operator and access to the sheet. HTTP 429, 500, 502, 503 and 504 can be retried twice by default (maxRetries 0–5). The client respects Retry-After within 30 seconds and the remaining load deadline. Longer waits fail immediately. Invalid pages, repeated IDs, cursor cycles, ambiguous fields and exceeded limits fail the load. The reader checks IDs, names, types and field order again after the final page. Pagination cannot ensure a point-in-time snapshot across concurrent edits. Reload after editing stops.

## 中文说明

这个例子用六笔模拟订单检查两个决策。先按地区计算未回款，再找出开票额下降最多的产品。每行代表一笔订单，金额单位为元，所有订单属于同一年。

1. 在仓库根目录执行上面的安装、构建与测试命令。专项测试模拟钉钉接口，实际执行 DuckDB 查询。`--offline` 使用 orders.json 模拟字段和三页订单响应，经过钉钉加载器和 DuckDB 执行两条查询，无需企业账号、网络或模型。
2. **创建企业内部应用并开通只读权限（已按实际后台逐项核对）**
   - **无需企业认证**：实测使用自建测试组织（后台显示 `未认证服务商`），本人角色为 `钉钉开发者` / 应用唯一 `拥有者`。
   - 登录[钉钉开发者后台](https://open-dev.dingtalk.com/)，进入 **应用开发 → 企业内部应用 → 钉钉应用** 创建内部应用（无需在 **添加应用能力** 中开通小程序 / H5微应用 / 机器人）。
   - 进入 **开发配置 → 权限管理**，直接点击 **`文档`** 分类标签（**不在 `AI` 或 `智能填表` 标签下**），找到并开通 **`Notable.Base.Read.All`**（显示名 `AI 表格应用读权限`，状态 `无需审批`）。其余两条 `snsapi_base`、`qyapi_base` 为默认开通。
   - **实测搜索踩坑（搜不到权限的真实原因）**：
     - 读权限名称里的 `AI` 和 `表格` 之间是一个**不可见的窄不换行空格 `U+202F`**，而写权限（`Notable.Base.Write.All`）没有空格。
     - 搜 **`AI 表格`**（普通空格 `U+0020`）：接口返回 **`[]`（`全部（0）`）**；
     - 搜 **`AI表格`**（无空格）：**只会搜出写权限 `Notable.Base.Write.All`**，漏掉读权限；
     - 搜 **`多维表`**：接口返回 **`[]`（`全部（0）`）**。
     - *（后台 UI 还会出现一个显示问题：空结果时标签变为 `全部（0）`，但表格仍保留上一次查询的旧行。）*
     - **正确找法**：直接点 **`文档`** 标签，或搜 **`表格`**，或直接搜 **`Notable.Base.Read.All`**。
   - 进入 **应用发布 → 版本管理与发布** 发布 `1.0.0`，将 **可见范围** 设为 **`仅我可见`**（发布后列表显示 `部分成员可见`，详情页顶部显示 `已上线`）。
3. **导入测试表并获取 `baseId`、`sheetId` 和 `UnionID`**
   - 在同一组织的[钉钉 AI 表格](https://alidocs.dingtalk.com/table)新建空白文档，通过「导入 Excel → 导入新数据表」导入 `orders.csv`。首行作为表头，`Billed` 和 `Paid` 设为**数字**，其余四列设为**文本**，共六行数据。
   - **`DINGTALK_BASE_ID`**：从 [alidocs.dingtalk.com/i/desktop](https://alidocs.dingtalk.com/i/desktop) 打开表格，取地址栏 `https://alidocs.dingtalk.com/i/nodes/<baseId>?iframeQuery=...` 中 `/i/nodes/` 后的字符串（也可在「表格标题 → 基本信息 → 表格 ID」查看）。
   - **`DINGTALK_UNION_ID`**：在钉钉 API Explorer 中通过 `topapi/v2/user/get` 或 `GET /v1.0/contact/users/{userId}`（或免登 `code`）查出操作人的 `unionId`，并在表格「分享 / 协作者」设置中确认该成员拥有**查看/阅读权限**。
   - **`DINGTALK_SHEET_ID`**：切到导入后的 `orders` 子表（不要选初始空白子表），可直接从 URL 参数 `iframeQuery` 里的 `sheetId=<SHEET_ID>` 读取；也可调用 `GET https://api.dingtalk.com/v1.0/notable/bases/{baseId}/sheets?operatorId={unionId}`（Header 带 `x-acs-dingtalk-access-token: <ACCESS_TOKEN>`）查看全部子表 `id`。
4. **换取短期 `accessToken` 并设置环境变量（占位符示例，勿提交真实凭证）**
   ```sh
   curl -sS -X POST "https://api.dingtalk.com/v1.0/oauth2/accessToken" \
     -H "Content-Type: application/json" \
     -d '{"appKey":"<APP_KEY>","appSecret":"<APP_SECRET>"}'
   ```
   响应中的 `accessToken` 有效期通常为 7200 秒。在本机设置环境变量后运行验收：
   ```sh
   export DINGTALK_BASE_ID="<BASE_ID>"
   export DINGTALK_SHEET_ID="<SHEET_ID>"
   export DINGTALK_UNION_ID="<OPERATOR_UNION_ID>"
   export DINGTALK_ACCESS_TOKEN="<ACCESS_TOKEN>"

   node examples/dingtalk-aitable/analyze.mjs --live
   ```
   - `--live` 成功时应依次输出：`Loaded DingTalk sheet with page size 2.`、两段问题与结果表（`West` 未回款 `900` / `East` `700`；`A` 差额 `-1700` / `B` `-200`），以及 `PASS --live`。
   - 需要跑自然语言分析时，仅对上述模拟测试表额外设置模型环境变量并运行 `--analyze`：
     ```sh
     export OPENAI_MODEL="<MODEL_NAME>"
     export OPENAI_API_KEY="<API_KEY>"
     # 可选：export OPENAI_BASE_URL="<COMPATIBLE_BASE_URL>"

     node examples/dingtalk-aitable/analyze.mjs --analyze
     ```
   - `--analyze` 成功时在每个问题后输出 `Natural-language result verified.`，最后输出 `PASS --analyze`（如需同时打印模型生成的 `answer.sql`，可跑 `--fixture-analyze` 对本地样例提问）。

**钉钉官网核验。** 在 API Explorer 中按每页两条连续读取三页。网页要求填写筛选条件，使用订单号非空，六笔记录均满足。读取前后字段一致，末页游标为空字符串。金额字段声明为数字，实际返回字符串，订单 AVA-005 的实付为字符串 `"0"`。按字段名转换后六行均与样例一致。该项验证由官方网页完成，加载器不附带上述筛选条件。

**问题一：哪个地区应当优先催收？** 西区开票 1,900 元，未收 900 元。东区开票 2,100 元，未收 700 元。只筛选“实付为零”的订单会漏掉西区两笔部分付款的订单，导致催收顺序颠倒。

**问题二：哪个产品造成了主要降幅？** 10 月开票 2,950 元，11 月 1,050 元。产品 A 减少 1,700 元，产品 B 减少 200 元，合计减少 1,900 元。

读取上限、超时和类型映射见上文 Data contract。空单元格保留为 NULL。数字、货币和百分比字段从十进制字符串直接映射为精确的 `DECIMAL(38,6)`（不经 `Number()` 舍入，超过 32 位整数或 6 位有效小数时直接报错）。日期使用毫秒精度的 TIMESTAMPTZ，无时区的字符串按 UTC 解释，出现非零亚毫秒小数时直接报错；人员、多选等复合值保留为 JSON 文本。限流与常见临时服务错误默认最多重试两次。权限不足、重试耗尽、字段变化、重复记录、游标异常或超限时停止加载。分页期间如有编辑，请等待编辑完成后重新载入。
