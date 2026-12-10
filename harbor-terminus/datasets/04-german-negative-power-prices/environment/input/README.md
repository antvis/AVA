# 德国电力市场负价预警数据说明

SQLite `energy.sqlite` 的 `hours` 一行对应 DE-LU 的一个 UTC 小时。字段 `utc`、`local` 分别给出 UTC 和含时区偏移的当地时间，`price_eur_mwh` 为 EUR/MWh，`load_forecast_mw` 是日前预测，`load_mw`、`wind_mw`、`solar_mw` 为实测。空值为上游空值。切换本地时间时用 UTC 判定小时是否连续。
