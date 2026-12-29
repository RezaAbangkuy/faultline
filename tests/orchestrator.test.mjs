import test from "node:test";
import assert from "node:assert/strict";
import { INCIDENTS, buildCustomIncident } from "../js/incidents-data.js";
import { IncidentOrchestrator } from "../js/orchestrator.js";
import { ToolRuntime } from "../js/tools.js";

test("full 4-agent DAG resolves INC-4821 and pauses at human approval gate", async () => {
  const orch = new IncidentOrchestrator(INCIDENTS[0]);
  const snap = await orch.runPipeline();

  assert.equal(snap.state.status, "awaiting_approval");
  assert.equal(snap.state.diagnosis.culpritCommit, "9a4f2c1");
  assert.equal(snap.state.stats.toolCalls, 5); // 4 parallel reads + 1 dry-run
  assert.equal(snap.state.agents.triage_router.status, "done");
  assert.equal(snap.state.agents.telemetry_investigator.status, "done");
  assert.equal(snap.state.agents.root_cause_verifier.status, "done");
  assert.equal(snap.state.agents.remediation_planner.status, "done");
});

test("policy guardrail hard-blocks unapproved remediation and succeeds after approval", async () => {
  const tools = new ToolRuntime(INCIDENTS[0]);
  const blocked = tools.executeRemediation({ approvedByHuman: false });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockedByPolicy, true);

  const orch = new IncidentOrchestrator(INCIDENTS[0]);
  await orch.runPipeline();
  const res = orch.approveAndExecute("reza-sre");
  assert.equal(res.ok, true);
  assert.equal(orch.state.status, "resolved");
  assert.ok(res.postMetrics.currentErrorPct < 0.5);
  assert.ok(orch.exportPostmortemMarkdown().includes("9a4f2c1"));
});

test("chaos fault injection triggers automatic retries and schema self-repair without failing pipeline", async () => {
  const orch = new IncidentOrchestrator(INCIDENTS[1], {
    chaos: { toolTimeout: true, rateLimit429: true, malformedJson: true },
  });
  const snap = await orch.runPipeline();

  assert.equal(snap.state.status, "awaiting_approval");
  assert.equal(snap.state.stats.retries, 2);
  assert.equal(snap.state.stats.schemaRepairs, 1);
  assert.equal(snap.state.diagnosis.culpritCommit, "3e7b11a");
});

test("custom log analyzer extracts OOM root cause from raw pasted logs", async () => {
  const custom = buildCustomIncident(
    "2026-12-29T05:10:00Z FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory in billing-worker\n2026-12-29T05:10:02Z Pod billing-worker-7c9f OOMKilled"
  );
  const orch = new IncidentOrchestrator(custom);
  const snap = await orch.runPipeline();

  assert.equal(snap.state.status, "awaiting_approval");
  assert.equal(custom.service, "billing-worker");
  assert.match(snap.state.diagnosis.rootCauseSummary, /memory/i);
});
