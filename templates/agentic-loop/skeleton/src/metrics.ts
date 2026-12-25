import { metrics } from "@opentelemetry/api";

// ── Agent Metrics ──────────────────────────────────────────────────
//
// OTel counters and histograms. The http_ ones are the request rate,
// errors and latency the k8s-app-tenant chart's dashboard reads
// (AppMetric: http); the llm_ ones count model calls, their latency and
// the tokens they used. src/telemetry sends them; without it, as under
// `npm run ask`, they do nothing.
//

const meter = metrics.getMeter("__PROJECT_NAME__");

/** Total HTTP requests, labeled by method, path, and status code. */
export const httpRequestTotal = meter.createCounter("http_requests_total", {
  description: "Total number of HTTP requests received",
});

/** HTTP request duration in seconds, labeled by method, path, and status. */
export const httpRequestDuration = meter.createHistogram("http_request_duration_seconds", {
  description: "HTTP request latency in seconds",
  unit: "s",
});

/** Total HTTP responses with a server-error (5xx) status — the "errors" of RED. */
export const httpErrorsTotal = meter.createCounter("http_errors_total", {
  description: "Total number of HTTP responses with a 5xx status",
});

/** Total LLM requests, labeled by provider and model. */
export const llmRequestTotal = meter.createCounter("llm_request_total", {
  description: "Total number of LLM API requests",
});

/** LLM request duration in seconds, labeled by provider. */
export const llmRequestDuration = meter.createHistogram("llm_request_duration_seconds", {
  description: "LLM API request latency in seconds",
  unit: "s",
});

/** Token usage counter, labeled by provider and direction (input/output). */
export const llmTokenUsage = meter.createCounter("llm_token_usage", {
  description: "LLM token usage by provider and direction",
});
