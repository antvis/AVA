# 分析方法图表：GPT-Vis 发布跟进

基线：`@antv/gpt-vis@1.6.1`。按原 30 个分析场景编号核对独立 `gpt-vis` 示例。M11 和 M13 共用帕累托方法页。标准报告仍按 `ava-view`、`detail-view` 投影，不从独立示例推导报告字段。

## 待发布后切换

| 方法 | 当前方案和上游状态 | 迁移与验收 |
| --- | --- | --- |
| [M02 持续趋势](../../skills/ava/references/methods/trend/sustained-trend.md) | [#534](https://github.com/antvis/GPT-Vis/pull/534) 已合并到 `ai`，1.6.1 仅按颜色区分三条线。示例中的 `style.series` 供新版使用。 | 升级后移除回退说明。核对配置键与 `prior_mean` 的组名完全一致，入场和静止时只有此前均值为虚线，趋势区间与达标点仍对应正确日期。 |
| [M28 分层关联](../../skills/ava/references/methods/association/stratified-association.md) | [#544](https://github.com/antvis/GPT-Vis/pull/544) 已合并到 `ai`，尚未发布。1.6.1 用 `facet` 共享双轴、`includeOverall` 展示总体；不接受 `trendLine`。 | 发布后将方法页的拟合子图替换进主示例，删除临时说明并更新测试。用 48 对观测核对总体向下、三个各 16 对的分层分别向上。不得把总体拟合复制到分层，或据抽样点报告完整样本的系数。 |

## 已接入，升级时回归

| 方法 | 1.6.1 能力 | 验收 |
| --- | --- | --- |
| M07、M28 | [#500](https://github.com/antvis/GPT-Vis/pull/500) 多面板、分面和共享尺度 | M07 两个条形面板共用 `value` 轴，子项之和等于父项，不跨层加总。M28 的总体不重复计数，分面共用数值坐标。 |
| M14 | [#493](https://github.com/antvis/GPT-Vis/pull/493) 连续直方图 | 原始样本 60 条，6 个零值单独计数，剩余频数合计 54。均值、中位数和 P90 的计算包含零。 |
| M01、M20、M21、M23、M24、M29 | [#495](https://github.com/antvis/GPT-Vis/pull/495) 附列、子弹图、分类散点和哑铃 | 各类目标独立；每类每个附列字段只有一个有效值；完整配对才连线，保留并列值。窄屏仍可查证分母。 |

## 切换检查

- [ ] 核对 npm 发布产物包含目标能力。同步 `package.json`、SDK HTML、Skill 报告和示例的确切版本与 SRI；更新两处评测脚本的 SHA-256 白名单，保留旧版归档支持。
- [ ] 对全部方法执行 `ava viz --spec -`，用正式 UMD 重拍并核对 30 个场景。复验 M09 的起止转化率为 %、变化量为 pp，报告中比例只放大一次。
- [ ] 运行图表契约、方法示例和报告测试，确认上述两项通过后再申请评审。
