import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import * as yaml from "js-yaml";
import { documents, helmTemplate, noHelm, scaffold } from "../lib/scaffolded-chart.mjs";

// A service template and the tenant chart meet for the first time in a
// consumer's repository: the chart probes a path, passes a port and draws a
// metric that the service has to have, and the cluster refuses a chart that
// brings what the operator owns. Each side passes its own checks with the
// other one wrong, and the consumer finds out on the first sync.
//
// So this scaffolds both the way k8s-app-tenant's README says, renders the
// chart for every environment, and compares the two.

const ROOT = new URL("../..", import.meta.url).pathname;
const contract = JSON.parse(
  readFileSync(join(ROOT, "standards/platform-tenant-contract.json"), "utf-8"),
);

const APP = "orders";
const ENVIRONMENTS = ["development", "staging", "production"];
/** The templates k8s-app-tenant's README names as answering both probes, with the settings it gives. */
const SERVICES = [
  { template: "ts-service", values: { ProjectName: APP } },
  { template: "agentic-loop", values: { ProjectName: APP, PlatformName: APP } },
];
const CHART_VALUES = {
  AppName: APP,
  AppMetric: "http",
  Tenant: "shop",
  Image: `ghcr.io/nanohype/${APP}`,
  Port: "3000",
  ChartPath: "infra/chart",
};

const dir = mkdtempSync(join(tmpdir(), "tenant-chart-"));
after(() => rmSync(dir, { recursive: true, force: true }));

const read = (...path) => readFileSync(join(dir, ...path), "utf-8");

function renderChart(environment) {
  const chart = join(dir, "infra/chart");
  const values = join(chart, `values-${environment}.yaml`);
  return helmTemplate(APP, chart, "--namespace", `tenants-${APP}`, "--values", values);
}

/** Every TypeScript source of a scaffolded service, without its tests. */
function sources(path) {
  return readdirSync(path, { recursive: true })
    .filter((file) => file.endsWith(".ts") && !file.includes("__tests__"))
    .map((file) => readFileSync(join(path, file), "utf-8"))
    .join("\n");
}

/** The metrics a dashboard's panels read, without the panels that call themselves optional. */
function drawnMetrics({ templating, panels }) {
  const prefix = templating.list.find(({ name }) => name === "metric").query;
  const names = panels
    .filter(({ description }) => !/Remove if the app does not emit/.test(description ?? ""))
    .flatMap(({ targets }) => targets ?? [])
    .flatMap(({ expr }) => [...expr.matchAll(/\$\{metric\}(\w+)/g)])
    .map((match) => prefix + match[1].replace(/_(bucket|count|sum)$/, ""));
  return [...new Set(names)];
}

before(async () => {
  await scaffold("k8s-app-tenant", CHART_VALUES, join(dir, "infra"));
  for (const { template, values } of SERVICES)
    await scaffold(template, values, join(dir, template));
});

/** How a rendered chart breaks each rule the contract rejects on. */
const BREAKS = {
  // ACK's iam.services.k8s.aws and Crossplane's iam.aws.*.
  "no-chart-iam-role": (o) => o.apiVersion.startsWith("iam."),
  "no-chart-serviceaccount": (o) => o.kind === "ServiceAccount",
  "no-role-arn-annotation": (o) => JSON.stringify(o).includes("eks.amazonaws.com/role-arn"),
  "no-chart-egress": (o) =>
    o.apiVersion.startsWith("cilium.io/") ||
    (o.kind === "NetworkPolicy" &&
      (o.spec.egress || !o.spec.policyTypes || o.spec.policyTypes.includes("Egress"))),
  "no-chart-external-secret": (o) => /external-secrets\.io\//.test(o.apiVersion),
};

