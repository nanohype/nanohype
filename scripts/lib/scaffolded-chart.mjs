//
// scaffolded-chart.mjs — scaffold a template to disk and render the Helm chart
// in it, for the suites that check what a chart says against what runs in it.

import { spawnSync } from "node:child_process";
import * as yaml from "js-yaml";
import { renderTemplate } from "../../sdk/dist/renderer.js";
import { LocalSource } from "../../sdk/dist/sources/local.js";
import { renderEntryTo } from "./render.mjs";

const source = new LocalSource({ rootDir: new URL("../..", import.meta.url).pathname });

/**
 * Why a suite that renders charts is skipped, or false. A laptop without Helm
 * still runs the other suites. CI has it, and a run there that skipped these
 * would report a pass over nothing.
 */
export const noHelm =
  process.env.CI || spawnSync("helm", ["version", "--short"]).status === 0
    ? false
    : "helm is not installed";

/** Scaffold a template with these values into a directory. */
export async function scaffold(template, values, into) {
  const { ok, why } = await renderEntryTo(source, renderTemplate, template, into, values);
  if (!ok) throw new Error(`${template}: ${why}`);
}

/** Every document of a YAML text, without the empty ones. */
export const documents = (text) => yaml.loadAll(text).filter(Boolean);

/** The objects `helm template <release> <chart> ...args` renders. */
export function helmTemplate(release, chart, ...args) {
  const run = spawnSync("helm", ["template", release, chart, ...args], { encoding: "utf-8" });
  if (run.status !== 0) throw new Error(`helm template ${chart}: ${run.error ?? run.stderr}`);
  return documents(run.stdout);
}
