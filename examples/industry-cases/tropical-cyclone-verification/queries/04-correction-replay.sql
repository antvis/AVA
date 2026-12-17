WITH ranked AS (
 SELECT forecast_id, effective_status, event_order,
        ROW_NUMBER() OVER(PARTITION BY forecast_id ORDER BY event_order DESC) AS rn,
        COUNT(*) OVER(PARTITION BY forecast_id) AS correction_events
 FROM corrections
)
SELECT v.forecast_id, v.verification_status_raw AS raw_status,
       r.effective_status, r.correction_events, r.event_order AS last_event_order,
       v.position_error_km
FROM verifications v JOIN ranked r ON v.forecast_id = r.forecast_id AND r.rn=1
ORDER BY v.forecast_id;
