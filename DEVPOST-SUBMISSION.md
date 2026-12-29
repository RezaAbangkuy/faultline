# Devpost Submission Kit — Zyrelyx Global AI Hackathon ($15,000 Cash Pool)

- **Hackathon:** Zyrelyx Global AI Hackathon (`https://zyrelyx-global-ai-hackathon.devpost.com/`)
- **Deadline:** December 31, 2026
- **Live URL (after GitHub Pages):** `https://rezaabangkuy.github.io/faultline/`
- **GitHub Repo:** `https://github.com/RezaAbangkuy/faultline`

---

## Project Name
`FaultLine — Fault-Tolerant Multi-Agent SRE Orchestrator`

## Elevator Pitch
`Browser-native 4-agent incident triage & remediation orchestrator with parallel tool execution, live chaos retry/schema recovery, and hard human-approval gates.`

## Built With
`javascript`, `html5`, `css3`, `node.js`, `multi-agent-systems`, `sre`, `github-pages`, `google-gemini`

## About the Project (Copy-Paste Markdown)

### Inspiration
Most "AI agent demos" break the moment a single tool times out, returns HTTP 429, or emits malformed JSON—and worse, many blindly execute destructive writes without guardrails. Production Site Reliability Engineering (SRE) demands the exact opposite: parallel evidence gathering, explicit rejection of false red herrings, resilient fault recovery, and strict human-in-the-loop approval before touching live infrastructure.

### What it does
**FaultLine** is a working, zero-dependency **4-Agent Autonomous SRE Orchestration Workbench** running directly in the browser:
1. **`TriageRouter`** classifies alert severity (SEV-1 / SEV-2), calculates SLO burn rate, and schedules a read-only diagnostic DAG.
2. **`TelemetryInvestigator`** fans out 4 grounded tools in parallel (`query_metrics`, `inspect_logs`, `diff_recent_deploys`, `check_dependency_health`) protected by automatic exponential backoff retries and per-tool circuit breakers.
3. **`RootCauseVerifier`** cross-checks metrics, logs, and git commit diffs, explicitly excludes red herrings, and validates strict JSON output schemas (supporting both deterministic execution—including arbitrary custom pasted stack traces—and optional BYOK live LLM reasoning via Google Gemini, OpenRouter, OpenAI, or Ollama).
4. **`RemediationPlanner`** executes `dry_run_remediation` and halts at a mandatory **Human-in-the-Loop Policy Gate**. Attempting to bypass approval throws `POLICY_GUARDRAIL_VIOLATION`; approving executes the rollback/flag flip, recovers live SLO metrics, and generates exportable **Postmortem (`.md`)** and **Execution Trace (`.json`)** artifacts.

### Live Chaos Testing
Judges can toggle **Inject 504 Tool Timeout**, **Inject 429 Rate Limit**, and **Inject Malformed Agent JSON** directly in the control deck and watch the orchestrator retry, self-repair malformed schema payloads, and still produce a verified root cause in real time.

### How we built it
Engineered as clean, zero-dependency ES modules (`js/orchestrator.js`, `js/tools.js`, `js/incidents-data.js`, `js/llm-adapter.js`, `js/app.js`) so the exact same orchestration engine runs identically in both the browser UI and Node.js automated tests (`node --test tests/orchestrator.test.mjs` — 4/4 passing).

### Challenges we ran into
- Keeping agent orchestration fast, observable, and deterministic under simulated network/schema faults while allowing seamless BYOK live LLM reasoning without leaking keys into exported traces.
- Designing a hard policy gate (`executeRemediation`) that cannot be silently bypassed by an autonomous agent loop.

### Accomplishments that we're proud of
- Zero-backend static deployment with instant zero-key judge testing + optional live LLM mode.
- Real fault injection toggles that prove retry backoff, schema self-repair, and policy blocking interactively in one click.
- Full Markdown postmortem and raw JSON trace export from every run.

### What's next for FaultLine
Connecting the tool runtime via MCP / webhooks to live Prometheus, Datadog, GitHub Actions, and Kubernetes clusters for real-world staging/production incident response.

---

## 60-Second Demo Video Script (Simple & Punchy)
1. **0:00–0:15:** Open `https://rezaabangkuy.github.io/faultline/`. Show the 4 incident scenarios and the **Chaos Injection** toggles (`504 Tool Timeout` & `Malformed Agent JSON` checked). Say: *"Hi, I built FaultLine—a fault-tolerant 4-agent SRE orchestrator with chaos recovery and hard policy guardrails."*
2. **0:15–0:35:** Click **Run 4-Agent Pipeline**. Point out the live trace showing automatic `[retry]` on the 504 timeout, `[schema_repair]` on malformed JSON, the culprit commit diff (`9a4f2c1`), and the excluded Redis red herring.
3. **0:35–0:55:** Click **Test Unapproved Write Block** to prove the policy guardrail blocks unapproved writes, then click **Approve & Execute Fix** and show the telemetry cards flip green (`SLO RECOVERED`) + click **Postmortem (.md)** tab.
4. **0:55–1:05:** Mention it also supports custom pasted logs and BYOK live LLMs, passes Node unit tests, and runs statically on GitHub Pages.
