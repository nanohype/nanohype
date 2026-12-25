/**
 * Tests for the requests the Pinecone provider sends.
 *
 * The provider hands its arguments to an SDK that decides what goes on the
 * wire, and the SDK's types accept a call it then serializes without the
 * argument: an id list passed bare rather than as `{ ids }` type-checks, and
 * the ids never leave the process. So the provider runs the real SDK here
 * over an in-process `fetch`, and each test reads the request body.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import "../providers/pinecone.js";
import { getProvider } from "../providers/registry.js";
import type { VectorStoreProvider } from "../providers/types.js";

const INDEX_HOST = "https://probe.svc.pinecone.test";

interface SentRequest {
  path: string;
  body: Record<string, unknown>;
}

let sent: SentRequest[];

/** Answers the SDK's index lookup, then records and answers data-plane calls. */
function answer(path: string): Record<string, unknown> {
  switch (path) {
    case "/indexes/probe":
      return {
        name: "probe",
        metric: "cosine",
        dimension: 3,
        vector_type: "dense",
        host: INDEX_HOST,
        deletion_protection: "disabled",
        status: { ready: true, state: "Ready" },
        spec: { serverless: { cloud: "aws", region: "us-east-1" } },
      };
    case "/query":
      return {
        namespace: "docs",
        matches: [{ id: "a", score: 0.9, metadata: { content: "hello", kind: "x" } }],
      };
    case "/describe_index_stats":
      return { dimension: 3, totalVectorCount: 9, namespaces: { docs: { vectorCount: 7 } } };
    default:
      return {};
  }
}

beforeEach(() => {
  sent = [];
  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
    const request = new Request(input, init);
    const { pathname } = new URL(request.url);
    const text = await request.text();
    if (pathname !== "/indexes/probe") {
      sent.push({ path: pathname, body: text ? JSON.parse(text) : {} });
    }
    return Response.json(answer(pathname));
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

async function createStore(config: Record<string, unknown> = {}): Promise<VectorStoreProvider> {
  const store = getProvider("pinecone");
  await store.init({ apiKey: "test-key", index: "probe", namespace: "docs", ...config });
  return store;
}

describe("pinecone provider requests", () => {
  it("deletes exactly the ids it is given", async () => {
    const store = await createStore();
    await store.delete(["a", "b"]);
    expect(sent).toEqual([
      { path: "/vectors/delete", body: { ids: ["a", "b"], namespace: "docs" } },
    ]);
  });

  it("sends nothing for an empty id list", async () => {
    const store = await createStore();
    await store.delete([]);
    expect(sent).toEqual([]);
  });

  it("upserts in batches of 100, carrying content in the metadata", async () => {
    const store = await createStore();
    await store.upsert(
      Array.from({ length: 150 }, (_, i) => ({
        id: `doc-${i}`,
        content: "hello",
        embedding: [1, 0, 0],
        metadata: { kind: "x" },
      })),
    );
    expect(sent.map((r) => (r.body.vectors as unknown[]).length)).toEqual([100, 50]);
    expect(sent[0].body.namespace).toBe("docs");
    expect((sent[0].body.vectors as unknown[])[0]).toEqual({
      id: "doc-0",
      values: [1, 0, 0],
      metadata: { content: "hello", kind: "x" },
    });
  });

  it("queries with the compiled filter and lifts content out of the metadata", async () => {
    const store = await createStore();
    const results = await store.query([1, 0, 0], 3, { field: "kind", op: "eq", value: "x" });
    expect(sent[0].path).toBe("/query");
    expect(sent[0].body).toMatchObject({
      vector: [1, 0, 0],
      topK: 3,
      namespace: "docs",
      includeMetadata: true,
      filter: { kind: { $eq: "x" } },
    });
    expect(results).toEqual([{ id: "a", content: "hello", score: 0.9, metadata: { kind: "x" } }]);
  });

  it("counts the configured namespace, or the whole index without one", async () => {
    vi.stubEnv("PINECONE_NAMESPACE", "");
    expect(await (await createStore()).count()).toBe(7);
    expect(await (await createStore({ namespace: "" })).count()).toBe(9);
    vi.unstubAllEnvs();
  });
});
