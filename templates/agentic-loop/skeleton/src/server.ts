import { serve } from "@hono/node-server";
import { app, markReady } from "./app.js";
import { logger } from "./logger.js";
import { shutdownTelemetry } from "./telemetry/index.js";

// ── Server ───────────────────────────────────────────────────────────
//
// Starts the HTTP server and marks the readiness probe healthy once it
// listens. index.ts loads this file after telemetry has started.
//

/**
 * How long runs in flight get to finish before the process exits anyway. A
 * run is several model calls, so this takes most of the 30 seconds the
 * k8s-app-tenant chart gives the pod.
 */
const DRAIN_LIMIT_MS = 25_000;

/** The port PORT names, 3000 when unset. The process ends on anything else. */
function port(): number {
  const value = Number(process.env.PORT || 3000);
  if (!Number.isInteger(value) || value < 1 || value > 65535) {
    logger.error("server.invalid_port", { port: process.env.PORT });
    process.exit(1);
  }
  return value;
}

export function startServer(): void {
  const server = serve({ fetch: app.fetch, port: port() }, (info) => {
    logger.info("server.listening", { port: info.port });
    markReady();
  });

  // ── Graceful Shutdown ─────────────────────────────────────────────
  //
  // On SIGTERM / SIGINT, in this order: stop accepting connections, let
  // the runs in flight finish, send the telemetry they left behind, exit.
  // Keep this the only signal handler that ends the process: another one
  // that exits on its own cuts off the runs this one waits for.
  //

  const shutdown = (signal: string) => {
    logger.info("server.stopping", { signal });
    const forced = setTimeout(() => {
      logger.error("server.forced_shutdown", { afterMs: DRAIN_LIMIT_MS });
      process.exit(1);
    }, DRAIN_LIMIT_MS);
    server.close(async () => {
      clearTimeout(forced);
      await shutdownTelemetry();
      process.exit(0);
    });
  };

  process.once("SIGTERM", () => shutdown("SIGTERM"));
  process.once("SIGINT", () => shutdown("SIGINT"));
}
