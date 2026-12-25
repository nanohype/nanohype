# agentic-loop

Scaffolds a TypeScript agentic loop — the core pattern behind tool-calling AI agents — as an HTTP service you can deploy.

## What you get

- **Agent loop** (`src/agent.ts`): send a message to an LLM, detect tool-call requests, execute them through a typed registry, append results, repeat until done or an iteration limit is reached. Tool results are fenced as untrusted data before the model reads them.
- **HTTP interface** (`src/app.ts`): `POST /api/ask` runs the agent once; `/health` and `/readyz` answer the probes. It has no authentication of its own.
- **Terminal** (`src/cli.ts`): `npm run ask -- "…"` runs the same loop on one question.
- **Provider abstraction** (`src/providers/`): the `gateway` provider (the default) calls the Platform's ModelGateway with tool use and holds no model credential; a custom provider registers beside it.
- **Tool registry** (`src/tools/`): Zod-validated tool definitions with a registry that handles lookup and execution.
- **Telemetry** (`src/telemetry/`): OpenTelemetry traces and metrics, configured by the standard `OTEL_*` variables, with counts of requests, model calls and tokens.
- **Memory subsystem** (`src/memory/`, optional): conversation message store with token-aware truncation and context window assembly.
- **Eval suite** (`src/eval/`, optional): golden and adversarial cases run against a real model, one of them an instruction planted in a tool result.
- **Container image** (`Dockerfile`, optional): a workflow that builds it for arm64 and amd64 on a version tag, pushes it to ghcr.io, signs it and attests its SBOM.

## Variables

| Variable        | Type   | Default                                         | Description                                                              |
| --------------- | ------ | ----------------------------------------------- | ------------------------------------------------------------------------ |
| `ProjectName`   | string | _(required)_                                    | Kebab-case project name                                                  |
| `Description`   | string | `"An agentic loop powered by LLM tool-calling"` | Short project description                                                |
| `LlmProvider`   | string | `"gateway"`                                     | `gateway`, or a custom provider registered in `src/providers/`           |
| `PlatformName`  | string | `${ProjectName}`                                | Platform CR the agent deploys under; sets the gateway's default endpoint |
| `IncludeMemory` | bool   | `true`                                          | Include memory subsystem                                                 |
| `IncludeEval`   | bool   | `true`                                          | Include eval suite                                                       |
| `IncludeDocker` | bool   | `true`                                          | Include the Dockerfile and the workflow that publishes the image         |
| `MaxIterations` | int    | `10`                                            | Max tool-calling loop iterations                                         |

## Project layout

```text
<ProjectName>/
  src/
    index.ts                     # Entry point: telemetry first, then the server
    server.ts                    # Listens, and shuts down gracefully
    app.ts                       # HTTP interface: /api/ask, /health, /readyz
    cli.ts                       # One question from the terminal
    agent.ts                     # Core agentic loop
    guardrails.ts                # Fences untrusted text such as tool results
    providers/                   # LLM provider abstraction (Platform ModelGateway)
    tools/                       # Zod-validated tool definitions and registry
    telemetry/                   # OpenTelemetry setup
    memory/                      # Conversation store with token-aware truncation (conditional)
    eval/                        # Eval runner and its cases (conditional)
  .github/workflows/
    ci.yml                       # Lint, typecheck, build, test
    release.yml                  # Publishes the image on a version tag (conditional)
  Dockerfile                     # (conditional)
  package.json
  tsconfig.json
  README.md
```

## After scaffolding

```bash
npm install
npm run dev                              # serve on http://localhost:3000

# With MODEL_GATEWAY_ENDPOINT set to a gateway you can reach:
npm run ask -- "What is 144 / 12?"       # one question from the terminal
npm run eval                             # the eval cases (if included)
```

## Adding tools

1. Create a new file in `src/tools/` (use `example.ts` as a reference).
2. Define your input schema with Zod.
3. Export a `Tool` object with `name`, `description`, `inputSchema`, and `execute`.
4. Register it in `src/tools/index.ts`.

## Pairs with

- [k8s-app-tenant](../k8s-app-tenant/) -- run it on a nanohype cluster as a Platform tenant (`Port=3000`, `AppMetric=http`, `PlatformName` equal to its `AppName`)
- [mcp-server-ts](../mcp-server-ts/) -- expose your tools as an MCP server
- [eval-harness](../eval-harness/) -- extended evaluation framework
- [rag-pipeline](../rag-pipeline/) -- add retrieval-augmented generation to your agent

## Nests inside

- [monorepo](../monorepo/)
