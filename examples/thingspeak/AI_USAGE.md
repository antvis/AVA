# AI usage

OpenAI Codex read the issue and registration comments, checked the official API documentation and inspected the GitHub and Langfuse loaders, sources, CLI, examples and CI on the target branch. It drafted the TypeScript integration, tests and example, executed local checks and reviewed the changes.

The review checked the destination of requests, redirect behavior, secret handling, response limits, row identity, stable ordering, missing values and connection cleanup. The initial schema approach tried to add labels to AVA's structural column type. TypeScript rejected this, so the implementation keeps labels in a separate parameter-bound mapping. Running the fixture through DuckDB also exposed a binding error in the initial table creation query. Qualifying the sort keys with the struct name fixed it. Subsequent review added checks for oversized streams, singleton snapshots and peak flags.

The HTTP fixture controls only the response boundary. Tests execute the AVA loader and native DuckDB. An independent JavaScript calculation checks every returned SQL row for both synthetic and public records. A separate clean upstream checkout reproduced the two unrelated Windows suite failures. See the [verification record](./VERIFICATION.md) for counts and limitations.

During final review, Codex restricted CLI credential references to the ThingSpeak namespace, rejected partial HTTP responses and changed the example to capture data as the loader consumes it. Regression tests cover unrelated environment variables, HTTP 206 and submillisecond timestamps.

AVA called DeepSeek (`deepseek-flash`) for both questions on the synthetic fixture and again on a public channel 9 snapshot. The first interval query counted second boundaries. After the prompt was revised to specify millisecond arithmetic, the public run produced SQL that retained fractional seconds. Both public queries were replayed against the captured response. The interval query also passed six offline edge cases, including gaps one millisecond above and below the threshold.
