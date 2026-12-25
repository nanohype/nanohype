# ts-service

TypeScript HTTP service with the Hono framework and OpenTelemetry instrumentation. Auth-neutral and persistence-neutral — stack `module-auth-ts` alongside for authentication and `module-database-ts` for a database layer.

## What you get

- Hono HTTP framework with structured routes and middleware
- Zod-validated request schemas and an OpenAPI 3.1 spec generator
- OpenTelemetry traces and metrics, started before the app loads and configured by the standard `OTEL_*` variables, and the trace id on every request's log line
- A stop that finishes the requests in flight and sends their telemetry before the process exits
- Request logging, error handling, idempotency, and body-limit middleware
- Docker and docker-compose setup (conditional)
- GitHub Actions CI, and a release workflow that builds, signs and publishes the image for arm64 and amd64 on a version tag (conditional)

## Variables

| Variable        | Type   | Default                     | Description                                                                  |
| --------------- | ------ | --------------------------- | ---------------------------------------------------------------------------- |
| `ProjectName`   | string | —                           | Kebab-case project name                                                      |
| `Description`   | string | `A TypeScript HTTP service` | Project description                                                          |
| `Framework`     | string | `hono`                      | HTTP framework                                                               |
| `IncludeDocker` | bool   | `true`                      | Include Dockerfile, docker-compose and the workflow that publishes the image |

## Project layout

```text
<ProjectName>/
  src/
    index.ts              # Entrypoint: configuration, telemetry, then the server
    server.ts             # HTTP server and graceful shutdown
    app.ts                # Hono app setup
    metrics.ts            # Request counters and latency histogram
    routes/
      health.ts           # GET /health (liveness)
      readiness.ts        # GET /readyz (readiness)
      example.ts          # Example CRUD routes (in-memory)
    middleware/
      logger.ts           # Request logging
      error-handler.ts    # Error handling
      idempotency.ts      # Idempotency-Key middleware
    schemas/
      example.ts          # Zod request validation schemas
    services/
      example.ts          # Business logic (in-memory store)
    telemetry/
      index.ts            # OpenTelemetry setup
```

## Pairs with

- [k8s-app-tenant](../k8s-app-tenant/) -- run it on a nanohype cluster as a Platform tenant: the chart, its delivery and the Platform CR. Set `Port=3000` and `AppMetric=http`, and render it into `infra/` of the service's repository with `ChartPath=infra/chart`
- [k8s-deploy](../k8s-deploy/) -- deploy to any other Kubernetes cluster
- [module-auth-ts](../module-auth-ts/) -- authentication (canonical -- stack alongside when you need auth)
- [module-database-ts](../module-database-ts/) -- database layer (canonical -- stack alongside when you need persistence)

## Nests inside

- [monorepo](../monorepo/)
