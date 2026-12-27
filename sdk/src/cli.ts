/**
 * The `nanohype` command: what it takes, what it says and what it writes.
 *
 * `run` gets the arguments and returns the exit code. It never ends the
 * process, so a test can run a whole command; src/bin/nanohype.ts does that.
 */

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createInterface } from "node:readline";
import { parseArgs } from "node:util";
import * as yaml from "js-yaml";
import { renderComposite } from "./composite.js";
import { NanohypeError } from "./errors.js";
import { resolveWithin } from "./paths.js";
import { renderTemplate } from "./renderer.js";
import type { CatalogSource } from "./source.js";
import { GitHubSource } from "./sources/github.js";
import { LocalSource } from "./sources/local.js";
import type {
  CompositeManifest,
  CompositeRenderResult,
  RenderResult,
  SkeletonFile,
  TemplateManifest,
} from "./types.js";
import { validateCompositeManifest, validateManifest } from "./validator.js";

const HELP = `nanohype — scaffold projects from nanohype templates

USAGE
  nanohype scaffold <name>                  Scaffold a template
  nanohype scaffold --composite <name>      Scaffold a composite
  nanohype list                             List available templates
  nanohype list --composites                List available composites
  nanohype validate <path>                  Validate a template.yaml

FLAGS
  --var Key=value       Set a template variable (repeatable)
  --output, -o <dir>    Output directory (default: ./<ProjectName> or ./<name>)
  --force               Replace files that are already in the output directory
  --ref <version>       Catalog version: a commit, tag or branch (default: main)
  --local <path>        Use local filesystem source instead of GitHub
  --token <token>       GitHub token (or set GITHUB_TOKEN env var)
  --help, -h            Show this help message

EXAMPLES
  nanohype scaffold agentic-loop --var ProjectName=my-agent
  nanohype scaffold agentic-loop --ref 985a2ae --var ProjectName=my-agent
  nanohype scaffold agentic-loop --local .. --var ProjectName=my-agent -o ./out
  nanohype scaffold --composite ai-web-app --local .. --var ProjectName=myapp
  nanohype list --local /path/to/nanohype
  nanohype validate templates/go-cli/template.yaml`;

// ── Arg parsing ──────────────────────────────────────────────────────

const OPTIONS = {
  var: { type: "string", multiple: true },
  output: { type: "string", short: "o" },
  force: { type: "boolean" },
  ref: { type: "string" },
  local: { type: "string" },
  token: { type: "string" },
  composite: { type: "boolean" },
  composites: { type: "boolean" },
  help: { type: "boolean", short: "h" },
} as const;

type Args = ReturnType<typeof parse>;

function parse(argv: string[]) {
  const { values, positionals } = parseStrictly(argv);
  const [command = "", name = "", extra] = positionals;
  if (extra !== undefined) {
    throw new NanohypeError(`Unexpected argument '${extra}' (a value with spaces needs quotes)`);
  }
  return { ...values, command, name, vars: Object.fromEntries((values.var ?? []).map(parseVar)) };
}

/**
 * An option nobody declared is refused rather than skipped: with a mistyped
 * `--ref` skipped, the run would read main and look like a success.
 */
function parseStrictly(argv: string[]) {
  try {
    return parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    // Node goes on to explain how to pass an argument that starts with a dash,
    // and no command here takes one.
    const [reason] = messageOf(err).split(/\.?\s+To specify/);
    throw new NanohypeError(`${reason}\nSee nanohype --help.`);
  }
}

function parseVar(raw: string): [string, string] {
  const eq = raw.indexOf("=");
  if (eq === -1) {
    throw new NanohypeError(`Invalid --var format: ${raw} (expected Key=value)`);
  }
  return [raw.slice(0, eq), raw.slice(eq + 1)];
}

const messageOf = (err: unknown): string => (err instanceof Error ? err.message : String(err));

// ── Source resolution ────────────────────────────────────────────────

/**
 * Where the templates come from, and at which commit when that is GitHub.
 *
 * A branch moves, and GitHub serves its files from a cache that can lag behind
 * it. So the ref is looked up once and everything is read at the commit it
 * names: the files of a run belong together, and the commit is what gets the
 * same ones again.
 */
