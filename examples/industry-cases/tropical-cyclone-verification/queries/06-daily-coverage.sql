SELECT logical_date, forecast_objects, due_by_time, verification_rows_as_archived,
       effective_verified, effective_partial, effective_not_verified,
       effective_not_yet_due
FROM snapshot_daily
ORDER BY logical_date;
