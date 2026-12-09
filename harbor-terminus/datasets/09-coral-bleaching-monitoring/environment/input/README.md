# 珊瑚白化监测补点数据说明

`surveys.tsv` 一行对应源表中的观测记录，`Site_ID` 为站点，`Sample_ID` 为采样事件，重复记录检查须考虑日期、深度和来源。 `Percent_Bleaching` 是百分数，空白是源数据未提供，0 是观测到零。经纬度为十进制度。
`heat-stress.nc` 变量 `CRW_DHW` 的维度顺序为 time、latitude、longitude。缺测掩码和时间单位保留在 NetCDF 内。该子集按经纬每第八格和时间每十四天抽稀，标为 5 公里的 NOAA 原产品网格不等于当前文件网格间距。联接时可用最近候选网格和观测日期之前的热压力窗口，并核查匹配距离。