async function openSource(args: Args): Promise<{ source: CatalogSource; commit?: string }> {
  // `--ref "$VERSION"` with VERSION unset must not come to mean main.
  for (const option of ["ref", "local"] as const) {
    if (args[option] === "") throw new NanohypeError(`--${option} is empty`);
  }
  if (args.local) {
    if (args.ref) {
      throw new NanohypeError("--ref reads GitHub and --local reads a folder. Use one of them.");
    }
    return { source: new LocalSource({ rootDir: resolve(args.local) }) };
  }
  const token = args.token || process.env.GITHUB_TOKEN;
  const commit = await new GitHubSource({ token, ref: args.ref }).resolveCommit();
  return { source: new GitHubSource({ token, ref: commit }), commit };
}

// ── Variables ────────────────────────────────────────────────────────

function prompt(question: string): Promise<string> {
  const rl = createInterface({ input: process.stdin, output: process.stderr });
  return new Promise((res, rej) => {
    rl.once("close", () => rej(new NanohypeError(`\nNo answer to: ${question.trim()}`)));
    rl.question(question, (answer) => {
      res(answer.trim());
      rl.close();
    });
  });
}

/** The values to render with: those from --var, and an answer for each required one it lacks. */
async function collectValues(
  { name, variables }: TemplateManifest | CompositeManifest,
  vars: Record<string, string>,
): Promise<Record<string, string | boolean | number>> {
  // Before anything about a missing variable, because a mistyped name is
  // often why one is missing. A derived variable is known but takes no value;
  // the resolver says so to whoever gives it one.
  const unknown = Object.keys(vars).filter((key) => !variables.some((v) => v.name === key));
  if (unknown.length > 0) {
    const takes = variables.filter((v) => !v.derived).map((v) => v.name);
    console.error(
      `warn: Not a variable of ${name}: ${unknown.join(", ")}. It takes: ${takes.join(", ")}`,
    );
  }

  const values: Record<string, string | boolean | number> = { ...vars };
  for (const v of variables) {
    if (v.name in values) continue;
    if (v.default !== undefined) continue;
    if (!v.required) continue;
    if (!process.stdin.isTTY) {
      throw new NanohypeError(`Missing required variable: ${v.name}`);
    }
    const answer = await prompt(`${v.prompt || v.name} (${v.description}): `);
    values[v.name] =
      v.type === "bool" ? answer === "true" : v.type === "int" ? parseInt(answer, 10) : answer;
  }
  return values;
}

// ── Writing ──────────────────────────────────────────────────────────

/** How many files a refusal names before it only counts them. */
const MAX_NAMED = 10;

/**
 * Write the files, or none of them: if one would replace something else that
 * is already there, that is an error unless `force` is set. A file that already
 * holds the same bytes is in nobody's way.
 */
async function writeFiles(outDir: string, files: SkeletonFile[], force?: boolean): Promise<void> {
  // The renderer already refuses a path that leaves the render root. This is
  // the same question asked against the directory the user actually named,
  // which is the only place it can be answered for certain — and it is the
  // last step before a name reaches the disk.
  const targets = files.map((file) => ({ ...file, dest: resolveWithin(outDir, file.path) }));

  if (!force) {
    const taken: string[] = [];
    for (const { path, content, dest } of targets) {
      if (await holdsSomethingElse(dest, content)) taken.push(path);
    }
    if (taken.length > 0) {
      const named = taken.slice(0, MAX_NAMED).map((path) => `  ${path}`);
      if (taken.length > MAX_NAMED) named.push(`  and ${taken.length - MAX_NAMED} more`);
      throw new NanohypeError(
        [
          `Nothing was written. These are already in ${outDir}, with other content:`,
          ...named,
          "Choose another folder with -o, or replace them with --force.",
        ].join("\n"),
      );
    }
  }

  for (const { content, dest } of targets) {
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, content, "utf-8");
  }
}

async function holdsSomethingElse(dest: string, content: string): Promise<boolean> {
  try {
    return !(await readFile(dest)).equals(Buffer.from(content, "utf-8"));
  } catch (err) {
    // Any other failure is a path something occupies: a folder where the file
    // should go, or a file where one of its folders should.
    return (err as NodeJS.ErrnoException).code !== "ENOENT";
  }
}

// ── Commands ─────────────────────────────────────────────────────────

