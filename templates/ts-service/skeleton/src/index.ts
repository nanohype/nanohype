import { validateBootstrap } from "./bootstrap.js";
import { loadConfig } from "./config.js";
import { initTelemetry } from "./telemetry/index.js";

// ── Bootstrap ────────────────────────────────────────────────────────
//
// 1. Validate that all scaffolding placeholders have been replaced.
// 2. Validate configuration (exits on invalid env vars).
// 3. Start OpenTelemetry.
// 4. Load the server, by dynamic import, and start it.
//
// The order of 3 and 4 is what makes the service visible. OpenTelemetry
// instruments a module while that module loads, and src/metrics.ts takes
// its meter when it loads. A static import of the server would run before
// the first line of this file: the service would answer every request and
// send no trace and no request metric, with no error to say so.
//

validateBootstrap();

const config = loadConfig();

initTelemetry();

const { startServer } = await import("./server.js");

startServer(config);
