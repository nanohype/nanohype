import { serve } from "@hono/node-server";
import { app } from "./app.js";
import type { Config } from "./config.js";
import { markReady } from "./routes/readiness.js";
import { shutdownTelemetry } from "./telemetry/index.js";

// ── Server ───────────────────────────────────────────────────────────
//
// Starts the HTTP server and marks the readiness probe healthy once it
// listens. index.ts loads this file after telemetry has started.
//

/** How long requests in flight get to finish before the process exits anyway. */
const DRAIN_LIMIT_MS = 10_000;

export function startServer(config: Config): void {
  const server = serve({ fetch: app.fetch, port: config.PORT }, (info) => {
    console.log(`__PROJECT_NAME__ listening on http://localhost:${info.port}`);
    markReady();
  });

  // ── Graceful Shutdown ─────────────────────────────────────────────
  //
  // On SIGTERM / SIGINT, in this order: stop accepting connections, let
  // the requests in flight finish, send the telemetry they left behind,
  // exit. Keep this the only signal handler that ends the process: another
  // one that exits on its own cuts off the requests this one waits for.
  //
  // A server that hasn't closed after 10 seconds is ended by force, which
  // prevents zombie pods in k8s.
  //

  const shutdown = (signal: string) => {
    console.log(`${signal} received, shutting down...`);
    const forced = setTimeout(() => {
      console.error("Forced shutdown");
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
