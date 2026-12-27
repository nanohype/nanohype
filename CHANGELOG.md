# Changelog

## Unreleased

### Templates

- `spring-boot-service` — Java Spring Boot 4 HTTP service on JDK 25 with Spring Web MVC, Actuator, Spring Data JPA + Flyway, Micrometer + OpenTelemetry, structured logging, graceful shutdown.
- `istio-policy` — Istio AuthorizationPolicy + RequestAuthentication bundle for JWT-protected HTTP workloads on a service mesh.
- `module-auth-go` — Composable Go HTTP auth middleware with pluggable providers (JWT/JWKS, Auth0, Clerk, Supabase, API key).
- `module-analytics-ts` — Product analytics with pluggable backends (Segment, PostHog, Mixpanel, Amplitude).
- `module-knowledge-base-ts` — Knowledge base providers (Notion, Confluence, Google Docs, Coda) normalized to markdown.
- `module-llm-providers` — Shared LLM provider pack: the Platform ModelGateway by default, Bedrock under an assumed IAM role as an option, and a mock.
- `module-media-ts` — Media processing and delivery (Cloudinary, Uploadcare, imgix).
- `module-oauth-delegation-ts` — Outbound OAuth 2.0 Authorization Code + PKCE with HMAC-signed state cookies and refresh-before-expiry token storage.
- `module-project-mgmt-ts` — Project management providers (Linear, Jira, Asana, Shortcut).
- `module-search-ts` — Full-text search with pluggable backends (Algolia, Typesense, Meilisearch).
- `module-spring-security` — Drop-in Spring Security module with OIDC JWT resource server, header API keys, and a multi-provider filter chain.
- Persona templates and agent briefs for design, QA, product, marketing, sales, operations, and customer success (see [catalog reference](docs/catalog.md)).

### Removed

- `infra-gcp` template removed — the catalog's cloud deploy targets are now `infra-aws`, `infra-fly`, `infra-vercel`, `infra-cloudflare`, and `k8s-deploy`.
- Model-provider API keys, from every template and composite. On the nanohype substrate a template reaches a model through its Platform's ModelGateway, which holds the Bedrock role, and off it through Bedrock under an IAM role it assumes (GitHub OIDC federation on CI, an AWS profile on a workstation). The Anthropic, OpenAI, Groq, Cohere, Vertex AI, Hugging Face, Ollama and Whisper providers go, with their SDK dependencies and key variables; `module-llm-providers` also drops `azure-openai` and its `IncludeAzure` variable. `multimodal-pipeline` transcribes audio through Amazon Transcribe.
- `module-storage-ts` — removed the `gcs` provider and the `@google-cloud/storage` dependency. Backends are now local, S3, and R2.
- `resource-tagging` standard — tag surfaces are now `aws`, `k8s`, and `otel`; the `azure` and `gcp` renderings were removed from the dimensions, `required_by_surface`, the standards schema, and the SDK types.

### Composites

- `spring-boot-microservice` — Java service shaped for production on day one.
- `identity-aware-service` — Defense-in-depth identity (Istio + Spring Security).
- `client-engagement`, `product-launch`, `research-to-prototype` — cross-functional composites that span engineering and non-engineering personas.

### SDK

`@nanohype/sdk` 0.4.0:

- `nanohype --ref <commit, tag or branch>` reads the catalog at that version, and each scaffold run prints the commit it read. `GitHubSource.resolveCommit()` does the same lookup for code.
- The `nanohype` command stops before it replaces a file that has other content, unless `--force` is set. It refuses options it does not know, and warns about variables the template does not have.
- A template variable can be `derived`: its value is its default and nothing else, and `resolveVariables()` rejects a value supplied for it.
- Needs Node 26 or later. 0.3.0 needed Node 24.

### Security

- Bumped `markdownlint-cli2` to `^0.22.1`, clearing transitive `js-yaml` (GHSA-mh29-5h37-fv8m) and `markdown-it` (GHSA-38c4-r59v-3vqw) advisories.
- Added `fast-json-patch ^3.1.1` override at the root to clear the `ajv-cli` transitive prototype-pollution advisory (GHSA-8gh8-hqwg-xf34).
- Bumped SDK `vitest` to `^4.1.6`, clearing transitive `vite` path-traversal and WebSocket arbitrary-file-read advisories (GHSA-4w7w-66w2-5vf9, GHSA-v2wj-q39q-566r, GHSA-p9ff-h696-f583) and `postcss` XSS (GHSA-qx2v-qp2m-jg93).

### CI / tooling

- All CI install steps use `npm ci` instead of `npm install` (avoids lockfile drift in CI).
- `npm run validate:no-model-keys` fails on a model-provider key environment variable, a key-provider SDK dependency or a direct-API host in any source file under `templates/` or `composites/`.
- `mikefarah/yq` action pinned to `v4.53.2` (was tracking `master`).
- SDK CI gains `npm audit --audit-level=high --omit=dev` so production advisories fail PRs.
- `scripts/local-cluster/lib/defaults.sh` and `scripts/template-doctor/lib/report.sh` now set `-euo pipefail` for consistency with the rest of the script set.
- ESLint adopted in `sdk/` with the `typescript-eslint` strict + recommended ruleset. SDK `lint` script now runs `tsc --noEmit && eslint 'src/**/*.ts' '__tests__/**/*.ts'` (previously aliased to typecheck only). Aligns with the rest of the nanohype org's lint posture.

### Docs

- README `Templates` and `Composites` tables refreshed against the catalog. Hardcoded counts removed in favor of a `Cross-Functional Templates` section that links to the catalog reference for the full per-persona breakdown.
- `docs/composites-guide.md` gains entries for `spring-boot-microservice` and `identity-aware-service`.
- `docs/catalog.md` and `templates/electron-app/README.md` no longer reference the retired `armature` design-tokens dependency.

## 1.0.0 — 2026-04-03

Initial release of the nanohype template catalog. Templates span AI Systems, Applications, Infrastructure, and Composable Modules, plus persona-scoped templates and agent briefs.

### SDK

`@nanohype/sdk` — reference implementation with CLI, `GitHubSource`, `LocalSource`, template + composite rendering.

### Documentation

Quick-start guide, composites selection guide, production-readiness checklist, template + composite contract specs, consumer implementation guide, authoring guide, and the catalog reference.
