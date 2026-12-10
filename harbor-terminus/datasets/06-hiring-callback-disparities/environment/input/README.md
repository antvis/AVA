# 招聘回邀差异与复测优先级数据说明

`callbacks.sqlite` 有 `jobs` 和 `applications`。以 `job_id` 连接，雇主编号为 `firm_id`，岗位分类为 `soc3`，实验投递轮次为 `wave`。
申请表中的 `race` 和 `gender` 是简历实验中被操纵的感知身份信号。 `callback` 汇总联系结果，另有两个时间窗口字段。 `pair` 是实验内配对标记，使用时带上岗位号。
