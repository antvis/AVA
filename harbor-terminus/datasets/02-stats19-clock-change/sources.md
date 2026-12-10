# 英国夏令时切换与道路伤亡数据来源

- [论文](https://bmjopen.bmj.com/content/12/4/e054678)
- [数据发布页](https://www.gov.uk/government/statistical-data-sets/road-safety-open-data)

DfT STATS19，英国开放政府许可。论文用 2005–2018，当前任务使用发布方可获取的 2021 年完整事故与人员伤亡 CSV，作为不同时段的延伸分析。道路使用者分组按官方数据指南。
保留每年春、秋切换日的前后 28 日及当天，伤亡者按事故编号筛选，坐标保留两位小数。输入不带原始住址。

原始文件来源与校验值
- [2021 collision](https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-collision-2021.csv) SHA-256 `e729a3276859120261c616cbc0ac4ac7be034a608895928c41c765b3e3749ba9`
- [2021 casualty](https://data.dft.gov.uk/road-accidents-safety-data/dft-road-casualty-statistics-casualty-2021.csv) SHA-256 `272c04fae888c1b09447e55db211c9af43a003a42cd27b184405bcdde13e4df0`

## 离线文件 SHA-256

```text
3dfbe5352aee61ae89d77ba8eda16b92a5c219f7cd39ae99725420de0db75c60  README.md
427d8add7ff23b94036587ebd3b2bf51995d8e88b06d00ac3d5e4a4ec6a2ddcd  road-safety.sqlite
```
