import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import * as yaml from "js-yaml";
import { helmTemplate, noHelm, scaffold } from "../lib/scaffolded-chart.mjs";

// Druid reads its settings when a process starts, so a chart that lints and
// renders can still put up five pods that all crash: a setting whose extension
// is not loaded, a Secret nobody told the reader to create, an account without
// the right its process uses first. This compares the parts that have to
// agree, for each setting of the two switches.

const RELEASE = "events";
const NAMESPACE = "druid";
const SERVICES = ["router", "broker", "coordinator", "overlord", "historical"];

const dir = mkdtempSync(join(tmpdir(), "infra-druid-"));
after(() => rmSync(dir, { recursive: true, force: true }));
before(() => scaffold("infra-druid", { ProjectName: RELEASE }, dir));

function render(values, ...args) {
  const objects = helmTemplate(
    RELEASE,
    join(dir, "chart"),
    "--namespace",
    NAMESPACE,
    "--set",
    `deepStorage.bucket=data,deepStorage.indexLogsBucket=logs,${values}`,
    ...args,
  );
  const get = (kind, name) => objects.find((o) => o.kind === kind && o.metadata.name === name);
  const file = (configMap, name) => get("ConfigMap", configMap).data[name];
  /** Every pod Druid runs as: the five services and an ingestion task. */
  const templates = {
    ...Object.fromEntries(
      SERVICES.map((name) => [name, get("StatefulSet", `${RELEASE}-${name}`).spec.template]),
    ),
    task: yaml.load(file(`${RELEASE}-task-template`, "pod-template.yaml")).template,
  };
  const pick = (part) =>
    Object.fromEntries(Object.entries(templates).map(([pod, template]) => [pod, template[part]]));
  return { objects, get, file, pods: pick("spec"), podMetadata: pick("metadata") };
}

/** Whether a ServiceAccount may do something, by the Roles bound to it. */
function may({ objects, get }, account, verb, group, resource, name) {
  return objects
    .filter((o) => o.kind === "RoleBinding")
    .filter(({ subjects }) => subjects.some((s) => s.name === account && s.namespace === NAMESPACE))
    .flatMap(({ roleRef }) => get("Role", roleRef.name).rules)
    .some(
      (rule) =>
        rule.apiGroups.includes(group) &&
        rule.resources.includes(resource) &&
        rule.verbs.includes(verb) &&
        (!rule.resourceNames || rule.resourceNames.includes(name)),
    );
}

/** The Secrets the README has the reader create, each with its keys. */
function documentedSecrets() {
  const readme = readFileSync(join(dir, "README.md"), "utf-8");
  const secrets = {};
  for (const [, loop, command] of readme.matchAll(
    /(?:for name in ([\w ]+); do\n\s*)?kubectl create secret generic ((?:.*\\\n)*.*)/g,
  )) {
    const keys = [...command.matchAll(/--from-literal=(\w+)=/g)].map((match) => match[1]);
    const name = command.split(" ")[0].replaceAll('"', "");
    for (const part of loop?.split(" ") ?? [""]) secrets[name.replace("$name", part)] = keys;
  }
  return secrets;
}

/** The extension that has to be loaded for a setting to mean anything. */
const NEEDS = [
  [/^druid\.discovery\.type=k8s$/m, "druid-kubernetes-extensions"],
  [/^druid\.indexer\.runner\.type=k8s$/m, "druid-kubernetes-overlord-extensions"],
  [/^druid\.metadata\.storage\.type=postgresql$/m, "postgresql-metadata-storage"],
  [/^druid\.storage\.type=s3$/m, "druid-s3-extensions"],
  [/^druid\.auth\.authenticator\.\w+\.type=basic$/m, "druid-basic-security"],
  [/^druid\.client\.https\./m, "simple-client-sslcontext"],
  [/^druid\.emitter=prometheus$/m, "prometheus-emitter"],
];

