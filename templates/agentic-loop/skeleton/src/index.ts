import { validateBootstrap } from "./bootstrap.js";
import { initTelemetry } from "./telemetry/index.js";

// ── Bootstrap ────────────────────────────────────────────────────────
//
// 1. Validate that all scaffolding placeholders have been replaced.
// 2. Start OpenTelemetry.
// 3. Load the server, by dynamic import, and start it.
//
// The order of 2 and 3 is what makes the agent visible. OpenTelemetry
// instruments a module while that module loads, and src/metrics.ts takes
// its meter when it loads. A static import of the server would run before
// the first line of this file: the agent would answer every question and
// send no trace and no metric, with no error to say so.
//

validateBootstrap();

initTelemetry();

const { startServer } = await import("./server.js");

startServer();
