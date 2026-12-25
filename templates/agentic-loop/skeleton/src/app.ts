import { type Context, Hono, type Next } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import { runAgent } from "./agent.js";
import { logger } from "./logger.js";
import { httpErrorsTotal, httpRequestDuration, httpRequestTotal } from "./metrics.js";

// ── HTTP interface ───────────────────────────────────────────────────
//
//   POST /api/ask   {"input": "What is 144 / 12?"} runs the agent once
//   GET  /health    the process is up
//   GET  /readyz    it can take a request
//
// A request is one run, and nothing is kept between two of them.
//
// The endpoint asks nobody who they are. In a cluster the chart's network
// policy decides who reaches it; whoever does can spend the Platform's
// model budget, so put authentication in front before an Ingress does.
//

/** The longest question a request may carry, in characters. */
const MAX_INPUT_CHARS = 20_000;

const askSchema = z.object({ input: z.string().trim().min(1).max(MAX_INPUT_CHARS) });

let ready = false;

/** Called once the server listens: from then on /readyz answers 200. */
export function markReady(): void {
  ready = true;
}

function refusal(code: string, message: string) {
  return { error: { code, message } };
}

/** Counts and times every request, under the names the tenant chart's dashboard reads. */
async function record(c: Context, next: Next): Promise<void> {
  const start = performance.now();
  await next();
  const seconds = (performance.now() - start) / 1000;
  const labels = { method: c.req.method, path: c.req.path, status: String(c.res.status) };

  httpRequestTotal.add(1, labels);
  httpRequestDuration.record(seconds, labels);
  if (c.res.status >= 500) httpErrorsTotal.add(1, labels);
  logger.info("http.request", { ...labels, durationMs: Math.round(seconds * 1000) });
}

export const app = new Hono();

app.get("/health", (c) => c.json({ status: "ok", service: "__PROJECT_NAME__" }));

app.get("/readyz", (c) =>
  ready ? c.json({ status: "ready" }) : c.json({ status: "not_ready" }, 503),
);

app.post(
  "/api/ask",
  record,
  bodyLimit({
    maxSize: 128 * 1024,
    onError: (c) => c.json(refusal("TOO_LARGE", "The request body is too large"), 413),
  }),
  async (c) => {
    const parsed = askSchema.safeParse(await c.req.json().catch(() => undefined));
    if (!parsed.success) {
      const message = `Send {"input": "<question>"}, 1 to ${MAX_INPUT_CHARS} characters long`;
      return c.json(refusal("INVALID_REQUEST", message), 400);
    }

    try {
      const { response, finished, toolCallLog, iterations } = await runAgent(parsed.data.input);
      return c.json({ response, finished, toolCalls: toolCallLog, iterations });
    } catch (err) {
      // A tool that fails is answered inside the loop, so what arrives here
      // is the model path. The caller learns that much; the log has the rest.
      logger.error("agent.failed", { error: err instanceof Error ? err.message : String(err) });
      return c.json(refusal("MODEL_UNAVAILABLE", "The model did not answer"), 502);
    }
  },
);
