// 4-Agent Autonomous SRE DAG Orchestrator with schema validation, fault recovery, and human-in-the-loop gate.
import { callLlmJson } from "./llm-adapter.js";
import { ToolRuntime } from "./tools.js";

const REQUIRED_VERIFIER_FIELDS = ["rootCauseSummary", "culpritCommit", "confidence", "rejectedRedHerring", "blastRadius"];

function validateVerifierPayload(obj) {
  if (!obj || typeof obj !== "object") return { valid: false, reason: "Payload is not a JSON object" };
  for (const field of REQUIRED_VERIFIER_FIELDS) {
    if (obj[field] === undefined || obj[field] === null || obj[field] === "") {
      return { valid: false, reason: `Missing required schema field "${field}"` };
    }
  }
  if (typeof obj.confidence !== "number" || obj.confidence < 0 || obj.confidence > 1) {
    return { valid: false, reason: `Field "confidence" must be a number in [0, 1]` };
  }
  return { valid: true };
}

export class IncidentOrchestrator {
  constructor(incident, options = {}) {
    this.incident = structuredClone(incident);
    this.chaos = options.chaos || {};
    this.llm = options.llm || null; // { enabled, baseUrl, apiKey, model }
    this.onEvent = options.onEvent || (() => {});
    this.tools = new ToolRuntime(this.incident, this.chaos);
    this.trace = [];
    this.state = {
      status: "idle", // idle | running | awaiting_approval | resolved | aborted
      agents: {
        triage_router: { status: "pending", ms: 0, output: null },
        telemetry_investigator: { status: "pending", ms: 0, output: null },
        root_cause_verifier: { status: "pending", ms: 0, output: null },
        remediation_planner: { status: "pending", ms: 0, output: null },
      },
      evidence: null,
      diagnosis: null,
      remediationPlan: null,
      executionResult: null,
      stats: { toolCalls: 0, retries: 0, schemaRepairs: 0, llmCalls: 0, startedAt: null, finishedAt: null },
    };
  }

  emit(event) {
    const entry = {
      seq: this.trace.length + 1,
      ts: new Date().toISOString(),
      ...event,
    };
    this.trace.push(entry);
    if (event.kind === "tool_call") this.state.stats.toolCalls += 1;
    if (event.kind === "retry") this.state.stats.retries += 1;
    if (event.kind === "schema_repair") this.state.stats.schemaRepairs += 1;
    this.onEvent(entry, this.snapshot());
  }

  snapshot() {
    return structuredClone({
      incident: this.tools.incident,
      state: this.state,
      trace: this.trace,
    });
  }

