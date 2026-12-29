// Interactive browser controller for FaultLine's 4-Agent Autonomous SRE Workbench.
import { ICONS } from "./icons.js";
import { INCIDENTS, buildCustomIncident } from "./incidents-data.js";
import { LLM_PRESETS } from "./llm-adapter.js";
import { IncidentOrchestrator } from "./orchestrator.js";
import { ToolRuntime } from "./tools.js";

const AGENT_META = [
  { key: "triage_router", name: "TriageRouter", role: "Severity & DAG planner", icon: ICONS.flow },
  { key: "telemetry_investigator", name: "TelemetryInvestigator", role: "4 parallel read tools + backoff", icon: ICONS.terminal },
  { key: "root_cause_verifier", name: "RootCauseVerifier", role: "Evidence cross-check & schema guard", icon: ICONS.cpu },
  { key: "remediation_planner", name: "RemediationPlanner", role: "Dry-run + human approval gate", icon: ICONS.shield },
];

class FaultLineApp {
  constructor() {
    this.selectedId = INCIDENTS[0].id;
    this.orchestrator = null;
    this.snapshot = null;
    this.activeTab = "trace";
    this.initStaticIcons();
    this.bindEvents();
    this.selectScenario(INCIDENTS[0].id);
  }

  esc(s) {
    return String(s ?? "")
      .replaceAll("&", "&amp;")
      .replaceAll("<", "&lt;")
      .replaceAll(">", "&gt;")
      .replaceAll('"', "&quot;");
  }

  initStaticIcons() {
    document.querySelector("#brand-icon").innerHTML = ICONS.logo;
    document.querySelector("#btn-run").innerHTML = `${ICONS.play}<span>Run 4-Agent Pipeline</span>`;
    document.querySelector("#btn-reset").innerHTML = `${ICONS.reset}<span>Reset</span>`;
    document.querySelector("#chaos-title").innerHTML = `${ICONS.chaos}<span>Chaos Injection</span>`;
    document.querySelector("#btn-export-md").innerHTML = `${ICONS.download}<span>Postmortem .md</span>`;
    document.querySelector("#btn-export-json").innerHTML = `${ICONS.download}<span>Trace .json</span>`;
    document.querySelector("#byok-summary-icon").innerHTML = ICONS.key;
  }

  currentIncident() {
    if (this.selectedId === "INC-CUSTOM") {
      const raw = document.querySelector("#custom-log-input").value.trim()
        || "2026-12-29T05:12:00Z ERROR payments-api TimeoutError: pool exhausted waiting for connection (502 Bad Gateway)\n2026-12-29T05:12:03Z ERROR payments-api Upstream handler aborted after 5000ms";
      return buildCustomIncident(raw);
    }
    return INCIDENTS.find((i) => i.id === this.selectedId) || INCIDENTS[0];
  }

  readChaos() {
    return {
      toolTimeout: document.querySelector("#chaos-timeout").checked,
      rateLimit429: document.querySelector("#chaos-429").checked,
      malformedJson: document.querySelector("#chaos-json").checked,
    };
  }

  readLlmConfig() {
    const enabled = document.querySelector("#llm-enabled").checked;
    const apiKey = document.querySelector("#llm-key").value.trim();
    return {
      enabled: enabled && Boolean(apiKey),
      baseUrl: document.querySelector("#llm-url").value.trim(),
      model: document.querySelector("#llm-model").value.trim(),
      apiKey,
    };
  }

  bindEvents() {
    document.querySelector("#btn-run").addEventListener("click", () => this.runOrchestration());
    document.querySelector("#btn-reset").addEventListener("click", () => this.selectScenario(this.selectedId));
    document.querySelector("#btn-test-guard").addEventListener("click", () => this.testPolicyGuard());
    document.querySelector("#btn-export-md").addEventListener("click", () => this.downloadArtifact("md"));
    document.querySelector("#btn-export-json").addEventListener("click", () => this.downloadArtifact("json"));

    const presetEl = document.querySelector("#llm-preset");
    presetEl.addEventListener("change", () => {
      const p = LLM_PRESETS[presetEl.value];
      if (!p) return;
      document.querySelector("#llm-url").value = p.baseUrl;
      document.querySelector("#llm-model").value = p.model;
    });

    const updateModePill = () => {
      const pill = document.querySelector("#mode-indicator");
      const llm = this.readLlmConfig();
      pill.textContent = llm.enabled ? `Live LLM · ${llm.model}` : "Deterministic + Chaos Ready";
      pill.classList.toggle("live", llm.enabled);
    };
    document.querySelector("#llm-enabled").addEventListener("change", updateModePill);
    document.querySelector("#llm-key").addEventListener("input", updateModePill);
    document.querySelector("#llm-model").addEventListener("input", updateModePill);

    for (const tabBtn of document.querySelectorAll(".tab")) {
      tabBtn.addEventListener("click", () => {
        this.activeTab = tabBtn.dataset.tab;
        for (const b of document.querySelectorAll(".tab")) b.classList.toggle("active", b === tabBtn);
        for (const pane of document.querySelectorAll(".tab-pane")) {
          const match = pane.id === `tab-${this.activeTab}`;
          pane.hidden = !match;
          pane.classList.toggle("active", match);
        }
      });
    }
  }

