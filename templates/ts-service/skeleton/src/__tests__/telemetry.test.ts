import { type ChildProcess, spawn } from "node:child_process";
import { once } from "node:events";
import { createServer, request, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { setTimeout as sleep } from "node:timers/promises";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

// ── Telemetry, end to end ───────────────────────────────────────────
//
// Starts the service as a process of its own, the way `npm run dev` does,
// with a stand-in for the OTLP collector, and reads what arrives there.
// Whether a request is traced depends on the order modules load in, so a
// test that imports the app cannot see it: a service that sends nothing
// passes every other suite here.

interface Received {
  spans: string[];
  metrics: string[];
}

const received: Received = { spans: [], metrics: [] };
let collector: Server;
let service: ChildProcess;
let output = "";
let slowStatus: number | undefined;
let exitCode: number | null;
let exitDelayMs: number;

async function listen(server: Server): Promise<number> {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return (server.address() as AddressInfo).port;
}

/** A port nothing listens on: the service's config refuses port 0. */
async function freePort(): Promise<number> {
  const probe = createServer();
  const port = await listen(probe);
  probe.close();
  await once(probe, "close");
  return port;
}

/** The parts of an OTLP/JSON body these tests read. */
function record(url: string | undefined, body: string): void {
  const data = JSON.parse(body);
  for (const resource of data.resourceSpans ?? []) {
    for (const scope of resource.scopeSpans) {
      for (const span of scope.spans) received.spans.push(span.traceId);
    }
  }
  for (const resource of data.resourceMetrics ?? []) {
    for (const scope of resource.scopeMetrics) {
      for (const metric of scope.metrics) received.metrics.push(metric.name);
    }
  }
  expect(url).toMatch(/^\/v1\/(traces|metrics)$/);
}

async function ready(url: string): Promise<void> {
  for (let attempt = 0; attempt < 100; attempt++) {
    const status = await fetch(url).then(
      (res) => res.status,
      () => 0,
    );
    if (status === 200) return;
    if (service.exitCode !== null) break;
    await sleep(100);
  }
  throw new Error(`The service did not become ready:\n${output}`);
}

/** The logged fields of the one request to `path`. */
function logLine(path: string): Record<string, unknown> {
  const line = output.split("\n").find((l) => l.startsWith("{") && JSON.parse(l).path === path);
  if (!line) throw new Error(`No log line for ${path}:\n${output}`);
  return JSON.parse(line);
}

beforeAll(async () => {
  collector = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      record(req.url, Buffer.concat(chunks).toString());
      res.writeHead(200, { "Content-Type": "application/json" }).end("{}");
    });
  });
  const collectorPort = await listen(collector);
  const port = await freePort();

  service = spawn(process.execPath, ["--import", "tsx", "src/index.ts"], {
    env: {
      ...process.env,
      NODE_ENV: "production",
      PORT: String(port),
      OTEL_EXPORTER_OTLP_ENDPOINT: `http://127.0.0.1:${collectorPort}`,
      OTEL_EXPORTER_OTLP_PROTOCOL: "http/json",
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  service.stdout?.on("data", (chunk) => {
    output += chunk;
  });
  service.stderr?.on("data", (chunk) => {
    output += chunk;
  });
  await ready(`http://127.0.0.1:${port}/readyz`);
  await fetch(`http://127.0.0.1:${port}/health`);

  // A request that is open when the service is told to stop: half of its
  // body is sent before the signal, the rest after it.
  const body = JSON.stringify({ name: "Sent while stopping" });
  const open = request({
    port,
    host: "127.0.0.1",
    path: "/api/items",
    method: "POST",
    headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) },
  });
  const answered = once(open, "response");
  open.write(body.slice(0, 10));
  await sleep(300);
  const exited = once(service, "exit");
  service.kill("SIGTERM");
  await sleep(300);
  open.end(body.slice(10));

  const [res] = await answered;
  slowStatus = res.statusCode;
  res.resume();
  const answeredAt = performance.now();
  [exitCode] = await exited;
  exitDelayMs = performance.now() - answeredAt;
}, 60_000);

afterAll(() => {
  service?.kill("SIGKILL");
  collector?.close();
});

describe("a running service", () => {
  it("answers a request that was open when it was told to stop, then exits", () => {
    expect(slowStatus).toBe(201);
    expect(exitCode).toBe(0);
  });

  // The request above came over a connection its client keeps for the next
  // one, as a load balancer does. Node holds such a connection for 5 seconds.
  it("does not wait for a client that keeps its connection", () => {
    expect(exitDelayMs).toBeLessThan(4_000);
  });

  it("sends its request metrics", () => {
    expect(received.metrics).toContain("http_requests_total");
    expect(received.metrics).toContain("http_request_duration_seconds");
  });

  it("sends a trace of each request and logs its id, the last request included", () => {
    expect(received.spans).toContain(logLine("/health").trace_id);
    expect(received.spans).toContain(logLine("/api/items").trace_id);
  });
});
