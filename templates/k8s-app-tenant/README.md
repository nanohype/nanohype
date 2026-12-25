# k8s-app-tenant

Primary scaffolding for a nanohype-org k8s-native application. Produces a Helm chart, an ArgoCD ApplicationSet, and a Platform CR — the three artifacts that make an app a Platform tenant on the `eks-agent-platform` operator.

## What you get

- **Helm chart** in `chart/` with `Chart.yaml`, `values.yaml`, per-env deltas (`values-development.yaml`, `values-staging.yaml`, `values-production.yaml`), and templates for:
  - `deployment.yaml` — non-root, read-only rootfs, distinct `/health` + `/readyz` probes, the port as `PORT`, settings from the `env` values, OTel resource attrs + OTLP wiring (`:4318`, `http/protobuf`), the Platform ModelGateway's endpoint and route names (`MODEL_GATEWAY_ENDPOINT`, `MODEL_ROUTE`, `EMBEDDING_ROUTE` from the `modelGateway.*` values) and no model key secret, `terminationGracePeriodSeconds` headroom
  - `service.yaml` — ClusterIP
  - `serviceaccount.yaml` — references the operator-owned `tenant-runtime` ServiceAccount (`serviceAccount.create: false`); the operator binds it to the per-Platform IAM role with an EKS Pod Identity association from the Platform CR, so no role-arn annotation and never inline IAM
  - `networkpolicy.yaml` — the incoming traffic the app serves. The operator writes every outgoing rule from the Platform CR, and the cluster refuses a tenant chart that ships one
  - `prometheusrule.yaml` — _(toggle, off by default)_ SLI recording rules + multi-window multi-burn-rate error-budget alerts (the `observability-slo` standard), driven by the `slo.*` values, for a cluster that runs a Prometheus Operator
  - `grafana-dashboard.yaml` + `dashboards/<app>.json` — _(on by default)_ a `GrafanaDashboard` CR (grafana-operator → external Amazon Managed Grafana): self-contained SRE board — SLO/error-budget row + traffic + errors + latency p50/p95/p99 + saturation
  - `servicemonitor.yaml` — _(toggle, off by default)_ Prometheus scrape for apps that expose `/metrics` instead of pushing via OTLP
- **ApplicationSet** in `gitops/applicationset-entry.yaml`, which syncs the chart from the app's own repository; copy it into `nanohype/eks-gitops/applicationsets/` or apply it directly
- **Platform CR** in `platform.yaml` — a `Platform` (`platform.nanohype.dev/v1alpha1`) plus its required `BudgetPolicy` (`governance.nanohype.dev/v1alpha1`) and a `ModelGateway` (`agents.nanohype.dev/v1alpha1`) mapping the `default` route to Claude Sonnet (and, with `IncludeEmbeddingRoute`, the `embeddings` route to Titan Text Embeddings v2), which the operator runs as an Envoy AI Gateway under the tenant's Pod Identity so the app reaches a model with no credential of its own. The three CRs live in `eks-agent-platform`, the operator's own namespace; the app gets `tenants-<AppName>`. The operator reconciles Namespace, ResourceQuota, LimitRange, the default-deny network policies with every outgoing rule, ArgoCD AppProject, the operator-owned `tenant-runtime` ServiceAccount, and the per-Platform IAM role (scoped to `spec.identity.allowedModelFamilies`, plus a datastore-access policy generated from `spec.datastores` and a capability-access policy generated from `spec.identity.capabilities`); the tenant's declared datastores are provisioned by the generic `tenant-substrate` module; the BudgetPolicy drives the spend kill-switch
- **Skeleton README** documenting how to apply the Platform CR, deliver the chart, roll out new versions, what the pod can reach, and how it reads its secrets

## Variables

