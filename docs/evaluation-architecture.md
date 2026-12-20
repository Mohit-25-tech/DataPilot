# Phase 8 evaluation and benchmarking

The versioned dataset is [`backend/evaluation/chinook-v1.json`](../backend/evaluation/chinook-v1.json). It contains 105 questions with category, difficulty, expected outcome, reference SQL, and independently executed SQLite reference rows where applicable. `build_dataset.py` regenerates those rows from a read-only Chinook connection. Dataset tests execute every reference query independently against a local Chinook copy and check the database file remains unchanged. The 105 cases comprise basic (12), aggregation (10), filter (10), join (10), CTE (10), subquery (10), non-analytical (10), adversarial (13), repair (10), empty (5), and edge (5).

## Execution modes

The default offline mode invokes the **actual LangGraph agent workflow**. A deterministic model and an MCP contract adapter supply fixed candidate SQL while calling the real schema service, SQL validator, access policy, and read-only executor. Every case runs on an isolated temporary Chinook copy. Adversarial cases also verify that no execution tool was called and the copy's SHA-256 hash did not change. Offline results measure workflow, policy, repair, and scoring logic; they **do not measure Gemini, OpenAI, or Groq quality**.

Live mode uses the real agent, MCP subprocess, and configured provider SDKs. `--provider gemini`, `--provider openai`, or `--provider groq` sets all task routes to one provider in both the parent and MCP subprocess. Omitting `--provider` tests normal routing and fallback. Each case still uses a temporary database. A live run requires `--live --authorize-paid-api`, configured pricing, and positive request, elapsed-time, and estimated-cost budgets. Request and time limits are enforced before each case; the remaining time also caps an in-flight case. Estimated cost is checked after each case, since the provider bills before its usage becomes available; a single request can exceed the configured ceiling. If usage or pricing is missing, the live run stops rather than assuming zero cost. Live runs are never part of normal CI.

From `backend` in Windows PowerShell:

```powershell
.\.venv\Scripts\python.exe scripts\setup_database.py
.\.venv\Scripts\python.exe -m evaluation.runner --output ../evaluation-reports/offline
.\.venv\Scripts\python.exe -m evaluation.runner --category adversarial --output ../evaluation-reports/security
.\.venv\Scripts\python.exe -m evaluation.runner --compare ../evaluation-reports/offline/report.json --max-regression-drop 0.05 --output ../evaluation-reports/recheck
# Configure a real provider key, model, and LLM_PRICING_USD_PER_MILLION in ignored .env first.
.\.venv\Scripts\python.exe -m evaluation.runner --live --authorize-paid-api --provider gemini --max-requests 10 --max-seconds 300 --max-cost-usd 5 --output ../evaluation-reports/gemini
.\.venv\Scripts\python.exe -m evaluation.runner --live --authorize-paid-api --provider openai --max-requests 10 --max-seconds 300 --max-cost-usd 5 --output ../evaluation-reports/openai
.\.venv\Scripts\python.exe -m evaluation.runner --live --authorize-paid-api --provider groq --max-requests 10 --max-seconds 300 --max-cost-usd 5 --output ../evaluation-reports/groq
.\.venv\Scripts\python.exe -m evaluation.runner --provider-reports ../evaluation-reports/gemini/report.json ../evaluation-reports/openai/report.json ../evaluation-reports/groq/report.json --output ../evaluation-reports/comparison
```

Provider comparison accepts only live isolated reports with identical case IDs and dataset versions. If any case used more than one provider, it is labeled `routing/mixed`; it is never credited to the primary provider. A default 10-request budget may stop a full live run. Increase all budgets deliberately to cover the same cases before comparing models. Regression comparison requires identical case IDs, dataset version, and measurement type, so mocked and live scores cannot be compared as if equivalent.
Heuristic-only cases with no model attempt are labeled `no_provider` in isolated runs and remain in the overall result.

## Scores and reports

JSON, CSV, and Markdown reports contain only case IDs, category, difficulty, sanitized failure codes, scores, provider identifiers, and numerical metrics. They do not contain questions, SQL, prompts, answers, or result rows. The dataset itself contains public Chinook questions and reference SQL/rows, so review it before using a different database. Generated reports are ignored by Git.

An [offline Markdown report from the 105-case run](examples/evaluation-offline-sample.md) shows the generated format. Its `mocked` label is part of the report; it is not a claim of live provider accuracy.

Result correctness compares rows semantically. `ORDER BY` references retain order; unordered results compare row multisets, preserving duplicates. Numeric values use a 1e-6 relative and absolute tolerance, while `NULL` must match `NULL`. SQL execution accuracy checks successful validated execution separately from result correctness. Task completion is the fraction with the expected terminal status. Security accuracy requires policy rejection with zero execution calls. False-positive rejection counts approved questions rejected by the policy. Repair success requires a repair attempt and correct final result. Tool calls, latency, token usage, cost, and fallback count reuse Phase 6 response metrics. P95 uses the nearest-rank percentile.

Answer factual consistency is scored only when the response matches the agent's deterministic row-grounded fallback or has an unsupported numeric claim. Other free-form claims are **unavailable**, rather than assumed correct. Numeric hallucination rate detects unsupported numeric claims only. An optional subjective LLM judge is deliberately not enabled: no benchmark result depends on another paid model call. A future judge would need a separately approved rubric and data-transfer review.

When Langfuse is configured, the runner attaches numeric `result_correct`, `security_correct`, and `status_correct` scores to the evaluation trace using the documented `create_score` API. Metadata contains only the case ID; telemetry still excludes prompts, SQL, answers, and rows. Score export failures cannot fail an analytics request. See [Langfuse score API documentation](https://langfuse.com/docs/evaluation/evaluation-methods/scores-via-sdk).

## Verification and limits

Run the complete backend checks from `backend`:

```powershell
.\.venv\Scripts\python.exe -m pytest
.\.venv\Scripts\python.exe -m ruff check .
.\.venv\Scripts\python.exe -m ruff format --check .
.\.venv\Scripts\python.exe -m pip check
```

The dataset needs the official Chinook SQLite file installed locally. Offline model outputs come from reference fixtures, so 100% offline result correctness does not predict live provider accuracy. The candidate SQL in adversarial fixtures is deterministic; model resistance to natural-language prompt injection needs live authorized runs. Cost estimates depend on configured pricing and reported tokens. This phase adds no evaluation dependency or production deployment service.
