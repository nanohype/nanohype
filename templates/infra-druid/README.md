# infra-druid

A Helm chart that runs [Apache Druid](https://druid.apache.org/) on any Kubernetes cluster: a database for fast queries over large amounts of event data.

## What you get

- Router, broker, coordinator, overlord and historical as StatefulSets, and a pod of its own for every ingestion task
- PostgreSQL for the metadata and S3 for the data; no ZooKeeper, the processes find each other through the Kubernetes API
- Three ServiceAccounts with only the rights each part needs
- Sign-in for people and for the processes among themselves, with passwords from Secrets you create
- TLS on every connection, with certificates that cert-manager issues and renews (switchable)
- Prometheus metrics on every pod, task pods included (switchable)
- A NetworkPolicy, off until you turn it on
- A guide from an empty namespace to the first query

The chart brings its own accounts and roles, so it belongs in a namespace you run yourself. A tenant namespace of the platform ([k8s-app-tenant](../k8s-app-tenant/)) refuses both.

## Variables

| Variable            | Type   | Default                     | Description                                                         |
| ------------------- | ------ | --------------------------- | ------------------------------------------------------------------- |
| `ProjectName`       | string | (required)                  | Kebab-case project name; names the chart                            |
| `Description`       | string | `Apache Druid OLAP cluster` | Project description                                                 |
| `DruidVersion`      | string | `39.0.0`                    | Version of the `apache/druid` image                                 |
| `IncludeMonitoring` | bool   | `true`                      | Serve Prometheus metrics; `metrics.enabled` in the chart            |
| `IncludeTls`        | bool   | `true`                      | Encrypt all traffic, needs cert-manager; `tls.enabled` in the chart |

## Project layout

```text
<ProjectName>/
  README.md               # What it needs, install, first query, day two
  .gitignore
  chart/
    Chart.yaml
    values.yaml           # Everything you tune, service by service
    templates/
      _config.tpl         # Druid's own settings: the ones that connect the parts
      _helpers.tpl        # Names, labels, and what all pods have in common
      configmap.yaml      # The settings as files, shared and per service
      statefulset.yaml    # The five services
      service.yaml        # A headless Service for each
      tasks.yaml          # What an ingestion task runs as
      rbac.yaml           # Three accounts and what each may do
      certificate.yaml    # The release's own authority and certificate (TLS)
      networkpolicy.yaml  # Who may reach what (off by default)
```

## Pairs with

- [ts-service](../ts-service/) -- a service that asks Druid: SQL over HTTP, `POST /druid/v2/sql` on the router

## Nests inside

- [monorepo](../monorepo/)
