import { readdirSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { NanohypeError } from "../src/errors.js";
import { LocalSource } from "../src/sources/local.js";
import {
  isStandardName,
  loadStandard,
  loadStandards,
  QUALITY_DIMENSIONS,
  STANDARD_NAMES,
} from "../src/standards.js";
import type { Standards } from "../src/types.js";

const CATALOG_ROOT = resolve(import.meta.dirname, "..", "..");

describe("loadStandard", () => {
  const source = new LocalSource({ rootDir: CATALOG_ROOT });

  it("loads language-toolchain and exposes per-language commands", async () => {
    const s = await loadStandard(source, "language-toolchain");
    expect(s.kind).toBe("nanohype/standards/language-toolchain");
    if (s.kind !== "nanohype/standards/language-toolchain") throw new Error("kind narrow");
    expect(Object.keys(s.content.toolchains)).toContain("typescript");
    expect(s.content.toolchains.typescript.test).toBe("npm test");
    expect(s.content.toolchains.python.test).toBe("pytest");
  });

  it("loads version-currency with rules and registries", async () => {
    const s = await loadStandard(source, "version-currency");
    if (s.kind !== "nanohype/standards/version-currency") throw new Error("kind narrow");
    expect(s.content.rules.length).toBeGreaterThan(0);
    expect(s.content.registries.typescript).toContain("npm");
    expect(s.content.accepted_pin_reasons).toContain("security hold");
  });

  it("loads platform-tenant-contract with required artifacts and severity-bearing rules", async () => {
    const s = await loadStandard(source, "platform-tenant-contract");
    if (s.kind !== "nanohype/standards/platform-tenant-contract") throw new Error("kind narrow");
    expect(s.content.required_artifacts.length).toBeGreaterThan(0);
    expect(s.content.platform_cr_shape.kind).toBe("Platform");
    expect(s.content.otel_resource_attrs.some((a) => a.name === "agents.tenant")).toBe(true);
    // A violation of the first three breaks the operator-owned identity
    // binding, and the cluster refuses the objects of the last two at
    // admission, so these are the ones that reject.
    const rejects = s.content.rules.filter((r) => r.severity === "reject").map((r) => r.id);
    expect(rejects).toEqual([
      "no-chart-iam-role",
      "no-chart-serviceaccount",
      "no-role-arn-annotation",
      "no-chart-egress",
      "no-chart-external-secret",
    ]);
  });

  it("loads llm-policy with Bedrock as primary and Claude as default", async () => {
    const s = await loadStandard(source, "llm-policy");
    if (s.kind !== "nanohype/standards/llm-policy") throw new Error("kind narrow");
    expect(s.content.primary_provider).toBe("AWS Bedrock");
    // Every declared tier is a cross-region inference-profile ID, geo prefix and
    // all. The current Claude family is INFERENCE_PROFILE-only on Bedrock, so a
    // bare `anthropic.`-prefixed ID names a model that cannot be invoked.
    expect(s.content.models.default).toMatch(/^us\.anthropic\.claude-sonnet/);
    for (const id of Object.values(s.content.models)) {
      expect(id).toMatch(/^(?:us|eu|jp|ap|apac|global)\.anthropic\./);
    }
    // Exactly one region, not merely one that contains us-east-1. The deploy
    // accounts' SCP denies every non-global action outside it, so a second
    // entry names a region nothing can deploy to, and a `toContain` assertion
    // passes with that entry listed first.
    expect(s.content.regions_preferred).toEqual(["us-east-1"]);
    // The two requirements whose violation breaks the deployed workload reject.
    const rejects = s.content.requirements.filter((r) => r.severity === "reject").map((r) => r.id);
    expect(rejects).toEqual(["iam-role-auth", "inference-profile-required"]);
    // iam-role-auth carries one clause per deployment, and a grader reads both
    // from the summary: on the substrate the application holds no model
    // credential and calls its Platform's ModelGateway; off it, the application
    // assumes an IAM role, and a browser app, which cannot, calls a gateway
    // through a port-forward its user opens, since the gateway authenticates
    // no caller. Neither clause admits a provider key, and no brief opens one.
    const auth = s.content.requirements.find((r) => r.id === "iam-role-auth")?.summary ?? "";
    expect(auth).toMatch(/holds no model credential/);
    expect(auth).toMatch(/Platform's ModelGateway/);
    expect(auth).toMatch(/IAM role it assumes/);
    expect(auth).toMatch(/GitHub OIDC federation on a CI runner/);
    expect(auth).toMatch(
      /A browser app, which cannot assume a role, calls a ModelGateway endpoint/,
    );
    expect(auth).toMatch(
      /reaches it only through a port-forward its user opens, which the cluster authorizes as that user/,
    );
    expect(auth).toMatch(/No provider API key is permitted in code, env vars or secrets/);
    expect(auth).toMatch(/no intake brief makes an exception/);
    expect(auth).not.toMatch(/keychain|permitted only/);
    // A model of another family needs the brief to name it wherever the build
    // runs, and is reached the way Claude is, so applies_to scopes no clause
    // of it to the substrate.
    const direct =
      s.content.requirements.find((r) => r.id === "no-default-non-anthropic")?.summary ?? "";
    expect(direct).toMatch(/only when the intake brief names it/);
    expect(direct).toMatch(
      /through a ModelGateway route or through Bedrock, never with a provider key/,
    );
    expect(direct).toMatch(/Never default to GPT/);
    expect(s.applies_to).not.toMatch(/no-default-non-anthropic/);
  });

  it("loads quality-rubric-dimensions with ten named dimensions", async () => {
    const s = await loadStandard(source, "quality-rubric-dimensions");
    if (s.kind !== "nanohype/standards/quality-rubric-dimensions") throw new Error("kind narrow");
    // QUALITY_DIMENSIONS is the SDK's copy of these ids, and QualityDimension is
    // derived from it, so the copy is held to the file rather than trusted.
    expect(s.content.dimensions.map((d) => d.id)).toEqual([...QUALITY_DIMENSIONS]);
  });

  it("loads testing-rubric with a coverage floor and enforcement rules", async () => {
    const s = await loadStandard(source, "testing-rubric");
    if (s.kind !== "nanohype/standards/testing-rubric") throw new Error("kind narrow");
    expect(s.content.coverage_floor.branches).toBeGreaterThanOrEqual(60);
    expect(s.content.coverage_floor.lines).toBeGreaterThanOrEqual(75);
    expect(s.content.rules.length).toBeGreaterThan(0);
    expect(s.content.rules.some((r) => r.id === "typecheck-includes-tests")).toBe(true);
  });

  it("loads observability-slo with SLI types, burn-rate windows, and dashboard rows", async () => {
    const s = await loadStandard(source, "observability-slo");
    if (s.kind !== "nanohype/standards/observability-slo") throw new Error("kind narrow");
    expect(s.content.principles.golden_signals).toEqual(
      expect.arrayContaining(["latency", "traffic", "errors", "saturation"]),
    );
    expect(s.content.slo.window_days).toBe(30);
    expect(s.content.slo.sli_types.some((t) => t.id === "availability")).toBe(true);
    expect(s.content.burn_rate_alerts.windows.some((w) => w.severity === "page")).toBe(true);
    expect(s.content.dashboard_requirements.required_rows.some((r) => r.id === "slo")).toBe(true);
  });

  it("loads seo-baseline with the apex canonical rule, required files, and head tags", async () => {
    const s = await loadStandard(source, "seo-baseline");
    if (s.kind !== "nanohype/standards/seo-baseline") throw new Error("kind narrow");
    expect(s.content.canonical_host.rule).toBe("apex");
    expect(s.content.gsc.property_type).toBe("url-prefix");
    expect(s.content.gsc.verification).toBe("meta-tag");
    expect(s.content.required_files.some((f) => f.path === "/sitemap.xml")).toBe(true);
    expect(s.content.head_tags.some((t) => t.id === "canonical" && t.required)).toBe(true);
    expect(s.content.rules.some((r) => r.id === "apex-canonical" && r.severity === "reject")).toBe(
      true,
    );
  });

  it("loads documentation-voice with cited references and the four original rules", async () => {
    const s = await loadStandard(source, "documentation-voice");
    if (s.kind !== "nanohype/standards/documentation-voice") throw new Error("kind narrow");
    expect(s.content.the_test).toMatch(/each sentence/i);

    // The standard's credibility rests on citing published authorities rather
    // than inventing a house style, so the delegation is asserted, not assumed.
    const refs = s.content.normative_references.map((r) => r.id);
    expect(refs).toEqual(expect.arrayContaining(["google-devdocs-style", "okf", "diataxis"]));

    // Every rule declares where it comes from — `refines` for one that narrows
    // a cited standard, `origin` for one this stack owns. A rule carrying
    // neither is a rule nobody can trace.
    for (const rule of s.content.rules) {
      expect(rule.refines ?? rule.origin).toBeDefined();
    }
    const owned = s.content.rules.filter((r) => r.origin === "nanohype").map((r) => r.id);
    expect(owned).toEqual([
      "rationale-survives",
      "no-self-defense",
      "product-voice",
      "named-things-resolve",
    ]);

    // The method section states what the standard cannot enforce. Dropping it
    // would leave the standard implying grep coverage it does not have, which
    // is the failure it exists to name.
    expect(s.content.method.summary).toMatch(/unenforceable by pattern matching/i);
  });

  it("loads agent-access with a classified roster and a probe over the classes it admits", async () => {
    const s = await loadStandard(source, "agent-access");
    if (s.kind !== "nanohype/standards/agent-access") throw new Error("kind narrow");
    expect(s.grades).toEqual(["ai_systems"]);
    const tokens = s.content.agent_fetchers.map((f) => f.token);
    expect(tokens).toEqual(
      expect.arrayContaining([
        "meta-webindexer",
        "meta-externalfetcher",
        "OAI-SearchBot",
        "ChatGPT-User",
        "Claude-SearchBot",
        "Claude-User",
      ]),
    );
    // The probe sends the tokens of the classes a site must admit, and never a
    // training token, which a site is free to block.
    expect(s.content.probe.classes).toEqual(["search-index", "user-initiated"]);
    expect(s.content.probe.paths).toEqual(["/", "/robots.txt"]);
    for (const f of s.content.agent_fetchers) {
      expect(f.docs).toMatch(/^https:\/\//);
    }
    expect(s.content.rules.every((r) => r.severity === "reject")).toBe(true);
  });

  it("throws NanohypeError when the standard is missing", async () => {
    const broken = new LocalSource({ rootDir: "/tmp/nonexistent-nanohype-standards" });
    await expect(loadStandard(broken, "llm-policy")).rejects.toBeInstanceOf(NanohypeError);
  });
});

describe("loadStandards (bundle)", () => {
  const source = new LocalSource({ rootDir: CATALOG_ROOT });

  it("returns every standard under its canonical name slot", async () => {
    const bundle: Standards = await loadStandards(source);
    expect(bundle["language-toolchain"].kind).toBe("nanohype/standards/language-toolchain");
    expect(bundle["version-currency"].kind).toBe("nanohype/standards/version-currency");
    expect(bundle["platform-tenant-contract"].kind).toBe(
      "nanohype/standards/platform-tenant-contract",
    );
    expect(bundle["llm-policy"].kind).toBe("nanohype/standards/llm-policy");
    expect(bundle["quality-rubric-dimensions"].kind).toBe(
      "nanohype/standards/quality-rubric-dimensions",
    );
    expect(bundle["testing-rubric"].kind).toBe("nanohype/standards/testing-rubric");
    expect(bundle["observability-slo"].kind).toBe("nanohype/standards/observability-slo");
    expect(bundle["seo-baseline"].kind).toBe("nanohype/standards/seo-baseline");
    expect(bundle["documentation-voice"].kind).toBe("nanohype/standards/documentation-voice");
    expect(bundle["agent-access"].kind).toBe("nanohype/standards/agent-access");
  });

  it("gives every standard an applies_to and grades drawn from the published dimensions", async () => {
    const bundle: Standards = await loadStandards(source);
    const dimensions = new Set<string>(
      bundle["quality-rubric-dimensions"].content.dimensions.map((d) => d.id),
    );
    for (const [name, standard] of Object.entries(bundle)) {
      expect(standard.applies_to.length, name).toBeGreaterThan(0);
      for (const g of standard.grades) expect(dimensions.has(g), `${name}: ${g}`).toBe(true);
      // The rubric defines the dimensions; every other standard lands on one.
      expect(standard.grades.length === 0, name).toBe(name === "quality-rubric-dimensions");
    }
  });
});

describe("STANDARD_NAMES", () => {
  // STANDARD_NAMES is a hand-maintained list of the files sitting on disk
  // beside it, and a hand-maintained list of anything drifts from the thing it
  // describes. The drift is silent in the direction that matters: add a
  // standard without adding its name and loadStandards returns a bundle missing
  // a field every consumer believes is there, with no error anywhere.
  //
  // So the list is compared to the directory rather than trusted. Counting is
  // cheap; remembering is not.
  it("names exactly the files in standards/", () => {
    const onDisk = readdirSync(resolve(CATALOG_ROOT, "standards"))
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.replace(/\.json$/, ""))
      .sort();

    expect([...STANDARD_NAMES].sort()).toEqual(onDisk);
  });

  it("finds a non-trivial number of them", () => {
    // A standards directory that failed to read would make the comparison above
    // pass against an empty list on both sides.
    expect(STANDARD_NAMES.length).toBeGreaterThan(5);
  });
});

describe("isStandardName", () => {
  it("accepts every published standard name", () => {
    for (const name of STANDARD_NAMES) {
      expect(isStandardName(name)).toBe(true);
    }
  });

  it("rejects anything outside the published set", () => {
    expect(isStandardName("bogus")).toBe(false);
    expect(isStandardName("../package")).toBe(false);
    expect(isStandardName(42)).toBe(false);
    expect(isStandardName(undefined)).toBe(false);
  });
});
