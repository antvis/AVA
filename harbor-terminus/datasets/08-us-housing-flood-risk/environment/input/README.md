# 美国住房洪水风险的县级排查优先级数据说明

`housing-risk.xlsx` 有 `metadata`、`county_data` 与 `state_data` 三个工作表。县级主表和州级汇总的粒度不同。
`counties.topojson` 对应县界，县要素为 `objects.counties.geometries`。县界的 `id` 为带前导零的 FIPS。绘图联接要报告覆盖，避免用缺失值代表风险为零。
