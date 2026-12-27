# Quick Start

A template catalog for AI-focused projects. Each template produces a production-ready project skeleton — not boilerplate, but real implementations with provider registries, error handling, tests, and operational tooling. Templates compose into multi-service stacks via composites.

---

## Find your template

### By problem

| You need...                   | Start with                                                | Add modules                                |
| ----------------------------- | --------------------------------------------------------- | ------------------------------------------ |
| An AI agent                   | `agentic-loop`                                            | `eval-harness`, `mcp-server-ts`            |
| Document search / RAG         | `rag-pipeline`                                            | `module-vector-store`, `module-storage-ts` |
| An HTTP API                   | `ts-service`                                              | `module-auth-ts`, `module-database-ts`     |
| A Go HTTP API                 | `go-service`                                              | — (auth + db built in)                     |
| A background worker           | `worker-service`                                          | `module-queue-ts`, `module-database-ts`    |
| A CLI tool                    | `go-cli`                                                  | `eval-harness`                             |
| A full-stack AI app           | Composite: `ai-web-app` or `ai-chatbot`                   | —                                          |
| A production platform         | Composite: `production-api`                               | —                                          |
| Multi-agent coordination      | `a2a-agent`                                               | `agentic-loop`, `mcp-server-ts`            |
| AI safety / content filtering | `guardrails`                                              | `agentic-loop`                             |
| A Chrome extension with AI    | `chrome-ext`                                              | `mcp-server-ts`                            |
| A VS Code extension           | `vscode-ext`                                              | `mcp-server-ts`, `prompt-library`          |
| To deploy something           | `k8s-deploy`, or `k8s-app-tenant` for a Platform tenant    | —                                          |

### Not sure?

Browse the [full catalog](catalog.md) for decision matrices by project need, project type, and technical requirement. See the [composites section](#scaffold-a-composite) below for pre-configured multi-template stacks.

---

## Scaffold a template

```bash
npx nanohype scaffold <template> --var ProjectName=my-project
```

For example, to scaffold an autonomous AI agent:

```bash
npx nanohype scaffold agentic-loop --var ProjectName=my-agent
cd my-agent
npm install   # or pnpm install — check package.json for the project's package manager
npm run dev
```

Every template declares its variables in `template.yaml`. Pass them with `--var Key=value`. Variables with defaults can be omitted — the scaffolder fills them in. It warns about a variable the template does not have.

To browse all available templates:

```bash
npx nanohype list
```

### Use a fixed version

The catalog changes over time, so each run prints the commit it read:

```text
52 files written to /home/you/my-agent
  Catalog version: 985a2ae7ef4de2bc9341e9fd9bdd97b7d8ce7a38 (pass it to --ref to get it again)
```

Pass that commit to `--ref` and you get the same templates again, even after one of them has changed or left the catalog:

```bash
npx nanohype scaffold agentic-loop --ref 985a2ae --var ProjectName=my-agent
```

`--ref` also takes a tag or a branch, and works with composites and `list`. Without it, you get the current `main`.

### Scaffold into a folder you already have

`-o <dir>` names the folder to write to. If a file there would be replaced with different content, the scaffolder lists it and writes nothing. Choose another folder, or add `--force` to replace the listed files. Your other files stay as they are either way.

---

## Scaffold a composite

Composites combine multiple templates into a single project. They handle nesting, variable flow, and conditional inclusion.

```bash
npx nanohype scaffold --composite ai-chatbot --var ProjectName=my-bot
```

This scaffolds the `ai-chatbot` composite, which assembles a `monorepo` holding an `agentic-loop`, `ts-service`, `module-auth-ts`, `eval-harness`, and `k8s-app-tenant` into a ready-to-run stack. `k8s-app-tenant` is the Platform tenant chart: its ModelGateway is the agent's model path.

Available composites:

| Composite               | What it assembles                                                         |
| ----------------------- | ------------------------------------------------------------------------- |
| `proof-of-concept`      | Agent + evals + tenant chart — fastest path to a working prototype        |
| `ai-chatbot`            | Agent + service + auth + evals + tenant chart                             |
| `ai-web-app`            | Next.js + RAG + auth + database + observability + tenant chart            |
| `document-intelligence` | RAG + storage + database + tenant chart                                   |
| `production-api`        | Service + auth + database + cache + rate limiting + queue + observability |
| `enterprise-ai`         | Agents + RAG + guardrails + evals + tenant chart                          |
| `cost-optimized-ai`     | LLM gateway + semantic cache + cost monitoring + tenant chart             |
| `ai-platform`           | Service + gateway + vectors + auth + billing + monitoring + tenant chart  |
| `agent-team`            | Orchestrator + specialized agents + MCP tools + evals + tenant chart      |

See the full list in `composites/` or run `npx nanohype list --composites`.

---

## What you get

Every scaffolded project includes:

- **Bootstrap validation** — catches incomplete scaffolding (missing variable substitutions, unresolved placeholders)
- **Startup config validation** — Zod schemas that fail fast on missing or malformed environment variables (TypeScript templates; Go and Python templates use their own validation patterns)
- **`.env.example`** — documents every environment variable the project needs
- **Structured JSON logging** — production-ready from the start
- **Graceful shutdown handlers** — clean teardown on SIGTERM/SIGINT
- **Tests** — registry validation, business logic, error paths
- **Architecture docs in README** — explains what the project does and how it works

---

## Next steps

- [Full template catalog](catalog.md) — decision matrices, composition map, module layering guide
- [Template contract](spec/template-contract.md) — the formal schema for `template.yaml`
- [Composite contract](spec/composite-contract.md) — multi-template stack manifests
- [Authoring guide](authoring-guide.md) — practical walkthrough for creating new templates
- [SDK reference](../sdk/README.md) — programmatic template discovery, validation, and rendering
- [Consumer implementation guide](spec/consumer-guide.md) — scaffolding algorithm, composite orchestration, catalog integration