| Variable                | Type   | Default                      | Description                                                                                                                                                                                                                                                            |
| ----------------------- | ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AppName`               | string | (required)                   | Kebab-case app name of at most 55 characters — chart name, Platform/BudgetPolicy/ModelGateway CR name, and the Platform's namespace `tenants-<AppName>` and gateway Service `<AppName>-gateway`                                                                        |
| `AppMetric`             | string | `${AppName}`                 | Underscored metric prefix the dashboard's RED/SLO panels read (`competitive_intelligence`). Single-word names inherit `AppName`; multi-word names must set the snake_case form, and an app built on `ts-service` sets `http`. The PrometheusRule reads the same prefix |
| `Description`           | string | `k8s-native Platform tenant` | Short description for Chart.yaml + README                                                                                                                                                                                                                              |
| `Tenant`                | string | (required)                   | Owning team: the Platform's `spec.tenant`, and the team label on the chart's resources and telemetry                                                                                                                                                                   |
| `Persona`               | string | `generic`                    | Platform persona — `sales-ops`, `support`, `finance`, `ops`, `founder`, `eng`, `marketing`, `legal`, `generic`                                                                                                                                                         |
| `MonthlyUsd`            | string | `2500`                       | Soft monthly Bedrock spend cap (USD); kill-switch at 120%                                                                                                                                                                                                              |
| `Image`                 | string | (required)                   | Container image base (no tag)                                                                                                                                                                                                                                          |
| `Port`                  | string | `8080`                       | Container port                                                                                                                                                                                                                                                         |
| `AppRepo`               | string | `nanohype/${AppName}`        | GitHub repository that holds the app and its chart; ArgoCD reads the chart from it. The Platform's AppProject admits the repositories of one organization, `nanohype` in the operator as published                                                                     |
| `ChartPath`             | string | `chart`                      | Path of the chart inside `AppRepo` — `infra/chart` when the template renders into `infra/`                                                                                                                                                                             |
| `GitopsRepo`            | string | `nanohype/eks-gitops`        | GitOps repo the ApplicationSet file is copied into                                                                                                                                                                                                                     |
| `SyncWave`              | string | `100`                        | ArgoCD sync wave (apps land after addons which use waves 0–52)                                                                                                                                                                                                         |
| `IncludeEmbeddingRoute` | bool   | `false`                      | Add the `embeddings` route (Titan Text Embeddings v2) to the ModelGateway and `amazon-titan` to the Platform's allowed model families, for an app that embeds through the gateway                                                                                      |

## Project layout

```text
<app>/
  chart/
    Chart.yaml
    values.yaml                    # base values for all environments
    values-development.yaml        # development delta only
    values-staging.yaml            # staging delta only
    values-production.yaml         # prod delta only
    dashboards/
      <app>.json                   # SRE dashboard (loaded by grafana-dashboard.yaml)
    templates/
      deployment.yaml
      service.yaml
      serviceaccount.yaml          # references operator-owned tenant-runtime; role bound via Pod Identity
      networkpolicy.yaml           # incoming rules; the operator owns the outgoing ones
      prometheusrule.yaml          # toggle: SLO recording rules + burn-rate alerts (off by default)
      grafana-dashboard.yaml       # GrafanaDashboard CR (on by default)
      servicemonitor.yaml          # toggle: Prometheus scrape (off by default)
    charts/tenant-chart-base/      # vendored library chart: names, labels, the templates above
  gitops/
    applicationset-entry.yaml      # copy into nanohype/eks-gitops/applicationsets/
  platform.yaml                    # Platform, BudgetPolicy and ModelGateway CRs (apply once during tenant setup)
  README.md                        # how to deploy + iterate
```

The app emits the RED metrics the dashboard and the alerts read: `<AppMetric>_requests_total`, `_errors_total` and `_request_duration_seconds`.

What a cluster takes differs. The **dashboard** is a `GrafanaDashboard` CR, a kind only a cluster with the grafana-operator knows: EKS clusters on the `full` observability tier, and kx with its observability slice. The ApplicationSet reads the tier and switches it. The **PrometheusRule** needs a Prometheus Operator, which kx runs and the EKS clusters do not: they collect into Amazon Managed Prometheus, where an `SLOPolicy` CR of the operator holds the objective. `serviceMonitor` is for an app that exposes a Prometheus `/metrics` endpoint instead of pushing via OTLP.

## Pairs with

Compose with any of the application templates that produce a container-shipped service. Render this template into `infra/` of the service's repository, with `ChartPath=infra/chart`: both templates bring a `README.md` and a `.gitignore`, and in one directory the second would replace the first's.

- `ts-service` — answers both probes on port 3000 and prefixes its metrics `http`: set `Port=3000` and `AppMetric=http`
- `agentic-loop` — an agent served over HTTP, with the same two settings. Name it after the app (`PlatformName=<AppName>`), so its default gateway address is this Platform's. `platform.yaml` already carries the ModelGateway it calls
- `go-service` — answers both probes on port 8080, the default here. It emits no request metrics, so the dashboard stays empty until it does

These answer neither `/health` nor `/readyz` as scaffolded. Add the two routes, or point `probes` in the chart's values at a path they answer:

- `next-app` — listens on 3000
- `mcp-server-ts` / `mcp-server-python` — speak stdio by default and ship no Dockerfile: switch them to HTTP and add one

## Nests inside

- `monorepo` — drop the rendered tree at `apps/<app-name>/` or wherever the monorepo's app layout calls for

## Renders against

Designed to work with these repos already in place on the target cluster:

- `nanohype/landing-zone` — provisions the EKS cluster, ArgoCD, base IAM, KMS keys, and the generic `tenant-substrate` module that provisions a tenant's declared datastores
- `nanohype/eks-gitops` — supplies cluster addons (cert-manager, external-secrets, external-dns, the AWS Load Balancer Controller, Cilium, observability, Kyverno policies) and the `applicationsets/` directory ArgoCD syncs `gitops/applicationset-entry.yaml` from. The load balancer controller is the cluster's only ingress implementation: it creates an `alb` IngressClass and does not mark it the cluster default, so any Ingress you add has to request `alb` by name, and its TLS terminates on the ALB against an ACM certificate rather than a Kubernetes Secret
- `nanohype/eks-agent-platform` — runs the operator that reconciles your `platform.yaml`

If any of these are missing on the target cluster, the rendered app's `platform.yaml` won't reconcile, and the ApplicationSet has no AppProject or namespace to deliver into.

## How to roll out

1. Render: `helm template chart/ -f chart/values-development.yaml` (sanity)
2. Apply the Platform, BudgetPolicy and ModelGateway CRs: `kubectl apply -f platform.yaml`
3. Wait for `Platform.status.phase = Ready` in the `eks-agent-platform` namespace; the operator has then created the app's namespace, its IAM role and the Pod Identity association (no role ARN in the chart)
4. Set `image.tag` in `values-{env}.yaml` to a tag that exists, built for the nodes' architecture
5. Copy `gitops/applicationset-entry.yaml` into the gitops repo's `applicationsets/`
6. ArgoCD creates the Application on its next sync and rolls out the chart
7. For new image tags: update `values-{env}.yaml` `image.tag`, commit, ArgoCD reconciles
