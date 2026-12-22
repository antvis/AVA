-- Q4 (Concrete Record Hand-Audit): Inspect one 4-attempt enterprise long-context request on llama-70b-v2
-- Shows row-by-row why naive `requests JOIN retries` quadruples this request's prompt+completion tokens.

WITH target_req AS (
    SELECT request_id
    FROM requests
    WHERE req_month = '2026-08'
      AND deployment_id = 'dep_70b_v2'
      AND prompt_bucket = 'long_>4096'
      AND final_status = 'ok'
      AND total_attempts = 4
    ORDER BY request_id
    LIMIT 1
)
SELECT
    r.request_id,
    r.prompt_tokens,
    r.completion_tokens,
    (r.prompt_tokens + r.completion_tokens) AS single_req_effective_tokens,
    r.ttft_ms,
    r.final_status,
    a.attempt_no,
    a.attempt_status,
    a.failure_reason,
    a.attempt_gpu_ms,
    a.attempt_billed_tokens
FROM requests r
JOIN target_req t ON r.request_id = t.request_id
JOIN retries a ON r.request_id = a.request_id
ORDER BY a.attempt_no;
