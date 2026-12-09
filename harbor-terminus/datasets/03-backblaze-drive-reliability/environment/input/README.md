# 数据中心硬盘更换优先级数据说明

`drives/month=YYYY-MM/observations.parquet` 为硬盘日级记录。字段 `day`、`serial_number`、`model`、`capacity_bytes`、`failure` 来自 Backblaze。分析时检查序列号和型号构成。
保留 SMART 原始值 5（重映射扇区）、9（通电小时）、187（已报告不可纠正错误）、194（温度）、197（待定扇区）、198（离线不可纠正扇区）。不同硬盘型号的编码和覆盖存在差异，原始值不保证跨型号直接可比。
可用 Python DuckDB 扫描 `/app/input/drives/**/*.parquet`，也可用 AVA 加载两份 Parquet。