  selectScenario(id) {
    this.selectedId = id;
    this.orchestrator = null;
    this.snapshot = null;
    document.querySelector("#custom-log-drawer").hidden = id !== "INC-CUSTOM";
    document.querySelector("#policy-test-toast").hidden = true;
    this.renderScenarios();
    this.renderAll();
  }

  async runOrchestration() {
    const runBtn = document.querySelector("#btn-run");
    runBtn.disabled = true;
    document.querySelector("#policy-test-toast").hidden = true;
    const incident = this.currentIncident();
    this.orchestrator = new IncidentOrchestrator(incident, {
      chaos: this.readChaos(),
      llm: this.readLlmConfig(),
      onEvent: (_ev, snap) => {
        this.snapshot = snap;
        this.renderAll();
      },
    });
    try {
      this.snapshot = await this.orchestrator.runPipeline();
    } catch (err) {
      this.snapshot = this.orchestrator.snapshot();
      console.error("Pipeline error", err);
    } finally {
      runBtn.disabled = false;
      this.renderAll();
    }
  }

  testPolicyGuard() {
    const runtime = new ToolRuntime(this.currentIncident());
    const attempt = runtime.executeRemediation({ approvedByHuman: false });
    const toast = document.querySelector("#policy-test-toast");
    toast.hidden = false;
    toast.textContent = `GUARD VERIFIED — ${attempt.reason}`;
  }

