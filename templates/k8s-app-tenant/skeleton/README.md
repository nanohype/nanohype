# __APP_NAME__

__DESCRIPTION__

A Platform tenant on the [`nanohype/eks-agent-platform`](https://github.com/nanohype/eks-agent-platform) operator. Owned by team `__TENANT__`.

## Layout

```
chart/
  Chart.yaml
  values.yaml                    # base values (all environments)
  values-development.yaml        # development delta
  values-staging.yaml            # staging delta
  values-production.yaml         # prod delta
  templates/                     # deployment, service, networkpolicy, dashboard, alerts
gitops/
  applicationset-entry.yaml      # delivers chart/ through ArgoCD
platform.yaml                    # Platform, BudgetPolicy and ModelGateway CRs — apply once
```

## Initial setup (per cluster, one-time)

1. **Apply the Platform CR**:
   ```sh
   kubectl apply -f platform.yaml
   ```
2. **Wait for reconciliation**. The CRs live in `eks-agent-platform`, beside the operator; the app gets a namespace of its own, `tenants-__APP_NAME__`:
   ```sh
   kubectl wait --for=jsonpath='{.status.phase}'=Ready \
     platform/__APP_NAME__ -n eks-agent-platform --timeout=5m
   ```
3. **Set the image** — `image.tag` in `chart/values-<env>.yaml` has to name a tag that exists in `__IMAGE__`, built for the node architecture (`arm64` on nanohype clusters).
4. **Deliver the chart** — copy `gitops/applicationset-entry.yaml` into [`__GITOPS_REPO__/applicationsets/`](https://github.com/__GITOPS_REPO__/tree/main/applicationsets), commit, push. ArgoCD then follows `__CHART_PATH__` on `main` of `__APP_REPO__`.

## Iterating

- **Code change** → bump image tag in `values-<env>.yaml` → commit → ArgoCD reconciles.
- **Chart change** → edit `chart/templates/*.yaml` → render locally with `helm template chart/ -f chart/values-development.yaml` → commit.
- **Setting** → add it to `env` in `chart/values.yaml` or a `values-<env>.yaml` → commit.
- **New datastore** → add it to `spec.datastores` in `platform.yaml` → reapply. The operator grants the role and opens the network to it; `nanohype/landing-zone` provisions it once the environment selects this tenant.
- **New model route** → add a route to the `ModelGateway` in `platform.yaml` → reapply → the app names it; it never holds a model key.
- **New AWS permission** → SES and EventBridge Scheduler go in `spec.identity.capabilities`; for anything outside the datastore and capability lists, name a managed policy in `spec.identity.extraPolicyArns` → reapply → the operator reconciles the role.

## What the pod can reach

The operator writes every outgoing rule of `tenants-__APP_NAME__` from `platform.yaml`. The pod reaches:

- cluster DNS
- the model gateway on `:8080`, its only route to a model
- the telemetry collector on `:4317` and `:4318`
- the Pod Identity endpoint, which hands it its AWS credentials
- each kind of datastore declared in `spec.datastores`

Everything else is dropped, other services in the cluster and outside APIs included. This chart cannot open more: the cluster refuses a tenant's NetworkPolicy that names egress, and every Cilium policy a tenant ships. An app that has to call something else needs that rule from the operator.

`networkPolicy.ingress` in `chart/values.yaml` is the chart's own: it says who may call the app.

## Secrets

The pod reads its secrets itself, under its own AWS identity. No key is copied into the cluster, and a tenant ships no `ExternalSecret`: the cluster refuses the kind.

1. Create the secret in AWS Secrets Manager as `__APP_NAME__/<env>/<name>`.
2. List `<name>` under `spec.identity.directSecretReads` in `platform.yaml` and reapply. The operator grants read on exactly that name.
3. Read it in the app with the AWS SDK. `tenant-runtime` already carries the credentials, so the client takes none.

**The read also needs a way out of the namespace.** The grant in step 2 is IAM's half. Secrets Manager is an address like any other in the section above, and only the operator can open it: without that rule the role may read the secret and the call still times out. Ask the cluster before you build on this:

```bash
kubectl -n tenants-__APP_NAME__ get ciliumnetworkpolicies -o yaml | grep secretsmanager
```

No output means that this cluster's operator does not open it.

## What lives where (don't put it in the wrong place)

- **Cloud substrate** (KMS keys, VPC endpoints, IAM patterns) → [`nanohype/landing-zone`](https://github.com/nanohype/landing-zone), NOT this chart.
- **Cluster addons** (ingress controller, cert-manager, External Secrets, observability) → `__GITOPS_REPO__`, NOT this chart.
- **App config** → this chart's `values.yaml` + per-env deltas.
- **Per-tenant IAM** → `platform.yaml` `spec.identity`. The operator creates the role.

## Local development

Run against [`nanohype/kx`](https://github.com/nanohype/kx) (local kind cluster mirroring eks-gitops), with its `ai-platform` slice enabled for the operator:

```sh
kubectl apply -f platform.yaml
helm install __APP_NAME__ chart/ -n tenants-__APP_NAME__ -f chart/values-development.yaml \
  --set grafanaDashboard.enabled=false
```

Leave the last line off once the `observability` slice runs: it brings the grafana-operator the dashboard needs.
