import { Pinecone } from "@pinecone-database/pinecone";
import { compileFilter } from "../filters/compiler.js";
import type { FilterExpression } from "../filters/types.js";
import { batchChunk, withRetry, withTimeout } from "../helpers.js";
import type { SearchResult, VectorDocument, VectorStoreConfig } from "../types.js";
import { registerProvider } from "./registry.js";
import type { VectorStoreProvider } from "./types.js";

// -- Pinecone Provider ---------------------------------------------------
//
// Pinecone SDK-based provider. Handles index connection, batched upserts
// (100 vectors per batch to stay under Pinecone limits), and query with
// metadata filtering via the Pinecone filter compiler target.
//
// The SDK does not expose a per-call AbortSignal, so every operation is
// wrapped in withTimeout() to bound its wall-clock time, matching the
// AbortSignal.timeout discipline the qdrant provider applies to fetch.
//

interface PineconeConfig extends VectorStoreConfig {
  /** Pinecone API key. */
  apiKey?: string;
  /** Pinecone index name. */
  index?: string;
  /** Optional namespace within the index. */
  namespace?: string;
  /** Per-call timeout in milliseconds. Default: 30000. */
  timeoutMillis?: number;
}

/** Pinecone limits upserts to 100 vectors per request. */
const PINECONE_BATCH_SIZE = 100;

class PineconeProvider implements VectorStoreProvider {
  readonly name = "pinecone";
  private client: Pinecone | null = null;
  private index: ReturnType<Pinecone["index"]> | null = null;
  private namespace: string | undefined;
  private timeoutMillis = 30_000;

  async init(config: PineconeConfig): Promise<void> {
    const apiKey = (config.apiKey as string) || process.env.PINECONE_API_KEY;
    if (!apiKey) {
      throw new Error("Pinecone provider requires apiKey config or PINECONE_API_KEY env var");
    }

    const indexName = (config.index as string) || process.env.PINECONE_INDEX;
    if (!indexName) {
      throw new Error("Pinecone provider requires index config or PINECONE_INDEX env var");
    }

    this.namespace = (config.namespace as string) || process.env.PINECONE_NAMESPACE;
    this.timeoutMillis =
      (config.timeoutMillis as number) || Number(process.env.PINECONE_TIMEOUT_MS) || 30_000;
    this.client = new Pinecone({ apiKey });
    this.index = this.client.index(indexName);
  }

  async upsert(documents: VectorDocument[]): Promise<void> {
    if (!this.index) throw new Error("Provider not initialized");

    const vectors = documents.map((doc) => ({
      id: doc.id,
      values: doc.embedding,
      metadata: {
        content: doc.content,
        ...doc.metadata,
      },
    }));

    const batches = batchChunk(vectors, PINECONE_BATCH_SIZE);
    const ns = this.getNamespace();

    for (const batch of batches) {
      await withRetry(async () => {
        await withTimeout(
          () => ns.upsert({ records: batch }),
          this.timeoutMillis,
          "Pinecone upsert",
        );
      });
    }
  }

  async query(
    embedding: number[],
    topK: number,
    filter?: FilterExpression,
  ): Promise<SearchResult[]> {
    if (!this.index) throw new Error("Provider not initialized");

    const queryOptions: Record<string, unknown> = {
      vector: embedding,
      topK,
      includeMetadata: true,
    };

    if (filter) {
      queryOptions.filter = compileFilter(filter, "pinecone");
    }

    const ns = this.getNamespace();
    const response = await withRetry(async () => {
      return withTimeout(
        () => ns.query(queryOptions as Parameters<typeof ns.query>[0]),
        this.timeoutMillis,
        "Pinecone query",
      );
    });

    return (response.matches || []).map((match) => {
      const metadata = (match.metadata || {}) as Record<string, unknown>;
      const { content, ...rest } = metadata;
      return {
        id: match.id,
        content: (content as string) || "",
        score: match.score ?? 0,
        metadata: rest,
      };
    });
  }

  async delete(ids: string[]): Promise<void> {
    if (!this.index) throw new Error("Provider not initialized");
    // The SDK rejects an empty id list; the other providers treat it as a no-op.
    if (!ids.length) return;

    const ns = this.getNamespace();
    await withRetry(async () => {
      await withTimeout(() => ns.deleteMany({ ids }), this.timeoutMillis, "Pinecone delete");
    });
  }

  async count(): Promise<number> {
    if (!this.index) throw new Error("Provider not initialized");

    const index = this.index;
    const stats = await withTimeout(
      () => index.describeIndexStats(),
      this.timeoutMillis,
      "Pinecone describeIndexStats",
    );
    if (this.namespace && stats.namespaces) {
      return stats.namespaces[this.namespace]?.recordCount ?? 0;
    }
    return stats.totalRecordCount ?? 0;
  }

  async close(): Promise<void> {
    this.client = null;
    this.index = null;
  }

  // ── Helpers ──────────────────────────────────────────────────────

  private getNamespace() {
    if (!this.index) throw new Error("Provider not initialized");
    return this.namespace ? this.index.namespace(this.namespace) : this.index.namespace("");
  }
}

// Self-register
registerProvider("pinecone", () => new PineconeProvider());
