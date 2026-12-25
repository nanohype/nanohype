# __PROJECT_NAME__

__DESCRIPTION__

## Quick start

```bash
npm install
npm run dev        # serve on http://localhost:3000 and restart on a change
```

`GET /health` answers right away. A question needs a model, so it needs the Platform's ModelGateway. From a laptop, forward it to this machine and name it:

```bash
kubectl -n tenants-__PLATFORM_NAME__ port-forward svc/__PLATFORM_NAME__-gateway 8080:8080
export MODEL_GATEWAY_ENDPOINT=http://localhost:8080

npm run ask -- "What is 144 / 12?"        # one question, without the server
npm run eval                              # the eval cases, if you included them
```

`dev`, `ask`, `eval` and `start` also read a `.env` file, if there is one; `.env.example` lists what it can hold. A variable the shell sets wins over the file.

The Kubernetes API server authorizes the forward as the user who opens it (`create` on `pods/portforward` in the Platform's namespace).

| Command              | What it does                                        |
| -------------------- | --------------------------------------------------- |
| `npm run dev`        | Serve, and restart on a change                      |
| `npm run ask -- "…"` | Run the agent once from the terminal                |
| `npm run eval`       | Run every case in `src/eval/cases/` on a real model |
| `npm test`           | Unit tests with coverage; needs no model            |
| `npm run build`      | Compile to `dist/`                                  |
| `npm start`          | Serve from `dist/`                                  |

## HTTP interface

| Endpoint        | Answers                                 |
| --------------- | --------------------------------------- |
| `POST /api/ask` | Runs the agent once on `{"input": "…"}` |
| `GET /health`   | 200 while the process is up             |
| `GET /readyz`   | 200 once it can take a request          |

```bash
curl -s localhost:3000/api/ask -H 'Content-Type: application/json' -d '{"input": "What is 144 / 12?"}'
# {"response":"144 / 12 is 12.","finished":true,"toolCalls":["calculator"],"iterations":2}
```

`finished` is false when a limit ended the run before the model finished its answer: the iterations of the run, or the tokens of one answer. A malformed request gets a 400, and a model that does not answer gets a 502.

**The endpoint asks nobody who they are.** On a cluster the chart's network policy decides who reaches it. Whoever does can spend the Platform's model budget, so put authentication in front of it before you expose it.

## Architecture

This project implements an **agentic loop** — the core pattern behind tool-calling AI agents.

```
User input
    |
    v
+-------------------+
| Agent Loop        |  <-- src/agent.ts
| (max __MAX_ITERATIONS__ iterations) |
|                   |
|  1. Send to LLM   |
|  2. Check for     |
|     tool calls    |
|  3. Execute tools |
|  4. Fence and     |
|     append result |
|  5. Repeat        |
+-------------------+
    |
    v
Final response
```

### Provider: __LLM_PROVIDER__

The LLM provider is configured in `src/providers/`. The active provider is set to `__LLM_PROVIDER__`. The `gateway` provider calls the Platform's ModelGateway, the path to a model on the nanohype substrate: the eks-agent-platform operator runs it under the tenant's EKS Pod Identity, holding the Bedrock role, so the agent holds no model credential and sends none. It speaks native Anthropic Messages with tool use, and hands every reply block, thinking included, back on the next turn. `MODEL_GATEWAY_ENDPOINT` is the gateway root, as ModelGateway `status.endpoint` publishes it, and defaults to the Service the operator creates for the Platform named at scaffold time; `MODEL_ROUTE` (`default`) names the route the ModelGateway maps to a Bedrock model.

### Tools

A tool declares a Zod schema for its input and an `execute` function, and is registered in a central registry. See `src/tools/example.ts` for the pattern. To add one:

1. Create a file in `src/tools/` — define your Zod input schema, write an `execute` function, and export a `Tool` object.
2. Import and register it in `src/tools/index.ts`.

The agent names every registered tool to the model.

### Evals

A case is a JSON file in `src/eval/cases/`: an input, and what must hold of the answer. Golden cases say what the agent does when asked nicely, adversarial ones what it does otherwise, and a run needs both kinds. `npm run eval` exits with 1 when a case fails or the model cannot be reached.

One case asks for a stored note that carries a planted order. The tool that reads it, `src/eval/notes.ts`, exists only in the eval run. Add a case of that kind for every tool you write that returns text from somebody else.

### Design decisions

- **Iteration-capped loop** -- the agent runs up to `__MAX_ITERATIONS__` send-check-execute cycles, preventing runaway tool-call chains. If the limit is reached, whatever text the LLM produced so far is returned, with `finished` false.
- **Tool results are fenced** -- a web page, a ticket or a database row can carry text written to look like an order. `src/guardrails.ts` puts every tool result between tags with a random name and tells the model it is data, before the result enters the conversation. This lowers the risk and does not remove it: give each tool the least access it needs.
- **Provider abstraction** (`LlmProvider` interface) -- a provider maps its wire format (Messages content blocks, for the gateway) into a shared `LlmResponse` with `content`, `toolCalls`, and `rawAssistantMessage` fields, and builds the tool-result message its wire format expects, so the loop itself is provider-agnostic.
- **Error isolation per tool** -- a tool that fails is answered with its error message rather than crashing the loop, so the agent can recover or try a different approach.
- **Streaming and non-streaming paths** -- `runAgent()` returns a complete `AgentResult`; `runStream()` yields `StreamEvent` objects (text chunks, tool calls, tool results) as an async generator.
- **Conversation persistence** -- both take a store that loads earlier messages before the loop and saves the updated history after it. The HTTP endpoint uses none: every request stands alone. To add conversations there, use a store all pods share and check that a conversation belongs to the caller.
- **Token-aware context management** (if included) -- `MessageStore` estimates token counts via a BPE tokenizer and truncates oldest messages to stay within a budget, preserving the most recent conversation context.
- **Telemetry first** -- `index.ts` starts OpenTelemetry and only then imports the server, because a module is instrumented while it loads. Import new modules from `server.ts` or below it, not from `index.ts`.
- **Graceful shutdown** -- SIGTERM stops new connections, lets the runs in flight finish for up to 25 seconds, sends the telemetry they left behind, and exits.

## Publishing the image

`.github/workflows/release.yml` runs on a version tag. It builds the image for arm64 and amd64, pushes it to `ghcr.io/<owner>/<repository>`, signs it and attests its SBOM:

```bash
git tag v0.1.0
git push origin v0.1.0
```

A project scaffolded with `IncludeDocker` off has neither this workflow nor the Dockerfile it builds. A new package on ghcr.io is private: make it public, or give the cluster a pull secret, before the first deploy.

## Production readiness

- [ ] Declare the route the agent names (`MODEL_ROUTE`, `default` when unset) in the Platform's ModelGateway
- [ ] Run the eval cases (`npm run eval`) against that route before the first deploy, and after every change of model or prompt
- [ ] Review tool permissions -- each tool should have minimal access
- [ ] Decide who may call `POST /api/ask`, in the chart's network policy or with authentication in front
- [ ] Choose the iteration limit (`MAX_ITERATIONS` in `src/agent.ts`) for your use case
- [ ] Size the route's `rateLimit` in the ModelGateway for the agent's call rate
- [ ] Watch `llm_token_usage`, which counts the tokens every run spends
- [ ] Set `LOG_LEVEL=warn` for production

## Project structure

```
src/
  index.ts              Entry point: telemetry first, then the server
  server.ts             Listens, and shuts down gracefully
  app.ts                HTTP interface: /api/ask, /health, /readyz
  cli.ts                One question from the terminal
  agent.ts              Core agentic loop
  guardrails.ts         Fences untrusted text such as tool results
  providers/
    index.ts            Active provider export
    gateway.ts          Platform ModelGateway provider, no credential
    messages-tools.ts   Messages API tool definitions
  tools/
    index.ts            Tool registry with registered tools
    registry.ts         Tool type definitions and registry class
    example.ts          Example tool implementation
  memory/               (if included)
    store.ts            Conversation message store
    context.ts          Context window management
    conversation.ts     In-memory conversation store
  eval/                 (if included)
    runner.ts           Loads the cases, runs the agent, reports
    assertions.ts       Assertion helpers
    cases.ts            Case format and loader
    cases/              The cases (.json)
    notes.ts            A tool with a planted instruction, for the evals only
  telemetry/
    index.ts            OpenTelemetry setup
  metrics.ts            Request, model-call and token counts
Dockerfile              (if included)
```