for (const tls of [true, false]) {
  for (const metrics of [true, false]) {
    describe(`infra-druid with TLS ${tls ? "on" : "off"} and metrics ${metrics ? "on" : "off"}`, {
      skip: noHelm,
    }, () => {
      let chart;
      before(() => {
        chart = render(`tls.enabled=${tls},metrics.enabled=${metrics}`);
      });

      it("loads the extension behind every setting", () => {
        const settings = chart.objects
          .filter((o) => o.kind === "ConfigMap")
          .flatMap((o) => Object.values(o.data))
          .join("\n");
        const loaded = JSON.parse(settings.match(/^druid\.extensions\.loadList=(.*)$/m)[1]);
        const needed = NEEDS.filter(([setting]) => setting.test(settings)).map(([, name]) => name);
        assert.equal(needed.length, 5 + Number(tls) + Number(metrics));
        assert.deepEqual(
          needed.filter((name) => !loaded.includes(name)),
          [],
        );
      });

      it("names only what the chart brings or the README has the reader create", () => {
        const secrets = documentedSecrets();
        const issued = chart.objects
          .filter((o) => o.kind === "Certificate")
          .map((o) => o.spec.secretName);
        for (const [pod, { containers, volumes }] of Object.entries(chart.pods)) {
          for (const { name, valueFrom } of containers[0].env) {
            const ref = valueFrom?.secretKeyRef;
            if (ref) assert.ok(secrets[ref.name]?.includes(ref.key), `${pod}: ${name}`);
          }
          for (const { name, configMap, secret } of volumes) {
            if (configMap) assert.ok(chart.get("ConfigMap", configMap.name), `${pod}: ${name}`);
            if (secret) assert.ok(issued.includes(secret.secretName), `${pod}: ${name}`);
          }
        }
        assert.deepEqual(
          chart.objects.filter((o) => o.kind === "Secret"),
          [],
        );
      });

      it("lets every process do what it does with the Kubernetes API", () => {
        const lock = (service) => `${RELEASE}-leaderelection-${service}`;
        for (const [pod, { serviceAccountName: account }] of Object.entries(chart.pods)) {
          assert.ok(chart.get("ServiceAccount", account), `${pod}: ${account}`);
          for (const verb of ["list", "patch", "watch"]) {
            assert.ok(may(chart, account, verb, "", "pods"), `${pod}: ${verb} pods`);
          }
        }
        const account = (pod) => chart.pods[pod].serviceAccountName;
        for (const service of ["coordinator", "overlord"]) {
          assert.ok(may(chart, account("router"), "get", "", "configmaps", lock(service)));
          for (const verb of ["create", "get", "update"]) {
            assert.ok(may(chart, account(service), verb, "", "configmaps", lock(service)), verb);
          }
        }
        for (const verb of ["create", "delete", "get", "list", "watch"]) {
          assert.ok(may(chart, account("overlord"), verb, "batch", "jobs"), `${verb} jobs`);
        }
        assert.ok(may(chart, account("overlord"), "get", "", "pods/log"));
        assert.ok(!may(chart, account("task"), "create", "batch", "jobs"));
      });

      it("listens where the Service, the probes and the other processes call", () => {
        const setting = tls ? "tlsPort" : "plaintextPort";
        for (const name of SERVICES) {
          const [container] = chart.pods[name].containers;
          const { ports } = chart.get("Service", `${RELEASE}-${name}`).spec;
          const properties = chart.file(`${RELEASE}-${name}-conf`, "runtime.properties");
          assert.match(properties, new RegExp(`^druid\\.${setting}=${ports[0].port}$`, "m"));
          assert.equal(container.ports[0].containerPort, ports[0].port);
          for (const probe of ["startupProbe", "livenessProbe", "readinessProbe"]) {
            assert.equal(container[probe].httpGet.scheme, tls ? "HTTPS" : "HTTP", name);
          }
        }
      });

      it("starts a task the way the overlord and the image's script expect", () => {
        const { containers, restartPolicy, volumes } = chart.pods.task;
        const [container] = containers;
        const port = tls ? 8091 : 8100;
        const properties = chart.file(`${RELEASE}-task-conf`, "runtime.properties");
        // The overlord reads the log of this container and calls this port.
        assert.equal(container.name, "main");
        assert.equal(container.ports[0].containerPort, port);
        assert.match(properties, new RegExp(`^druid\\.(tls|plaintext)Port=${port}$`, "m"));
        // Without it a task takes its closed standard input for a dead parent.
        assert.match(properties, /^druid\.indexer\.runner\.type=k8s$/m);
        // /peon.sh reads the overlord's directory; the image's own files there
        // ask for a heap of 15 GB.
        const volume = volumes.find((v) => v.configMap?.name === `${RELEASE}-task-conf`).name;
        assert.equal(
          container.volumeMounts.find((mount) => mount.name === volume).mountPath,
          "/opt/druid/conf/druid/cluster/master/coordinator-overlord",
        );
        assert.equal(restartPolicy, "Never");
      });
    });
  }
}

describe("infra-druid with its network policy on", { skip: noHelm }, () => {
  const policies = (...args) => {
    const chart = render("networkPolicy.enabled=true", ...args);
    return { chart, cilium: chart.get("CiliumNetworkPolicy", RELEASE) };
  };

  it("holds every pod, an ingestion task's included", () => {
    const { chart } = policies();
    const { matchLabels } = chart.get("NetworkPolicy", RELEASE).spec.podSelector;
    for (const [pod, { labels }] of Object.entries(chart.podMetadata)) {
      for (const [label, value] of Object.entries(matchLabels)) {
        assert.equal(labels[label], value, `${pod}: ${label}`);
      }
    }
  });

  // To Cilium both are names and not addresses, so an ipBlock opens neither:
  // Druid loses the API it finds its processes through, and EKS its Pod
  // Identity credentials.
  it("opens the Kubernetes API and the node by name where Cilium runs", () => {
    const { chart, cilium } = policies("--api-versions", "cilium.io/v2/CiliumNetworkPolicy");
    assert.deepEqual(
      cilium.spec.egress.flatMap((rule) => rule.toEntities),
      ["kube-apiserver", "host"],
    );
    assert.deepEqual(
      cilium.spec.endpointSelector.matchLabels,
      chart.get("NetworkPolicy", RELEASE).spec.podSelector.matchLabels,
    );
    assert.equal(policies().cilium, undefined);
  });
});
