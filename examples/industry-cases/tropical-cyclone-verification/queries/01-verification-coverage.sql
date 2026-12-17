WITH latest AS (
  SELECT forecast_id, effective_status,
         ROW_NUMBER() OVER (PARTITION BY forecast_id ORDER BY event_order DESC) AS rn
  FROM corrections
), joined AS (
  SELECT f.forecast_id, f.valid_utc, v.verification_status_raw AS raw_status,
         COALESCE(c.effective_status, v.verification_status_raw) AS effective_status
  FROM forecasts f
  LEFT JOIN verifications v ON f.forecast_id = v.forecast_id
  LEFT JOIN latest c ON f.forecast_id = c.forecast_id AND c.rn = 1
)
SELECT COUNT(*) AS forecasts,
       SUM(CASE WHEN valid_utc <= '2026-10-31T14:05:02Z' THEN 1 ELSE 0 END) AS due_by_time,
       SUM(CASE WHEN valid_utc > '2026-10-31T14:05:02Z' THEN 1 ELSE 0 END) AS not_yet_due,
       COUNT(raw_status) AS registered_verifications,
       SUM(CASE WHEN raw_status = 'VERIFIED' THEN 1 ELSE 0 END) AS raw_verified,
       SUM(CASE WHEN raw_status = 'PARTIAL_VERIFIED' THEN 1 ELSE 0 END) AS raw_partial,
       SUM(CASE WHEN raw_status = 'NOT_VERIFIED' THEN 1 ELSE 0 END) AS raw_not_verified,
       SUM(CASE WHEN effective_status = 'VERIFIED' THEN 1 ELSE 0 END) AS effective_verified,
       SUM(CASE WHEN effective_status = 'PARTIAL_VERIFIED' THEN 1 ELSE 0 END) AS effective_partial,
       SUM(CASE WHEN effective_status = 'NOT_VERIFIED' THEN 1 ELSE 0 END) AS effective_not_verified
FROM joined;
