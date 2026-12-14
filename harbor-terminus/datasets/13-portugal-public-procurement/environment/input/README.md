# 葡萄牙公共工程采购数据

`dados_2015_2022.json` 为 JSON 数组。每个对象是一份合同，以顶层 `id` 标识。`contracting` 和 `contracted` 分别为采购方和中标方。顶层 `signingDate`、`publicationDate`、`initialContractualPrice` 分别为签约日、发布日期和初始合同价。

| 字段 | 含义 |
| --- | --- |
| `anuncio_details.basePrice` | 公告中的招标基准价 |
| `extra_details.closeDate` | 合同关闭日 |
| `extra_details.totalEffectivePrice` | 记录中的最终结算金额 |
| `extra_details.contestants` | 已记录的投标方名单 |
| `extra_details.executionDeadline` | 约定工期，字符串，通常以天为单位 |
| `extra_details.contractTypes` | 合同类型，可同时包含多个类型 |

原始日期格式为 `日-月-年`。金额为欧元字符串，如 `184.036,98 €` 表示 184,036.98 欧元。嵌套详情可能缺失，空名单只表示文件没有记录投标方。
