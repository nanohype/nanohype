import { beforeEach, describe, expect, it, vi } from "vitest";
import { runAgent } from "../agent.js";
import { app, markReady } from "../app.js";

vi.mock("../agent.js", () => ({ runAgent: vi.fn() }));

const agent = vi.mocked(runAgent);

function ask(body: string) {
  return app.request("/api/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
  });
}

beforeEach(() => {
  agent.mockReset();
});

describe("the probes", () => {
  it("reports the process as up", async () => {
    const res = await app.request("/health");

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ status: "ok" });
  });

  it("reports ready only once the server listens", async () => {
    expect((await app.request("/readyz")).status).toBe(503);

    markReady();

    expect((await app.request("/readyz")).status).toBe(200);
  });
});

describe("POST /api/ask", () => {
  it("runs the agent and returns its answer without the conversation behind it", async () => {
    agent.mockResolvedValue({
      response: "12",
      finished: true,
      toolCallLog: ["calculator"],
      iterations: 2,
      messages: [{ role: "user", content: "internal" }],
    });

    const res = await ask(JSON.stringify({ input: "  What is 144 / 12?  " }));

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      response: "12",
      finished: true,
      toolCalls: ["calculator"],
      iterations: 2,
    });
    expect(agent).toHaveBeenCalledExactlyOnceWith("What is 144 / 12?");
  });

  it.each([
    ["no JSON", "hello"],
    ["no input", "{}"],
    ["an empty input", JSON.stringify({ input: "   " })],
    ["an input that is too long", JSON.stringify({ input: "a".repeat(20_001) })],
  ])("refuses a body with %s and runs nothing", async (_what, body) => {
    const res = await ask(body);

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ error: { code: "INVALID_REQUEST" } });
    expect(agent).not.toHaveBeenCalled();
  });

  it("refuses a body it would have to read forever", async () => {
    const res = await ask(JSON.stringify({ input: "a".repeat(200_000) }));

    expect(res.status).toBe(413);
    expect(agent).not.toHaveBeenCalled();
  });

  it("reports a failed model call without passing its details on", async () => {
    agent.mockRejectedValue(new Error("403 from arn:aws:bedrock"));

    const res = await ask(JSON.stringify({ input: "Hello" }));

    expect(res.status).toBe(502);
    const body = await res.text();
    expect(body).toContain("MODEL_UNAVAILABLE");
    expect(body).not.toContain("arn:aws");
  });
});
