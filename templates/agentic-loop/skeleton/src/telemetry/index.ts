import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { register } from "import-in-the-middle/register-hooks.mjs";

// ── OpenTelemetry Setup ──────────────────────────────────────────────
//
// Starts traces and metrics. The SDK reads where they go, and under which
// name, from OpenTelemetry's standard variables: OTEL_EXPORTER_OTLP_ENDPOINT
// and OTEL_EXPORTER_OTLP_PROTOCOL for the collector, OTEL_SERVICE_NAME and
// OTEL_RESOURCE_ATTRIBUTES for the labels. The k8s-app-tenant chart sets all
// four. Without an endpoint, as on a laptop, traces go to the console and
// metrics nowhere.
//
// Only modules imported after initTelemetry() are instrumented — see
// index.ts.
//

/** How long the last export may hold up the exit when the collector is unreachable. */
const FLUSH_LIMIT_MS = 3_000;

let sdk: NodeSDK | undefined;

export function initTelemetry(): void {
  // Left alone, the SDK would send both to a collector on localhost, and the
  // exit would wait for one that is not there.
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) {
    process.env.OTEL_TRACES_EXPORTER ??= "console";
    process.env.OTEL_METRICS_EXPORTER ??= "none";
  }

  // This project is ES modules. Without these loader hooks the
  // instrumentations below see only what is loaded with require().
  register();

  sdk = new NodeSDK({
    serviceName: process.env.OTEL_SERVICE_NAME ?? "__PROJECT_NAME__",
    instrumentations: [
      getNodeAutoInstrumentations({
        "@opentelemetry/instrumentation-fs": { enabled: false },
      }),
    ],
  });

  sdk.start();
}

/**
 * Send what is still buffered, then stop. The server calls this once the
 * last request has finished or its time to finish is over, so the traces and
 * counts of those requests are in it. Never rejects and never waits longer than FLUSH_LIMIT_MS: a
 * collector that is down must not keep the process from exiting.
 */
export async function shutdownTelemetry(): Promise<void> {
  if (!sdk) return;
  const flushed = sdk.shutdown().catch((err: unknown) => {
    console.error("[telemetry] Last export failed:", err);
  });
  const limit = new Promise<void>((resolve) => setTimeout(resolve, FLUSH_LIMIT_MS));
  await Promise.race([flushed, limit]);
}
