# 弗林特饮用水恢复与复采优先级数据说明

`households.csv` 以公开 `sample_id` 为键，保存 Ward 与资料记录的 `service_line_material`。管材 Unknown 由原表给出。
`samples.csv` 以 `sample_id, round, draw` 为键。B1 是静置至少 6 小时后的首放，B2 是冲洗约 45 秒后，B3 是再冲洗约两分钟后。`lead_ug_l` 为 µg/L，低于检出限的结果保留 `below_detection` 状态并将数值留空。原表中少数定量值即使低于 1 仍照录。
为了便于跨轮匹配，CSV 使用发布页中的五轮汇编表。它包含五轮都有记录的样本号。
