-- Compare on the very same surviving flights. Relative to s0, the wait
-- cost with switching equals original-flight change minus switching value.
SELECT count(*) AS starts,count(matched7) AS matched,
 countif(matched7 IS NULL AND s1 IS NOT NULL) AS other_only,
 countif(s1 IS NULL) AS date_missing,
 countif(matched7>s0 AND s1<s0) AS reversals,
 countif(matched7<s1) AS invalid_minima,
 sum(matched7-s0) AS original_extra,
 sum(matched7-s1) AS switch_value,
 sum(s1-s0) FILTER (WHERE matched7 IS NOT NULL) AS flexible_extra
FROM decisions
