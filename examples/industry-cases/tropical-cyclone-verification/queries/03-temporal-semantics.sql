SELECT COUNT(*) AS forecasts,
       SUM(CASE WHEN issued_utc IS NULL THEN 1 ELSE 0 END) AS unknown_issued_time,
       SUM(CASE WHEN requested_window_hours IS NOT NULL AND recorded_actual_lead_hours IS NOT NULL THEN 1 ELSE 0 END) AS comparable_recorded_windows,
       SUM(CASE WHEN requested_window_hours IS NOT NULL AND recorded_actual_lead_hours IS NOT NULL AND ABS(requested_window_hours-recorded_actual_lead_hours)>0.000001 THEN 1 ELSE 0 END) AS unequal_recorded_windows,
       SUM(CASE WHEN requested_window_hours IS NOT NULL AND computed_elapsed_hours IS NOT NULL THEN 1 ELSE 0 END) AS comparable_elapsed_windows,
       SUM(CASE WHEN requested_window_hours IS NOT NULL AND computed_elapsed_hours IS NOT NULL AND ABS(requested_window_hours-computed_elapsed_hours)>0.000001 THEN 1 ELSE 0 END) AS unequal_elapsed_windows,
       SUM(CASE WHEN valid_utc > '2026-10-31T14:05:02Z' THEN 1 ELSE 0 END) AS october_forecasts_valid_after_cutoff
FROM forecasts;
