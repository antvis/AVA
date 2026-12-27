-- When both shortcuts agree and both are wrong, inspect the most extreme
-- omitted return. The break-even return is threshold_x3_bp / 3 exactly.
SELECT month, h1, h2, h3, missing, held_bp, known_bp, hidden_bp,
       10 * held_bp - 3 * known_bp AS threshold_x3_bp
FROM comparison
WHERE full_sign * skip_sign = -1 AND full_sign * zero_sign = -1
ORDER BY abs(hidden_bp) DESC, month, h1, h2, h3, missing
LIMIT 1
