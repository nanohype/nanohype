# __PROJECT_NAME__

__DESCRIPTION__

A Helm chart that runs [Apache Druid](https://druid.apache.org/) __DRUID_VERSION__ on Kubernetes. PostgreSQL holds the metadata, S3 the data.

| Part        | What it does                                          | Port                      |
| ----------- | ----------------------------------------------------- | ------------------------- |
| Router      | The address for clients: SQL, API, web console        | 9088                      |
| Broker      | Splits a query and merges the answers                 | 8282                      |
| Historical  | Keeps a local copy of the data and answers from it    | 8283                      |
| Coordinator | Decides which historical holds what, and for how long | 8281                      |
| Overlord    | Takes ingestion tasks and starts a pod for each       | 8290                      |
| Task pod    | Reads a source, writes the data to S3, ends           | 8091, or 8100 without TLS |

## What it needs

- **A namespace of its own.** The overlord may start pods there, and a pod can run under any account of its namespace.
- **amd64 nodes.** The image is not published for arm64. Without an amd64 node the pods stay `Pending`. As shipped they request 4.25 CPUs and 17 GiB of memory, and every running task 1 CPU and 3 GiB more.
- **cert-manager** in the cluster, or `--set tls.enabled=false`.
- **A PostgreSQL database**: `CREATE DATABASE druid OWNER druid ENCODING 'UTF8';`
- **Two S3 buckets**, one for the data and one for the logs of ingestion tasks.
- **Access to them.** On EKS, associate one IAM role with the ServiceAccounts `__PROJECT_NAME__` and `__PROJECT_NAME__-overlord` through EKS Pod Identity. It needs `s3:GetObject`, `s3:PutObject` and `s3:DeleteObject` on the objects, and `s3:ListBucket` and `s3:GetBucketLocation` on the buckets. With IRSA, set the role in `serviceAccount.annotations` instead.

## Install

Fill in the first two lines and the names of your buckets:

```bash
DB_HOST=db.example.com
DB_PASSWORD='...'

kubectl create namespace druid

kubectl create secret generic druid-metadata --namespace druid \
  --from-literal=username=druid \
  --from-literal=password="$DB_PASSWORD" \
  --from-literal=uri="jdbc:postgresql://$DB_HOST:5432/druid"

# Three passwords nobody has to think up
for name in admin system keystore; do
  kubectl create secret generic "druid-$name" --namespace druid \
    --from-literal=password="$(openssl rand -hex 24)"
done

helm install __PROJECT_NAME__ ./chart --namespace druid \
  --set deepStorage.bucket=my-segments \
  --set deepStorage.indexLogsBucket=my-task-logs

kubectl get pods --namespace druid --watch
```

After a minute or two all five pods are `1/1`.

## First query

Open a connection to the router and get what a client needs, the certificate of this release's own authority and the password of the user `admin`:

```bash
kubectl port-forward --namespace druid service/__PROJECT_NAME__-router 9088 &

kubectl get secret __PROJECT_NAME__-tls --namespace druid \
  -o jsonpath='{.data.ca\.crt}' | base64 -d > ca.crt
PASSWORD=$(kubectl get secret druid-admin --namespace druid \
  -o jsonpath='{.data.password}' | base64 -d)
```

Load two rows. This starts a task, which runs in pods of its own:

```bash
cat > first.json <<'JSON'
{"query": "REPLACE INTO visits OVERWRITE ALL SELECT TIME_PARSE('2026-01-01') AS __time, city, n FROM (VALUES ('Oslo', 3), ('Lima', 5)) AS t (city, n) PARTITIONED BY ALL"}
JSON

curl --cacert ca.crt --user "admin:$PASSWORD" --json @first.json \
  https://localhost:9088/druid/v2/sql/task
```

Give it two or three minutes: after a start the overlord waits one minute before it takes tasks, and the coordinator looks for new data once a minute. Then ask for them:

```bash
curl --cacert ca.crt --user "admin:$PASSWORD" \
  --json '{"query": "SELECT city, SUM(n) AS n FROM visits GROUP BY city"}' \
  https://localhost:9088/druid/v2/sql
```

The web console at <https://localhost:9088> shows tasks, tables and queries. Sign in as `admin`. The browser warns, because it does not know this release's authority.

Without TLS the address starts with `http://`, and `--cacert` is not needed.

## Settings

`chart/values.yaml` holds everything you tune, service by service: replicas, resources, heap (`jvm`) and Druid properties (`runtime`). A change of settings replaces the pods that read them; one under `task` applies to the tasks that start a minute later. Keep your own values in a file and pass it with `--values`.

- **More data**: raise `historical.replicas`. Every historical holds up to `historical.storage.segments`, and Druid keeps two copies of everything unless a retention rule says otherwise.
- **More extensions**: add them to `extensions`. Kafka ingestion and DataSketches are in the list already.
- **Another database or store**: the chart is written for PostgreSQL and S3. For Google Cloud Storage or Azure, change the extension and the `druid.storage` lines in `chart/templates/_config.tpl`. MySQL also needs an image with its driver added.
- **Metrics**: every pod serves them on port 9000 and carries `prometheus.io/scrape` and `prometheus.io/port` for a collector that looks for those.

## Before production

- [ ] Run two of each service (`replicas: 2`). With one, an upgrade or a node drain interrupts it until the new pod is ready.
- [ ] Back up the PostgreSQL database. It knows which data in S3 belongs to which table; without it the buckets are only files.
- [ ] Turn on `networkPolicy.enabled`, and list the clients of the router and your metrics collector in `extraIngress`, Kafka and other sources in `extraEgress`.
- [ ] Give people and services users of their own, with only the rights they need, instead of `admin`. [Druid's guide](https://druid.apache.org/docs/latest/development/extensions-core/druid-basic-security) has the calls; on the router they start with `/proxy/coordinator/druid-ext/basic-security`.
- [ ] Set retention rules, so that old data leaves the historicals.

At its first start Druid creates the users `admin` and `druid_system` with the passwords from `druid-admin` and `druid-system`, and from then on keeps both in its database. To change one later, change it through that API first and in the Secret after. For `druid_system` restart the pods as well: they sign in to each other with what the Secret says.
