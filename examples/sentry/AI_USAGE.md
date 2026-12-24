# AI usage and review

Codex compared the Langfuse and GitLab loaders and the review threads on AVA #1185, #1180 and #1203. It drafted the Sentry integration, CLI wiring, tests and examples. The project choice and two analysis questions came from the registration discussion on #1015.

- The original research suggested the deprecated project issues endpoint. Checking the Sentry documentation led to the organization endpoint with an explicit single-project filter.
- Summing affected users across issues double-counts people. Both questions now compare individual issues. The fixture includes missing counts, zero users and a resolved outlier.
- A first HTTP error assertion rejected the colon in the legitimate event:read hint. The test now checks the status and separately verifies that the response content stays private.
- A local model emitted an array for the optional limitations field. The example asks for a single string. A later result matched the top three despite omitting a null filter. The question now explicitly names the nullable field.
- Reviewing the feedback on #1198 highlighted a gap in the initial example. It now compares the loaded profile with independent calculations over the source rows. The checks also reject empty and truncated rankings.
- New regression tests reproduced partial loads when the pagination header disappeared on a short or empty page. The loader now requires an explicit end marker. A second Cloud run checked the change using read-only requests.

The independent checks use original input records rather than a second query over the same table. In a separate live run the developer supplied credentials locally. Codex used a standalone test harness to send synthetic messages and compare the native loader with an independent API response, then checked both model-generated rankings. See [verification results](./VERIFICATION.md).
