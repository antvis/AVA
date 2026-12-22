-- These two dates can swap places without changing any of the summary groups.
SELECT strftime(invoice_day, '%Y-%m-%d') AS sample_date, sum(invoices) AS n,
       sum(CASE WHEN minute_of_hour = 55 THEN invoices ELSE 0 END) AS at_1155,
       sum(CASE WHEN minute_of_hour >= 56 THEN invoices ELSE 0 END) AS recent
FROM data
WHERE invoice_day IN (DATE '2011-09-11', DATE '2011-10-07')
GROUP BY invoice_day ORDER BY invoice_day
