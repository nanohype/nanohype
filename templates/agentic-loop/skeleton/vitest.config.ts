import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globals: true,
    // The sources only: a build leaves a compiled copy of every suite in dist/.
    include: ["src/**/*.test.ts"],
    env: { LOG_LEVEL: "error" },
    coverage: {
      enabled: true,
      provider: "v8",
      reporter: ["text", "html"],
      include: ["src/**/*.ts"],
      // Gate the loop, the HTTP interface, the fence around tool results, the
      // tool/provider registries, the example tool and the circuit breaker.
      // Out of the denominator: index.ts, server.ts, cli.ts and bootstrap.ts,
      // which start a process and end it; eval/runner.ts, which drives a live
      // provider; the logger, which reads LOG_LEVEL at import and writes to
      // stdout; metrics.ts, whose body is OTel instrument declarations with no
      // logic of its own; and tokens.ts, which loads a multi-megabyte BPE rank
      // table. The gateway provider stays in: its suite runs it against an
      // in-process HTTP server.
      // Swept in by those patterns without needing to be: eval/assertions.ts,
      // src/memory/** and providers/mock.ts, all offline pure code.
      exclude: [
        "src/**/*.test.ts",
        "src/**/__tests__/**",
        "src/bootstrap.ts",
        "src/cli.ts",
        "src/logger.ts",
        "src/metrics.ts",
        "src/server.ts",
        "src/tokens.ts",
        "src/eval/**",
        "src/memory/**",
        "src/providers/mock.ts",
        "src/**/index.ts",
        "src/**/types.ts",
      ],
      // The floor published in nanohype/standards/testing-rubric.json. A
      // scaffolded project starts held to the same bar it will be graded
      // against; raise these as the suite grows, never lower them.
      thresholds: {
        lines: 75,
        functions: 75,
        statements: 75,
        branches: 60,
        // The same rubric asks for all of a file the agent's safety rests on.
        "src/guardrails.ts": { lines: 100, functions: 100, statements: 100, branches: 100 },
      },
    },
  },
});