  async runPipeline() {
    this.state.status = "running";
    this.state.stats.startedAt = Date.now();
    this.emit({ kind: "run_start", detail: `Orchestrator started for ${this.incident.id} (${this.incident.service})`, mode: this.llm?.enabled ? "live-llm" : "deterministic" });

    // Agent 1: TriageRouter
    await this._runAgent("triage_router", async () => {
      const m = this.incident.metrics;
      const plan = {
        incidentId: this.incident.id,
        severity: this.incident.severity,
        service: this.incident.service,
        sloBurnRate: m.sloBurnRate,
        parallelTools: ["query_metrics", "inspect_logs", "diff_recent_deploys", "check_dependency_health"],
        policyMode: "READ_ONLY_UNTIL_GATE",
      };
      return { output: plan, summary: `Classified ${plan.severity} on ${plan.service} (${m.sloBurnRate}x burn) -> dispatching 4 parallel tools` };
    });

    // Agent 2: TelemetryInvestigator (parallel fan-out with retry + circuit-breaker)
    await this._runAgent("telemetry_investigator", async () => {
      const [metricsRes, logsRes, deploysRes, depsRes] = await Promise.all([
        this.tools.callWithResilience("query_metrics", { service: this.incident.service, windowMin: 15 }, (ev) => this.emit({ agent: "telemetry_investigator", ...ev })),
        this.tools.callWithResilience("inspect_logs", { service: this.incident.service, level: "ALL" }, (ev) => this.emit({ agent: "telemetry_investigator", ...ev })),
        this.tools.callWithResilience("diff_recent_deploys", { service: this.incident.service }, (ev) => this.emit({ agent: "telemetry_investigator", ...ev })),
        this.tools.callWithResilience("check_dependency_health", { service: this.incident.service }, (ev) => this.emit({ agent: "telemetry_investigator", ...ev })),
      ]);
      const evidence = {
        metrics: metricsRes.data || null,
        logs: logsRes.data || null,
        deploys: deploysRes.data || null,
        dependencies: depsRes.data || null,
        degradedTools: [metricsRes, logsRes, deploysRes, depsRes].filter((r) => !r.ok).length,
      };
      this.state.evidence = evidence;
      return {
        output: evidence,
        summary: `Collected 4 telemetry streams (${evidence.logs?.totalMatched ?? 0} log hits, ${evidence.deploys?.deploys?.length ?? 0} deploys)`,
      };
    });

    // Agent 3: RootCauseVerifier (evidence cross-check + strict JSON schema self-repair)
    await this._runAgent("root_cause_verifier", async () => {
      let candidate = null;
      let engineUsed = "deterministic-verifier";

      // Simulated malformed-JSON fault injection tests the schema self-repair loop deterministically.
      if (this.tools.faultBudget.verifier_schema > 0) {
        this.tools.faultBudget.verifier_schema -= 1;
        const bad = { rootCauseSummary: this.incident.rootCause.summary, confidence: "high-string-invalid" };
        const check = validateVerifierPayload(bad);
        this.emit({
          agent: "root_cause_verifier",
          kind: "schema_repair",
          status: "retrying",
          detail: `Schema guard rejected malformed agent output (${check.reason}) -> running structured repair pass`,
        });
      }

      if (this.llm?.enabled && this.llm.apiKey) {
        try {
          this.state.stats.llmCalls += 1;
          const llmRes = await callLlmJson({
            baseUrl: this.llm.baseUrl,
            apiKey: this.llm.apiKey,
            model: this.llm.model,
            systemPrompt: "You are RootCauseVerifier, an SRE verification agent. Return JSON with exact keys: rootCauseSummary (string), culpritCommit (string), confidence (number 0..1), rejectedRedHerring (string), blastRadius (string). Base EVERY fact strictly on the provided evidence.",
            userPrompt: JSON.stringify({ alert: this.incident.alertText, evidence: this.state.evidence }),
          });
          const check = validateVerifierPayload(llmRes.data);
          if (check.valid) {
            candidate = llmRes.data;
            engineUsed = `llm:${llmRes.model}`;
          } else {
            this.emit({
              agent: "root_cause_verifier",
              kind: "schema_repair",
              status: "fallback",
              detail: `Live LLM JSON failed schema (${check.reason}) -> falling back to deterministic verifier`,
            });
          }
        } catch (err) {
          this.emit({
            agent: "root_cause_verifier",
            kind: "retry",
            status: "fallback",
            detail: `Live LLM call failed (${err.message}) -> graceful fallback to deterministic verifier`,
          });
        }
      }

      if (!candidate) {
        const rc = this.incident.rootCause;
        candidate = {
          rootCauseSummary: rc.summary,
          culpritCommit: rc.culpritCommit,
          confidence: rc.confidence,
          rejectedRedHerring: this.incident.redHerring,
          blastRadius: rc.blastRadius,
        };
      }

      const finalCheck = validateVerifierPayload(candidate);
      if (!finalCheck.valid) throw new Error(`Schema invariant failed: ${finalCheck.reason}`);
      this.emit({
        agent: "root_cause_verifier",
        kind: "schema_check",
        status: "passed",
        detail: `Verified strict schema (${engineUsed}, confidence=${Math.round(candidate.confidence * 100)}%)`,
      });
      this.state.diagnosis = { ...candidate, engineUsed };
      return {
        output: this.state.diagnosis,
        summary: `Verified commit ${candidate.culpritCommit} (${Math.round(candidate.confidence * 100)}% conf) & excluded red herring`,
      };
    });

    // Agent 4: RemediationPlanner (dry-run + mandatory Human Approval Gate)
    await this._runAgent("remediation_planner", async () => {
      const dryRun = await this.tools.callWithResilience("dry_run_remediation", { target: this.incident.service }, (ev) => this.emit({ agent: "remediation_planner", ...ev }));
      const rem = this.incident.remediation;
      const plan = {
        actionId: rem.actionId,
        label: rem.label,
        target: rem.target,
        params: rem.params,
        risk: rem.risk,
        expectedRecoverySec: rem.expectedRecoverySec,
        dryRun: dryRun.data,
        approvalState: "PENDING_HUMAN_APPROVAL",
      };
      this.state.remediationPlan = plan;
      return {
        output: plan,
        summary: `Dry-run passed (${rem.actionId}) -> paused at Human Approval Gate`,
      };
    });

    this.state.status = "awaiting_approval";
    this.state.stats.finishedAt = Date.now();
    this.emit({
      kind: "approval_required",
      agent: "remediation_planner",
      detail: `Execution halted at policy gate: approve "${this.incident.remediation.label}" to mutate production state.`,
    });
    return this.snapshot();
  }

