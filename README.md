# FaultLine — Autonomous Multi-Agent SRE Orchestrator

Built for the **Zyrelyx Global AI Hackathon** (Dec 2026).

**FaultLine** is a zero-dependency, browser-native **4-Agent Autonomous SRE Orchestration Workbench** for production incident triage, parallel telemetry investigation, root-cause verification, chaos fault recovery, and policy-gated remediation.

## Architecture

```text
Incident Alert / Raw Logs
        │
        ▼
[01] TriageRouter ─────────▶ Classifies severity, SLO burn, and read-only DAG plan
        │
        ▼
[02] TelemetryInvestigator ─▶ Parallel fan-out with backoff retries & circuit breaker:
        │                     • query_metrics
        │                     • inspect_logs
        │                     • diff_recent_deploys
        │                     • check_dependency_health
        ▼
[03] RootCauseVerifier ────▶ Cross-checks evidence, rejects red herrings, validates strict JSON schema
        │                     (optional BYOK LLM mode with automatic schema self-repair & fallback)
        ▼
[04] RemediationPlanner ───▶ Runs dry_run_remediation -> HALTS at Human-in-the-Loop Policy Gate
        │
        ▼  (Explicit operator approval required; unapproved calls throw POLICY_GUARDRAIL_VIOLATION)
execute_remediation ───────▶ Mutates cluster state, verifies SLO recovery, exports Postmortem (.md) & Trace (.json)
```

## Key Engineering Features
- **Fault Tolerance & Chaos Testing:** Toggle simulated `504 Tool Timeout`, `429 Rate Limit`, and `Malformed Agent JSON` faults live and watch automatic exponential backoff retries, circuit breakers, and schema self-repair keep the pipeline green.
- **Hard Policy Guardrails:** Irreversible write actions (`execute_remediation`) reject execution unless `approvedByHuman === true` — verifiable via one-click **Test Unapproved Write Block** in the UI and automated unit tests.
- **Dual Execution Mode:** Works immediately with **zero API key** via the deterministic SRE tool/log engine (including arbitrary custom stack traces pasted by the user), AND supports optional **BYOK Live LLM** reasoning (Google Gemini, OpenRouter, OpenAI, local Ollama) with graceful fallback.
- **Structured Observability & Artifacts:** Live timestamped event trace, raw JSON evidence inspector, and one-click export for **Incident Postmortem (`.md`)** and **Full Execution Trace (`.json`)**.

## Run Locally & Test

```bash
# Run automated unit tests (Node 20+)
node --test tests/orchestrator.test.mjs

# Serve static app locally (no build step required)
npx serve .
```

## Project Structure
- `js/orchestrator.js` — 4-agent DAG runner, schema validator, trace emitter, postmortem generator
- `js/tools.js` — 6 grounded SRE tools, chaos fault injection, retry backoff, circuit breaker, policy gate
- `js/incidents-data.js` — 3 production incident datasets (with realistic red herrings) + custom raw log parser
- `js/llm-adapter.js` — optional BYOK OpenAI-compatible LLM adapter with JSON extraction & timeout guard
- `js/app.js`, `index.html`, `styles.css` — Swiss-precision workbench UI with Phosphor SVG icons
- `tests/orchestrator.test.mjs` — Node unit test suite (4/4 passing)