  downloadArtifact(kind) {
    if (!this.orchestrator) return;
    const isMd = kind === "md";
    const content = isMd
      ? this.orchestrator.exportPostmortemMarkdown()
      : JSON.stringify(this.orchestrator.snapshot(), null, 2);
    const blob = new Blob([content], { type: isMd ? "text/markdown" : "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${this.orchestrator.incident.id.toLowerCase()}-${isMd ? "postmortem.md" : "trace.json"}`;
    a.click();
    URL.revokeObjectURL(url);
  }

  renderScenarios() {
    const wrap = document.querySelector("#scenario-list");
    const cards = [
      ...INCIDENTS.map((inc) => ({
        id: inc.id,
        sev: inc.severity,
        sevClass: inc.severity === "SEV-1" ? "" : "sev2",
        title: inc.title,
        service: inc.service,
      })),
      {
        id: "INC-CUSTOM",
        sev: "CUSTOM",
        sevClass: "custom",
        title: "Paste Any Stack Trace / Log",
        service: "live log parser",
      },
    ];
    wrap.innerHTML = cards.map((c) => `
      <button type="button" class="scenario-btn ${this.selectedId === c.id ? "active" : ""}" data-inc="${this.esc(c.id)}">
        <div class="sc-head">
          <span class="sc-id">${this.esc(c.id)}</span>
          <span class="sc-sev ${c.sevClass}">${this.esc(c.sev)}</span>
        </div>
        <strong>${this.esc(c.title)}</strong>
        <span class="sc-svc">${this.esc(c.service)}</span>
      </button>
    `).join("");

    for (const btn of wrap.querySelectorAll("button[data-inc]")) {
      btn.addEventListener("click", () => this.selectScenario(btn.dataset.inc));
    }
  }

  renderAll() {
    const inc = this.snapshot ? this.snapshot.incident : this.currentIncident();
    const st = this.snapshot ? this.snapshot.state : null;
    const resolved = st?.status === "resolved";

    // Status pill & alert line
    const pill = document.querySelector("#incident-status-badge");
    const alertEl = document.querySelector("#alert-banner");
    if (resolved) {
      pill.className = "status-pill ok";
      pill.textContent = "SLO RECOVERED";
      alertEl.className = "alert-line healthy";
      alertEl.textContent = `RESOLVED [${inc.id}] ${inc.service} remediated safely — error rate ${inc.metrics.currentErrorPct}%, p99 ${inc.metrics.currentP99Ms}ms.`;
    } else {
      pill.className = `status-pill ${inc.severity === "SEV-1" ? "sev1" : "sev2"}`;
      pill.textContent = st?.status === "awaiting_approval" ? "AWAITING APPROVAL" : `${inc.severity} ACTIVE`;
      alertEl.className = "alert-line";
      alertEl.textContent = inc.alertText;
    }

    // Metrics
    const m = inc.metrics;
    const errBad = m.currentErrorPct > 1.0;
    const p99Bad = m.currentP99Ms > 500;
    const burnBad = m.sloBurnRate > 2;
    const resBad = m.memPct >= 90 || m.dbQueueWaiting > 10;
    document.querySelector("#metrics-grid").innerHTML = `
      <div class="metric-box ${errBad ? "bad" : "good"}">
        <div class="metric-lbl">5xx Error Rate</div>
        <div class="metric-val">${m.currentErrorPct}%</div>
        <div class="metric-sub">Baseline ${m.baselineErrorPct}%</div>
      </div>
      <div class="metric-box ${p99Bad ? "bad" : "good"}">
        <div class="metric-lbl">p99 Latency</div>
        <div class="metric-val">${m.currentP99Ms}ms</div>
        <div class="metric-sub">Baseline ${m.baselineP99Ms}ms</div>
      </div>
      <div class="metric-box ${burnBad ? "bad" : "good"}">
        <div class="metric-lbl">SLO Burn Rate</div>
        <div class="metric-val">${m.sloBurnRate}x</div>
        <div class="metric-sub">Target &lt; 1.0x</div>
      </div>
      <div class="metric-box ${resBad ? "bad" : "good"}">
        <div class="metric-lbl">${m.memPct >= 90 ? "Pod Memory" : "DB Wait Queue"}</div>
        <div class="metric-val">${m.memPct >= 90 ? `${m.memPct}%` : m.dbQueueWaiting}</div>
        <div class="metric-sub">Pool ${m.dbPoolActive}/${m.dbPoolMax} active</div>
      </div>
    `;

    // Run stats
    const stats = st?.stats;
    document.querySelector("#run-stats").innerHTML = stats ? `
      <span>Tools <strong>${stats.toolCalls}</strong></span>
      <span>Retries <strong>${stats.retries}</strong></span>
      <span>Schema Repairs <strong>${stats.schemaRepairs}</strong></span>
    ` : `<span>Idle — click Run 4-Agent Pipeline</span>`;

    // 4-Agent DAG
    document.querySelector("#agent-dag").innerHTML = AGENT_META.map((a, idx) => {
      const ag = st?.agents?.[a.key] || { status: "pending", ms: 0, output: null };
      const doneEvent = (this.snapshot?.trace || []).slice().reverse().find((e) => e.agent === a.key && e.kind === "agent_done");
      const summary = doneEvent?.detail || (ag.status === "running" ? "Executing tools & verifying invariants..." : a.role);
      return `
        <div class="agent-node ${ag.status}">
          <span class="agent-ico">${a.icon}</span>
          <div>
            <div class="agent-head">
              <span class="agent-name">0${idx + 1} · ${a.name}</span>
              <span class="agent-role">${this.esc(a.role)}</span>
            </div>
            <p class="agent-summary">${this.esc(summary)}</p>
          </div>
          <div class="agent-meta ${ag.status}">${ag.status === "done" ? `${ag.ms}ms ✓` : ag.status.toUpperCase()}</div>
        </div>
      `;
    }).join("");

    // Verdict & Approval Gate
    const verdictEl = document.querySelector("#verdict-body");
    if (!st?.diagnosis) {
      verdictEl.innerHTML = `<p class="verdict-empty">Click <strong>Run 4-Agent Pipeline</strong> above to inspect metrics, cluster logs, diff recent commits, reject red herrings, and prepare a policy-gated fix.</p>`;
    } else {
      const d = st.diagnosis;
      const p = st.remediationPlan;
      const suspectDeploy = inc.deploys.find((dp) => dp.suspicious) || inc.deploys[0];
      verdictEl.innerHTML = `
        <div class="verdict-box">
          <div class="rc-card">
            <div class="rc-top">
              <span class="rc-commit">${ICONS.git} commit ${this.esc(d.culpritCommit)}</span>
              <span class="rc-conf">${Math.round(d.confidence * 100)}% verified (${this.esc(d.engineUsed)})</span>
            </div>
            <p><strong>Root cause:</strong> ${this.esc(d.rootCauseSummary)}</p>
            <p><strong>Blast radius:</strong> ${this.esc(d.blastRadius)}</p>
            ${suspectDeploy?.diff ? `<pre class="diff-pre">${this.esc(suspectDeploy.diff)}</pre>` : ""}
          </div>
          <div class="herring-note">
            <strong>Excluded Red Herring:</strong> ${this.esc(d.rejectedRedHerring)}
          </div>
          ${p ? `
            <div class="gate-card ${resolved ? "resolved" : ""}">
              <div class="gate-title">${resolved ? ICONS.check : ICONS.warning}<span>${resolved ? "Remediation Executed & Verified" : "Human-in-the-Loop Policy Gate"}</span></div>
              <p style="margin:0 0 6px;font-size:14px;"><strong>${this.esc(p.label)}</strong></p>
              <div class="gate-meta">action=${this.esc(p.actionId)} · target=${this.esc(p.target)} · est. recovery ~${p.expectedRecoverySec}s · ${this.esc(p.risk)}</div>
              ${st.status === "awaiting_approval" ? `
                <div class="gate-actions">
                  <button type="button" id="btn-approve-fix" class="btn-approve">${ICONS.check}<span>Approve &amp; Execute Fix</span></button>
                  <button type="button" id="btn-decline-fix" class="btn-decline">Decline (Keep Read-Only)</button>
                </div>
              ` : `<div class="gate-meta" style="margin:0;color:var(--ok-ink);font-weight:700;">State: ${this.esc(p.approvalState)}</div>`}
            </div>
          ` : ""}
        </div>
      `;
      verdictEl.querySelector("#btn-approve-fix")?.addEventListener("click", () => {
        this.orchestrator.approveAndExecute("on-call-operator");
        this.snapshot = this.orchestrator.snapshot();
        this.renderAll();
      });
      verdictEl.querySelector("#btn-decline-fix")?.addEventListener("click", () => {
        this.snapshot = this.orchestrator.declineRemediation();
        this.renderAll();
      });
    }

    // Trace, Evidence JSON & Postmortem
    const trace = this.snapshot?.trace || [];
    document.querySelector("#trace-list").innerHTML = trace.length
      ? trace.map((e) => `
          <li class="trace-item ${this.esc(e.kind)}">
            <div class="trace-top">
              <span class="t-seq">#${String(e.seq).padStart(2, "0")}</span>
              <span class="t-kind">${this.esc(e.kind)}</span>
              ${e.agent ? `<span class="t-agent">${this.esc(e.agent)}</span>` : ""}
              ${e.tool ? `<span class="t-agent">→ ${this.esc(e.tool)}</span>` : ""}
              ${e.ms ? `<span class="t-ms">${e.ms}ms</span>` : ""}
            </div>
            <div class="t-detail">${this.esc(e.detail || e.summary || "")}</div>
          </li>
        `).join("")
      : `<li class="trace-item"><div class="t-detail">Ready. Click <strong>Run 4-Agent Pipeline</strong> to watch parallel tool calls, chaos retries, and schema verification stream here.</div></li>`;

    document.querySelector("#evidence-json").textContent = st?.evidence
      ? JSON.stringify({ evidence: st.evidence, diagnosis: st.diagnosis, remediationPlan: st.remediationPlan }, null, 2)
      : "Run the pipeline to inspect grounded tool payloads.";
    document.querySelector("#postmortem-preview").textContent = this.orchestrator
      ? this.orchestrator.exportPostmortemMarkdown()
      : "Run the pipeline to generate a verified postmortem.";

    const canExport = Boolean(this.orchestrator && st?.diagnosis);
    document.querySelector("#btn-export-md").disabled = !canExport;
    document.querySelector("#btn-export-json").disabled = !canExport;
  }
}

if (typeof document !== "undefined") {
  new FaultLineApp();
}