describe("the tenant chart, as the cluster sees it", { skip: noHelm }, () => {
  it("has a check here for every rule the contract rejects on", () => {
    const rejects = contract.content.rules
      .filter((rule) => rule.severity === "reject")
      .map((rule) => rule.id);
    assert.deepEqual(Object.keys(BREAKS).sort(), rejects.sort());
  });

  for (const environment of ENVIRONMENTS) {
    it(`breaks none of them in ${environment}`, () => {
      const objects = renderChart(environment);
      assert.ok(objects.some((o) => o.kind === "NetworkPolicy"));
      for (const [rule, breaks] of Object.entries(BREAKS)) {
        assert.deepEqual(
          objects.filter(breaks).map((o) => `${o.kind}/${o.metadata.name}`),
          [],
          rule,
        );
      }
    });

    it(`runs a pod the restricted namespace admits in ${environment}`, () => {
      const { spec } = renderChart(environment).find((o) => o.kind === "Deployment").spec.template;
      assert.equal(spec.serviceAccountName, "tenant-runtime");
      assert.equal(spec.securityContext.runAsNonRoot, true);
      assert.equal(spec.securityContext.seccompProfile.type, "RuntimeDefault");
      for (const { name, securityContext, resources } of spec.containers) {
        assert.equal(securityContext.allowPrivilegeEscalation, false, name);
        assert.equal(securityContext.readOnlyRootFilesystem, true, name);
        assert.deepEqual(securityContext.capabilities.drop, ["ALL"], name);
        assert.ok(
          resources.requests.cpu && resources.requests.memory && resources.limits.memory,
          name,
        );
      }
    });
  }
});

describe("the tenant chart and the service it runs", { skip: noHelm }, () => {
  for (const { template } of SERVICES) {
    it(`asks ${template} on the port it is told to listen on, for routes it has`, () => {
      const objects = renderChart("production");
      const [container] = objects.find((o) => o.kind === "Deployment").spec.template.spec
        .containers;
      const [service] = objects.find((o) => o.kind === "Service").spec.ports;
      const code = sources(join(dir, template, "src"));
      const routes = [...code.matchAll(/\.get\("(\/[^"]*)"/g)].map((match) => match[1]);
      const port = Number(container.env.find(({ name }) => name === "PORT").value);

      assert.equal(port, container.ports[0].containerPort);
      assert.ok(service.targetPort === port || service.targetPort === container.ports[0].name);
      for (const probe of [container.livenessProbe, container.readinessProbe]) {
        assert.ok(probe.httpGet.port === port || probe.httpGet.port === container.ports[0].name);
        assert.ok(
          routes.includes(probe.httpGet.path),
          `${template} has no route ${probe.httpGet.path}: ${routes}`,
        );
      }
    });

    it(`draws request metrics ${template} emits`, () => {
      const code = sources(join(dir, template, "src"));
      const emitted = [...code.matchAll(/\.create\w+\("(\w+)"/g)].map((match) => match[1]);
      const drawn = drawnMetrics(JSON.parse(read("infra/chart/dashboards", `${APP}.json`)));
      assert.ok(drawn.length >= 3, `the dashboard reads ${drawn}`);
      assert.deepEqual(
        drawn.filter((name) => !emitted.includes(name)),
        [],
      );
    });
  }
});

describe("the files that deliver the tenant chart", () => {
  it("puts every platform object where the operator looks for it, under one name", () => {
    const objects = documents(read("infra/platform.yaml"));
    assert.deepEqual(objects.map((o) => o.kind).sort(), [
      "BudgetPolicy",
      "ModelGateway",
      "Platform",
    ]);
    for (const { kind, metadata } of objects) {
      assert.equal(metadata.namespace, contract.content.platform_cr_shape.metadata.namespace, kind);
    }
    const platform = objects.find((o) => o.kind === "Platform");
    assert.equal(platform.metadata.name, APP);
    assert.equal(
      platform.spec.budget.name,
      objects.find((o) => o.kind === "BudgetPolicy").metadata.name,
    );
  });

  it("syncs the chart from where it lies, into the namespace and project the operator makes", () => {
    const { spec } = yaml.load(read("infra/gitops/applicationset-entry.yaml")).spec.template;
    assert.equal(spec.project, APP);
    assert.equal(spec.destination.namespace, `tenants-${APP}`);
    assert.ok(existsSync(join(dir, spec.source.path, "Chart.yaml")), spec.source.path);
    for (const file of spec.source.helm.valueFiles) {
      for (const environment of ENVIRONMENTS) {
        const name = file.replace(/{{.*?}}/, environment);
        assert.ok(existsSync(join(dir, spec.source.path, name)), name);
      }
    }
  });
});
