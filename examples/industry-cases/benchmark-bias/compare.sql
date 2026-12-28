-- Each row hides exactly one industry outside the three holdings.
WITH monthly AS (
  SELECT month, industry, return_bp,
         sum(return_bp) OVER (PARTITION BY month) AS total_bp
  FROM data
), scenarios AS (
  SELECT a.month, a.industry AS h1, b.industry AS h2, c.industry AS h3,
         m.industry AS missing, m.return_bp AS hidden_bp,
         a.return_bp + b.return_bp + c.return_bp AS held_bp,
         m.total_bp - m.return_bp AS known_bp
  FROM monthly a
  JOIN monthly b ON b.month = a.month AND a.industry < b.industry
  JOIN monthly c ON c.month = a.month AND b.industry < c.industry
  JOIN monthly m ON m.month = a.month
                AND m.industry NOT IN (a.industry, b.industry, c.industry)
)
-- Compare held_bp / 3 with (known_bp + hidden_bp) / 10, known_bp / 9
-- and known_bp / 10. No rounding or floating-point equality tests.
SELECT *,
       sign(10 * held_bp - 3 * (known_bp + hidden_bp)) AS full_sign,
       sign(3 * held_bp - known_bp) AS skip_sign,
       sign(10 * held_bp - 3 * known_bp) AS zero_sign
FROM scenarios
