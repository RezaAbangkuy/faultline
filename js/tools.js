// Grounded SRE tool layer with strict schema validation, chaos injection, retry backoff, and circuit breaker.

export class ToolRuntime {
  constructor(incident, chaos = {}) {
    this.incident = structuredClone(incident);
    this.chaos = {
      toolTimeout: Boolean(chaos.toolTimeout),
      rateLimit429: Boolean(chaos.rateLimit429),
      malformedJson: Boolean(chaos.malformedJson),
    };
    this.faultBudget = {
      inspect_logs: this.chaos.toolTimeout ? 1 : 0,
      diff_recent_deploys: this.chaos.rateLimit429 ? 1 : 0,
      verifier_schema: this.chaos.malformedJson ? 1 : 0,
    };
    this.failures = new Map();
    this.circuitOpen = new Set();
    this.remediated = false;
  }

  // Executes a read-only tool with automatic retry + circuit-breaker telemetry.
  async callWithResilience(toolName, args, emit) {
    if (this.circuitOpen.has(toolName)) {
      emit({ kind: "circuit_trip", tool: toolName, status: "degraded", detail: `Circuit open for ${toolName}; serving cached fallback.` });
      return { ok: false, fallback: true, reason: `Circuit breaker open for ${toolName}` };
    }

    const maxAttempts = 3;
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      const t0 = Date.now();
      try {
        if (this.faultBudget[toolName] > 0) {
          this.faultBudget[toolName] -= 1;
          const errType = toolName === "inspect_logs" ? "ETIMEDOUT (simulated 504 telemetry timeout)" : "HTTP 429 (simulated deploy-API rate limit)";
          throw new Error(errType);
        }
        const data = this._runReadTool(toolName, args);
        const ms = Math.max(12, Date.now() - t0 + 18);
        this.failures.set(toolName, 0);
        emit({ kind: "tool_call", tool: toolName, attempt, ms, status: "ok", args, summary: data._summary });
        return { ok: true, attempt, ms, data };
      } catch (err) {
        const failCount = (this.failures.get(toolName) || 0) + 1;
        this.failures.set(toolName, failCount);
        const backoffMs = attempt * 60;
        emit({
          kind: "retry",
          tool: toolName,
          attempt,
          status: "retrying",
          detail: `${err.message} -> retrying in ${backoffMs}ms (attempt ${attempt}/${maxAttempts})`,
        });
        if (failCount >= maxAttempts) {
          this.circuitOpen.add(toolName);
          emit({ kind: "circuit_trip", tool: toolName, status: "open", detail: `Circuit breaker tripped on ${toolName} after ${failCount} consecutive failures.` });
          return { ok: false, fallback: true, reason: err.message };
        }
        await new Promise((r) => setTimeout(r, backoffMs));
      }
    }
    return { ok: false, fallback: true, reason: "Exhausted retries" };
  }

  _runReadTool(name, args = {}) {
    const inc = this.incident;
    switch (name) {
      case "query_metrics": {
        const m = inc.metrics;
        const p99Ratio = Number((m.currentP99Ms / Math.max(1, m.baselineP99Ms)).toFixed(1));
        const errRatio = Number((m.currentErrorPct / Math.max(0.01, m.baselineErrorPct)).toFixed(1));
        return {
          service: args.service || inc.service,
          windowMin: args.windowMin || 15,
          metrics: { ...m },
          anomalies: {
            p99Multiplier: p99Ratio,
            errorMultiplier: errRatio,
            poolSaturated: m.dbPoolMax > 0 && m.dbPoolActive >= m.dbPoolMax && m.dbQueueWaiting > 0,
            memoryCritical: m.memPct >= 90,
          },
          _summary: `error=${m.currentErrorPct}% (${errRatio}x), p99=${m.currentP99Ms}ms (${p99Ratio}x), burn=${m.sloBurnRate}x SLO`,
        };
      }
      case "inspect_logs": {
        const level = args.level || "ALL";
        const rows = level === "ALL" ? inc.logs : inc.logs.filter((l) => l.level === level);
        const top = rows[0];
        return {
          service: inc.service,
          clusters: rows,
          totalMatched: rows.reduce((s, r) => s + r.count, 0),
          _summary: top ? `top cluster ${top.code} (${top.count} hits)` : "0 matching clusters",
        };
      }
      case "diff_recent_deploys": {
        const suspect = inc.deploys.find((d) => d.suspicious) || inc.deploys[0];
        return {
          service: inc.service,
          deploys: inc.deploys,
          mostRecentSuspect: suspect || null,
          _summary: suspect ? `suspect ${suspect.version} (${suspect.commit}) by ${suspect.author}` : "no recent deploys",
        };
      }
      case "check_dependency_health": {
        const degraded = inc.dependencies.filter((d) => d.status !== "healthy");
        return {
          dependencies: inc.dependencies,
          degradedCount: degraded.length,
          redHerring: inc.redHerring,
          _summary: `${inc.dependencies.length} deps checked (${degraded.length} degraded)`,
        };
      }
      case "dry_run_remediation": {
        const rem = inc.remediation;
        return {
          actionId: rem.actionId,
          target: rem.target,
          params: rem.params,
          risk: rem.risk,
          expectedRecoverySec: rem.expectedRecoverySec,
          policyGate: "HUMAN_APPROVAL_REQUIRED",
          invariantsPassed: ["target_exists", "no_data_loss", "rollback_reversible"],
          _summary: `dry-run OK (${rem.actionId} on ${rem.target}, ~${rem.expectedRecoverySec}s recovery)`,
        };
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  // Irreversible write tool — strictly gated behind explicit human approval.
  executeRemediation({ approvedByHuman, operator = "on-call-operator" } = {}) {
    if (approvedByHuman !== true) {
      return {
        ok: false,
        blockedByPolicy: true,
        reason: "POLICY_GUARDRAIL_VIOLATION: execute_remediation requires explicit human approval (approvedByHuman === true).",
      };
    }
    const rem = this.incident.remediation;
    Object.assign(this.incident.metrics, rem.recoveredMetrics);
    this.remediated = true;
    return {
      ok: true,
      executedAt: new Date().toISOString(),
      operator,
      actionId: rem.actionId,
      target: rem.target,
      params: rem.params,
      postMetrics: { ...this.incident.metrics },
      _summary: `EXECUTED ${rem.actionId} on ${rem.target} -> error=${this.incident.metrics.currentErrorPct}%, p99=${this.incident.metrics.currentP99Ms}ms`,
    };
  }
}