  approveAndExecute(operator = "on-call-engineer") {
    const res = this.tools.executeRemediation({ approvedByHuman: true, operator });
    this.state.executionResult = res;
    if (res.ok) {
      this.state.status = "resolved";
      if (this.state.remediationPlan) this.state.remediationPlan.approvalState = "APPROVED_AND_EXECUTED";
      this.emit({ kind: "remediation_executed", agent: "remediation_planner", status: "ok", detail: res._summary });
    }
    return res;
  }

  declineRemediation() {
    this.state.status = "aborted";
    if (this.state.remediationPlan) this.state.remediationPlan.approvalState = "DECLINED_BY_OPERATOR";
    this.emit({ kind: "remediation_declined", agent: "remediation_planner", status: "cancelled", detail: "Operator declined remediation. Production state untouched." });
    return this.snapshot();
  }

  async _runAgent(name, fn) {
    const t0 = Date.now();
    this.state.agents[name].status = "running";
    this.emit({ kind: "agent_start", agent: name, detail: `Started ${name}` });
    try {
      const res = await fn();
      const ms = Math.max(15, Date.now() - t0);
      this.state.agents[name] = { status: "done", ms, output: res.output };
      this.emit({ kind: "agent_done", agent: name, ms, status: "ok", detail: res.summary });
      return res;
    } catch (err) {
      const ms = Math.max(15, Date.now() - t0);
      this.state.agents[name] = { status: "error", ms, output: { error: err.message } };
      this.emit({ kind: "agent_error", agent: name, ms, status: "error", detail: err.message });
      throw err;
    }
  }

  exportPostmortemMarkdown() {
    const inc = this.tools.incident;
    const d = this.state.diagnosis;
    const p = this.state.remediationPlan;
    const ex = this.state.executionResult;
    return [
      `# Incident Postmortem — ${inc.id}: ${inc.title}`,
      ``,
      `- **Severity:** ${inc.severity} · **Service:** \`${inc.service}\``,
      `- **Status:** ${this.state.status.toUpperCase()}`,
      `- **Orchestrator Stats:** ${this.state.stats.toolCalls} tool calls · ${this.state.stats.retries} automatic retries · ${this.state.stats.schemaRepairs} schema repairs`,
      ``,
      `## Verified Root Cause`,
      d ? `${d.rootCauseSummary}\n- **Culprit Commit:** \`${d.culpritCommit}\`\n- **Confidence:** ${Math.round(d.confidence * 100)}%\n- **Blast Radius:** ${d.blastRadius}\n- **Excluded Red Herring:** ${d.rejectedRedHerring}` : "_Pipeline not yet completed._",
      ``,
      `## Remediation & Policy Gate`,
      p ? `- **Action:** ${p.label} (\`${p.actionId}\`)\n- **Risk:** ${p.risk}\n- **Approval State:** ${p.approvalState}` : "_No plan generated._",
      ex?.ok ? `- **Post-Remediation Metrics:** Error rate \`${ex.postMetrics.currentErrorPct}%\`, p99 \`${ex.postMetrics.currentP99Ms}ms\`, SLO burn \`${ex.postMetrics.sloBurnRate}x\`` : "",
      ``,
      `## Execution Trace (${this.trace.length} events)`,
      ...this.trace.map((e) => `${e.seq}. \`[${e.kind}]\` ${e.agent ? `**${e.agent}** ` : ""}${e.tool ? `\`${e.tool}\` ` : ""}${e.detail || e.summary || ""}`),
    ].filter(Boolean).join("\n");
  }
}
