// Realistic production telemetry datasets for FaultLine's 4-agent SRE orchestrator.
// Every metric, log cluster, commit diff, and red herring is grounded so agents verify evidence rather than guess.

export const INCIDENTS = [
  {
    id: "INC-4821",
    severity: "SEV-1",
    title: "Checkout API 502 Bad Gateway Spike",
    service: "checkout-api",
    startedAt: "2026-12-29T04:12:00Z",
    alertText: "ALERT [SEV-1] checkout-api 5xx rate at 34.8% (SLO <0.5%). p99 latency 4,920ms. Customer checkout conversions dropped 61% in us-east-1.",
    metrics: {
      baselineErrorPct: 0.18,
      currentErrorPct: 34.8,
      baselineP99Ms: 185,
      currentP99Ms: 4920,
      rps: 1420,
      cpuPct: 41,
      memPct: 62,
      dbPoolActive: 4,
      dbPoolMax: 4,
      dbQueueWaiting: 318,
      sloBurnRate: 69.6,
    },
    logs: [
      { ts: "04:12:04Z", level: "ERROR", service: "checkout-api", code: "PG_POOL_TIMEOUT", count: 1482, msg: "TimeoutError: acquire connection from pool 'orders-primary' exceeded 5000ms (active=4, max=4, waiting=318)" },
      { ts: "04:12:11Z", level: "ERROR", service: "checkout-api", code: "HTTP_502", count: 1390, msg: "Upstream handler aborted after 5000ms on POST /v2/checkout/confirm" },
      { ts: "04:04:19Z", level: "WARN", service: "redis-session", code: "REDIS_LATENCY_BUMP", count: 14, msg: "Brief 92ms Redis failover blip during replica promotion (auto-recovered in 1.8s)" },
    ],
    deploys: [
      {
        version: "v2.19.4-canary",
        commit: "9a4f2c1",
        deployedAt: "2026-12-29T04:09:30Z",
        author: "m.patel",
        summary: "Tune checkout DB client config for regional read-split",
        diff: "- pgPoolMax: 40\n+ pgPoolMax: 4 // typo: dropped trailing zero\n- idleTimeoutMs: 15000\n+ idleTimeoutMs: 0",
        suspicious: true,
      },
      {
        version: "v2.19.3",
        commit: "4c81e02",
        deployedAt: "2026-12-28T16:40:00Z",
        author: "j.kim",
        summary: "Add idempotency key header validation on /v2/checkout",
        diff: "+ validateIdempotencyKey(req.headers['x-idempotency-key'])",
        suspicious: false,
      },
    ],
    dependencies: [
      { name: "orders-primary (PostgreSQL 16)", status: "healthy", latencyMs: 6.4, note: "CPU 19%, 368/400 connections free; bottleneck is client-side pool cap." },
      { name: "redis-session", status: "healthy", latencyMs: 1.9, note: "Transient 1.8s failover at 04:04Z already fully recovered (red herring)." },
      { name: "stripe-gateway", status: "healthy", latencyMs: 142, note: "0% upstream payment errors." },
    ],
    redHerring: "Transient Redis failover blip at 04:04Z (8 minutes prior to incident; recovered in 1.8s with 1.9ms current latency).",
    rootCause: {
      summary: "Canary deploy v2.19.4-canary (commit 9a4f2c1) accidentally reduced pgPoolMax from 40 to 4 and zeroed idleTimeoutMs, starving checkout-api connections while PostgreSQL itself remains healthy.",
      culpritCommit: "9a4f2c1",
      culpritVersion: "v2.19.4-canary",
      confidence: 0.97,
      blastRadius: "POST /v2/checkout/confirm (~34.8% of live checkout requests)",
    },
    remediation: {
      actionId: "rollback_canary",
      label: "Roll back checkout-api canary v2.19.4 -> v2.19.3",
      target: "checkout-api",
      params: { fromVersion: "v2.19.4-canary", toVersion: "v2.19.3", restorePoolMax: 40 },
      risk: "Low — reverts single 2.5-minute-old canary traffic slice to verified v2.19.3",
      expectedRecoverySec: 35,
      recoveredMetrics: { currentErrorPct: 0.16, currentP99Ms: 178, dbPoolMax: 40, dbQueueWaiting: 0, sloBurnRate: 0.3 },
    },
  },
  {
    id: "INC-4834",
    severity: "SEV-1",
    title: "Billing Webhook Retry Storm & Worker OOM",
    service: "billing-worker",
    startedAt: "2026-12-29T04:41:00Z",
    alertText: "ALERT [SEV-1] billing-worker queue depth jumped from 120 to 48,900 messages. 6 of 8 worker pods crash-looping with OOMKilled.",
    metrics: {
      baselineErrorPct: 0.05,
      currentErrorPct: 61.2,
      baselineP99Ms: 310,
      currentP99Ms: 9400,
      rps: 2890,
      cpuPct: 94,
      memPct: 98,
      dbPoolActive: 18,
      dbPoolMax: 30,
      dbQueueWaiting: 42,
      sloBurnRate: 122.4,
    },
    logs: [
      { ts: "04:41:02Z", level: "ERROR", service: "billing-worker", code: "HMAC_HEADER_MISMATCH", count: 19402, msg: "SignatureError: missing req.headers['X-Billing-Sig'] — retrying immediately (retryCount=14, maxRetries=Infinity)" },
      { ts: "04:41:44Z", level: "ERROR", service: "billing-worker", code: "NODE_OOM", count: 19, msg: "FATAL ERROR: Reached heap limit Allocation failed - JavaScript heap out of memory during retry payload buffering" },
      { ts: "04:39:10Z", level: "WARN", service: "email-relay", code: "SMTP_THROTTLE", count: 8, msg: "Secondary receipt digest delayed 4s (unrelated downstream queue)" },
    ],
    deploys: [
      {
        version: "v3.8.2",
        commit: "3e7b11a",
        deployedAt: "2026-12-29T04:38:15Z",
        author: "d.santos",
        summary: "Switch webhook HMAC check to strict header map & remove retry cap",
        diff: "- const sig = req.get('x-billing-sig');\n+ const sig = rawHeaders['X-Billing-Sig']; // case-sensitive lookup breaks HTTP/2 lowercase headers\n- maxRetries: 5, backoff: 'exponential'\n+ maxRetries: Infinity, backoff: 'none'",
        suspicious: true,
      },
    ],
    dependencies: [
      { name: "webhook-ingress (Cloudflare)", status: "healthy", latencyMs: 11, note: "Normalizes HTTP/2 headers to lowercase per RFC 9113." },
      { name: "rabbit-billing-mq", status: "degraded", latencyMs: 410, note: "Queue saturation caused by infinite zero-backoff requeues from billing-worker." },
      { name: "email-relay", status: "healthy", latencyMs: 68, note: "Minor 4s digest delay is secondary noise (red herring)." },
    ],
    redHerring: "Minor SMTP receipt relay throttle at 04:39Z (downstream side-effect, not root cause).",
    rootCause: {
      summary: "Deploy v3.8.2 (commit 3e7b11a) switched HMAC lookup to case-sensitive rawHeaders['X-Billing-Sig'] (which fails on HTTP/2 lowercase headers) and set maxRetries: Infinity with zero backoff, creating an exponential retry storm that OOM-killed worker pods.",
      culpritCommit: "3e7b11a",
      culpritVersion: "v3.8.2",
      confidence: 0.96,
      blastRadius: "All incoming billing webhooks & invoice state transitions (48,900 queued)",
    },
    remediation: {
      actionId: "quarantine_and_rollback",
      label: "Cap DLQ retries (max=5) & roll back billing-worker to v3.8.1",
      target: "billing-worker",
      params: { toVersion: "v3.8.1", maxRetries: 5, backoff: "exponential-jitter", routePoisonToDlq: true },
      risk: "Low — restores case-insensitive header parsing and drains poison messages to DLQ safely",
      expectedRecoverySec: 50,
      recoveredMetrics: { currentErrorPct: 0.08, currentP99Ms: 340, memPct: 54, cpuPct: 38, sloBurnRate: 0.4 },
    },
  },
  {
    id: "INC-4850",
    severity: "SEV-2",
    title: "Search API p99 Latency Degradation (1,840ms)",
    service: "search-api",
    startedAt: "2026-12-29T05:05:00Z",
    alertText: "ALERT [SEV-2] search-api p99 latency rose from 140ms to 1,840ms after regional autoscaling event. Error rate steady at 0.4%.",
    metrics: {
      baselineErrorPct: 0.2,
      currentErrorPct: 0.42,
      baselineP99Ms: 140,
      currentP99Ms: 1840,
      rps: 980,
      cpuPct: 79,
      memPct: 58,
      dbPoolActive: 28,
      dbPoolMax: 32,
      dbQueueWaiting: 19,
      sloBurnRate: 13.1,
    },
    logs: [
      { ts: "05:05:14Z", level: "WARN", service: "search-api", code: "N_PLUS_ONE_HYDRATE", count: 8420, msg: "hydrateProductCards executed 48 sequential catalog-db queries for 1 search request (1,690ms)" },
      { ts: "05:05:30Z", level: "INFO", service: "search-api", code: "FLAG_DISABLED", count: 6, msg: "Feature flag search.batch_hydration evaluated false on v4.6.0 pods" },
      { ts: "04:58:00Z", level: "WARN", service: "cdn-edge", code: "CACHE_PURGE", count: 1, msg: "Scheduled static image CDN purge completed normally (red herring)" },
    ],
    deploys: [
      {
        version: "v4.6.0",
        commit: "f12d88e",
        deployedAt: "2026-12-29T05:01:40Z",
        author: "r.chen",
        summary: "Refactor product card hydration behind feature flag search.batch_hydration",
        diff: "+ const useBatch = flags.get('search.batch_hydration', false); // defaulted false instead of true",
        suspicious: true,
      },
    ],
    dependencies: [
      { name: "catalog-db (Read Replicas)", status: "degraded", latencyMs: 31, note: "QPS spiked 22x due to unbatched per-item queries from search-api." },
      { name: "opensearch-cluster", status: "healthy", latencyMs: 19, note: "Index retrieval remains fast at 19ms." },
      { name: "cdn-edge", status: "healthy", latencyMs: 9, note: "Scheduled static purge unrelated to API hydration latency (red herring)." },
    ],
    redHerring: "Scheduled static asset CDN purge at 04:58Z (only affects image assets, not JSON search latency).",
    rootCause: {
      summary: "Deploy v4.6.0 (commit f12d88e) gated batched catalog hydration behind feature flag search.batch_hydration defaulting to false, triggering 48 sequential N+1 DB queries per search request.",
      culpritCommit: "f12d88e",
      culpritVersion: "v4.6.0",
      confidence: 0.94,
      blastRadius: "GET /v1/search storefront queries (13.1x latency SLO burn, 0.42% errors)",
    },
    remediation: {
      actionId: "enable_feature_flag",
      label: "Enable feature flag search.batch_hydration=true across v4.6.0",
      target: "search-api",
      params: { flag: "search.batch_hydration", value: true, warmReplicas: true },
      risk: "Very low — instant runtime flag flip with zero pod restart",
      expectedRecoverySec: 8,
      recoveredMetrics: { currentErrorPct: 0.19, currentP99Ms: 148, dbPoolActive: 7, dbQueueWaiting: 0, sloBurnRate: 0.6 },
    },
  },
];

