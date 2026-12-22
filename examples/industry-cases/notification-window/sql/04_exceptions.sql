{{orders}}
SELECT profile, order_id, ack_rows, date_diff('second', paid_at, first_ack) AS delay_s,
       date_diff('second', t, hit_seen) AS hit_visible_s,
       CASE WHEN first_ack IS NULL THEN 'unconfirmed'
            WHEN first_ack <= due THEN 'on_time' ELSE 'late' END AS result
FROM orders
WHERE ack_rows <> 1 OR first_ack >= due OR hit_seen > first_ack
ORDER BY profile, order_id
