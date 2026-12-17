SELECT analysis_layer, COUNT(*) AS registered_rows,
       COUNT(position_error_km) AS numeric_position_errors,
       SUM(CASE WHEN position_error_km IS NOT NULL AND analysis_valid_utc = forecast_valid_utc
                 AND forecast_lat IS NOT NULL AND forecast_lon IS NOT NULL
                 AND analysis_lat IS NOT NULL AND analysis_lon IS NOT NULL THEN 1 ELSE 0 END) AS independently_recomputable_rows
FROM verifications
GROUP BY analysis_layer
ORDER BY analysis_layer;