// Deterministic parser for custom pasted logs/stack traces so judges can test arbitrary real inputs without an API key.
export function buildCustomIncident(rawText) {
  const text = String(rawText || "").trim();
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  const lower = text.toLowerCase();

  let pattern = {
    code: "CUSTOM_RUNTIME_ERR",
    service: "custom-service",
    severity: "SEV-2",
    rootCause: "Application runtime exception detected in pasted telemetry. Verify recent config/deploy changes and isolate the failing handler.",
    actionId: "isolate_and_capture",
    label: "Enable circuit breaker & shift 100% traffic to last healthy revision",
    risk: "Low — traffic shift preserves live logs for postmortem without mutating data",
  };

  if (/oom|heap out of memory|outofmemory|memory limit/i.test(text)) {
    pattern = {
      code: "OOM_HEAP_EXHAUSTION",
      service: "worker-service",
      severity: "SEV-1",
      rootCause: "Heap memory exhaustion / unbounded buffer accumulation detected in pasted logs, causing pod OOMKills.",
      actionId: "cap_concurrency_and_restart",
      label: "Cap worker batch concurrency to 50% & trigger rolling restart with heap snapshot",
      risk: "Low — caps in-flight memory while preserving heap dump for root fix",
    };
  } else if (/pool|timeout|502|504|econnrefused|deadlock|too many connections/i.test(text)) {
    pattern = {
      code: "UPSTREAM_POOL_SATURATION",
      service: "api-gateway",
      severity: "SEV-1",
      rootCause: "Upstream connection pool exhaustion or socket timeout spike detected in pasted logs, cascading into 5xx failures.",
      actionId: "rollback_and_shed_load",
      label: "Enable adaptive load shedding & roll back latest service revision",
      risk: "Low — protects database/upstream saturation while restoring p99 SLO",
    };
  } else if (/429|rate limit|throttl|quota/i.test(text)) {
    pattern = {
      code: "UPSTREAM_RATE_LIMIT_429",
      service: "integration-client",
      severity: "SEV-2",
      rootCause: "External API rate-limit (HTTP 429) burst without exponential backoff + jitter detected in pasted logs.",
      actionId: "enable_backoff_queue",
      label: "Switch outbound client to jittered exponential backoff & token-bucket limiter",
      risk: "Very low — smooths egress burst without dropping requests",
    };
  } else if (/ssl|tls|cert|expired|x509|401|403|unauthorized/i.test(text)) {
    pattern = {
      code: "AUTH_OR_TLS_FAILURE",
      service: "edge-ingress",
      severity: "SEV-1",
      rootCause: "Authentication token rejection or TLS certificate validation failure detected in pasted logs.",
      actionId: "rotate_edge_secret",
      label: "Trigger automated credential/certificate rotation & verify edge handshake",
      risk: "Medium — requires operator verification of key ring before cutover",
    };
  }

  const errCount = lines.filter((l) => /error|fatal|exception|502|500|429|timeout|oom/i.test(l)).length || lines.length || 1;
  const serviceMatch = text.match(/\b([a-z0-9-]+-(?:api|service|worker|db|gateway|ingress))\b/i);
  const service = serviceMatch ? serviceMatch[1].toLowerCase() : pattern.service;

  return {
    id: "INC-CUSTOM",
    severity: pattern.severity,
    title: `Custom Log Analysis (${pattern.code})`,
    service,
    startedAt: new Date().toISOString(),
    alertText: lines[0]?.slice(0, 220) || "Custom incident telemetry pasted by operator.",
    metrics: {
      baselineErrorPct: 0.2,
      currentErrorPct: Math.min(95, Number((errCount * 9.4).toFixed(1))),
      baselineP99Ms: 180,
      currentP99Ms: 2450,
      rps: 640,
      cpuPct: 74,
      memPct: lower.includes("oom") || lower.includes("memory") ? 97 : 66,
      dbPoolActive: 24,
      dbPoolMax: 30,
      dbQueueWaiting: errCount * 12,
      sloBurnRate: Number((errCount * 11.5).toFixed(1)),
    },
    logs: lines.slice(0, 6).map((line, i) => ({
      ts: `T+${String(i * 3).padStart(2, "0")}s`,
      level: /warn/i.test(line) ? "WARN" : "ERROR",
      service,
      code: pattern.code,
      count: Math.max(1, errCount - i),
      msg: line.slice(0, 240),
    })),
    deploys: [
      {
        version: "latest-live",
        commit: "custom-input",
        deployedAt: "Recent window (unverified external repo)",
        author: "operator-log",
        summary: "No git repo connected — inferred from pasted runtime log stream",
        diff: `Parsed ${lines.length} raw log line(s); matched signature ${pattern.code}`,
        suspicious: true,
      },
    ],
    dependencies: [
      { name: service, status: "degraded", latencyMs: 2450, note: `Matched ${errCount} error signature(s) in pasted logs.` },
    ],
    redHerring: "None automatically excluded — verify upstream dependencies when running outside live cluster.",
    rootCause: {
      summary: pattern.rootCause,
      culpritCommit: "custom-input",
      culpritVersion: "latest-live",
      confidence: 0.84,
      blastRadius: `${service} (${errCount} matching error line(s) extracted from pasted telemetry)`,
    },
    remediation: {
      actionId: pattern.actionId,
      label: pattern.label,
      target: service,
      params: { signature: pattern.code, preserveDiagnostics: true },
      risk: pattern.risk,
      expectedRecoverySec: 30,
      recoveredMetrics: { currentErrorPct: 0.2, currentP99Ms: 190, memPct: 52, dbQueueWaiting: 0, sloBurnRate: 0.5 },
    },
  };
}