async function scaffold(args: Args): Promise<void> {
  const { name, vars } = args;
  if (!name) {
    throw new NanohypeError(
      "Usage: nanohype scaffold <name> [--composite] [--var K=V] [-o dir] [--ref version]",
    );
  }

  const { source, commit } = await openSource(args);
  let result: RenderResult;
  let entries: CompositeRenderResult["entries"] = [];
  let defaultDir = name;

  if (args.composite) {
    const manifest = await source.fetchComposite(name);
    const composed = await renderComposite(manifest, await collectValues(manifest, vars), source);
    result = composed;
    entries = composed.entries;
  } else {
    const { manifest, files } = await source.fetchTemplate(name);
    const values = await collectValues(manifest, vars);
    result = renderTemplate(manifest, files, values);
    defaultDir = String(values.ProjectName || name);
  }

  const outDir = resolve(args.output || `./${defaultDir}`);
  await writeFiles(outDir, result.files, args.force);

  console.log(`${result.files.length} files written to ${outDir}`);
  if (commit) console.log(`  Catalog version: ${commit} (pass it to --ref to get it again)`);
  if (entries.length > 0) {
    console.log(
      `Composed ${entries.length} templates: ${entries.map((e) => e.template).join(", ")}`,
    );
  }
  for (const w of result.warnings) console.log(`  warn: ${w}`);
  for (const h of result.hooks.post) console.log(`  Run post-scaffold hook: ${h.run}`);
}

async function list(args: Args): Promise<void> {
  const { source } = await openSource(args);

  if (args.composites) {
    const entries = await source.listComposites();
    if (entries.length === 0) {
      console.log("No composites found.");
      return;
    }
    const nameW = Math.max(4, ...entries.map((e) => e.name.length));
    const dispW = Math.max(7, ...entries.map((e) => e.displayName.length));
    console.log(`${"NAME".padEnd(nameW)}  ${"DISPLAY".padEnd(dispW)}  TEMPLATES  TAGS`);
    for (const e of entries) {
      console.log(
        `${e.name.padEnd(nameW)}  ${e.displayName.padEnd(dispW)}  ${String(e.templateCount).padStart(9)}  ${e.tags.join(", ")}`,
      );
    }
  } else {
    const entries = await source.listTemplates();
    if (entries.length === 0) {
      console.log("No templates found.");
      return;
    }
    const nameW = Math.max(4, ...entries.map((e) => e.name.length));
    const dispW = Math.max(7, ...entries.map((e) => e.displayName.length));
    console.log(`${"NAME".padEnd(nameW)}  ${"DISPLAY".padEnd(dispW)}  TAGS`);
    for (const e of entries) {
      console.log(`${e.name.padEnd(nameW)}  ${e.displayName.padEnd(dispW)}  ${e.tags.join(", ")}`);
    }
  }
}

async function validate(args: Args): Promise<void> {
  if (!args.name) {
    throw new NanohypeError("Usage: nanohype validate <path-to-template.yaml>");
  }

  const absPath = resolve(args.name);
  let text: string;
  try {
    text = await readFile(absPath, "utf-8");
  } catch {
    throw new NanohypeError(`Cannot read file: ${absPath}`);
  }

  const doc = yaml.load(text) as Record<string, unknown>;

  try {
    if (doc.kind === "composite") {
      validateCompositeManifest(doc as unknown as CompositeManifest);
      console.log(`PASS  ${absPath} (composite)`);
    } else {
      validateManifest(doc as unknown as TemplateManifest);
      console.log(`PASS  ${absPath}`);
    }
  } catch (err) {
    throw new NanohypeError(`FAIL  ${absPath}\n  ${messageOf(err)}`);
  }
}

// ── Main ─────────────────────────────────────────────────────────────

/** Run one command, `argv` being what follows its name, and return the exit code. */
export async function run(argv: string[]): Promise<number> {
  try {
    const args = parse(argv);
    if (args.help || !args.command) {
      console.log(HELP);
      return args.help ? 0 : 1;
    }

    switch (args.command) {
      case "scaffold":
        await scaffold(args);
        return 0;
      case "list":
        await list(args);
        return 0;
      case "validate":
        await validate(args);
        return 0;
      default:
        console.error(`Unknown command: ${args.command}`);
        console.log(HELP);
        return 1;
    }
  } catch (err) {
    console.error(messageOf(err));
    return 1;
  }
}
