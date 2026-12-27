import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { run } from "../src/cli.js";

// ── A catalog of one template and one composite ──────────────────────

const template = (variables = "") => `
apiVersion: nanohype/v1
name: greeter
displayName: Greeter
description: Says hello
version: 0.1.0
tags: [demo, text]
variables:
  - name: ProjectName
    type: string
    placeholder: __PROJECT_NAME__
    description: Name of the project
    required: true
  - name: Greeting
    type: string
    placeholder: __GREETING__
    description: What it says
    default: Hello
  - name: Title
    type: string
    placeholder: __TITLE__
    description: Follows from the others
    default: "\${Greeting} \${ProjectName}"
    derived: true
${variables}
hooks:
  post:
    - name: install-dependencies
      description: Install what it needs
      run: npm install
`;

const COMPOSITE = `
apiVersion: nanohype/v1
kind: composite
name: pair
displayName: Pair
description: Two greeters
version: 0.1.0
tags: [demo]
variables:
  - name: ProjectName
    type: string
    placeholder: __PROJECT_NAME__
    description: Name of the project
    required: true
templates:
  - template: greeter
    root: true
    variables: { ProjectName: "\${ProjectName}" }
  - template: greeter
    path: second
    variables: { ProjectName: "\${ProjectName}-two" }
`;

type Tree = Record<string, string>;

const tree = (says: string): Tree => ({
  "templates/greeter/template.yaml": template(),
  "templates/greeter/skeleton/README.md": "# __PROJECT_NAME__\n",
  "templates/greeter/skeleton/src/__PROJECT_NAME__.txt": `__GREETING__, ${says}\n`,
  "composites/pair.yaml": COMPOSITE,
});

const OLD = "a".repeat(40);
const NEW = "b".repeat(40);
const COMMITS: Record<string, Tree> = { [OLD]: tree("old"), [NEW]: tree("new") };
const REFS: Record<string, string> = { main: NEW, "release/1.0": OLD, [OLD.slice(0, 7)]: OLD };

/** GitHub, for the repository above. It has no file under a branch name, only under a commit. */
async function github(input: string | URL | Request): Promise<Response> {
  const url = new URL(String(input));
  const [, api, ref] =
    url.pathname.match(/^\/repos\/nanohype\/nanohype\/(commits|git\/trees)\/(.+)$/) ?? [];
  if (api === "commits") {
    const commit = REFS[decodeURIComponent(ref)];
    return commit
      ? new Response(commit)
      : Response.json({ message: `No commit found for SHA: ${ref}` }, { status: 422 });
  }
  if (api && COMMITS[ref]) {
    const paths = Object.keys(COMMITS[ref]);
    return Response.json({ tree: paths.map((path) => ({ path, type: "blob", sha: "" })) });
  }
  const [, commit, path] = url.pathname.match(/^\/nanohype\/nanohype\/([^/]+)\/(.+)$/) ?? [];
  const content = COMMITS[commit]?.[path];
  return content === undefined ? new Response("", { status: 404 }) : new Response(content);
}

// ── Running the command ──────────────────────────────────────────────

const answers = vi.hoisted(() => ({ next: [] as string[], asked: [] as string[] }));

// A person at the keyboard: gives the next answer, or closes the prompt when there is none left.
vi.mock("node:readline", () => ({
  createInterface: () => {
    let onClose = () => {};
    return {
      once: (_event: "close", listener: () => void) => {
        onClose = listener;
      },
      question: (text: string, reply: (answer: string) => void) => {
        answers.asked.push(text);
        const answer = answers.next.shift();
        if (answer === undefined) onClose();
        else reply(answer);
      },
      close: () => onClose(),
    };
  },
}));

let dir: string;
let catalog: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "nanohype-cli-"));
  catalog = join(dir, "catalog");
  for (const [path, content] of Object.entries(tree("local"))) put(join("catalog", path), content);
  vi.stubGlobal("fetch", vi.fn(github));
  vi.spyOn(process, "cwd").mockReturnValue(dir);
  answers.next = [];
  answers.asked = [];
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  rmSync(dir, { recursive: true, force: true });
});

function put(path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

const read = (path: string) => readFileSync(join(dir, path), "utf-8");

async function nanohype(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  vi.spyOn(console, "log").mockImplementation((line) => void out.push(line));
  vi.spyOn(console, "error").mockImplementation((line) => void err.push(line));
  const code = await run(args);
  return { code, out: out.join("\n"), err: err.join("\n") };
}

const scaffold = (...args: string[]) =>
  nanohype("scaffold", "greeter", "--local", catalog, "--var", "ProjectName=app", ...args);

describe("nanohype scaffold", () => {
  it("writes the project into a folder of its name", async () => {
    const { code, out, err } = await scaffold("--var", "Greeting=Good day = fine");
    expect(code).toBe(0);
    expect(err).toBe("");
    expect(out).toContain(`2 files written to ${join(dir, "app")}`);
    expect(out).toContain("Run post-scaffold hook: npm install");
    expect(read("app/README.md")).toBe("# app\n");
    expect(read("app/src/app.txt")).toBe("Good day = fine, local\n");
  });

  it("writes a composite's templates into one folder", async () => {
    const args = ["--composite", "pair", "--local", catalog, "--var", "ProjectName=app"];
    const { code, out } = await nanohype("scaffold", ...args);
    expect(code).toBe(0);
    expect(out).toContain("Composed 2 templates: greeter, greeter");
    expect(read("pair/src/app.txt")).toBe("Hello, local\n");
    expect(read("pair/second/src/app-two.txt")).toBe("Hello, local\n");
  });

  describe("which version of the catalog", () => {
    const fromGitHub = (...args: string[]) =>
      nanohype("scaffold", "greeter", "--var", "ProjectName=app", "-o", "out", ...args);

    it("reads main at one commit, and names it", async () => {
      const { code, out } = await fromGitHub();
      expect(code).toBe(0);
      expect(read("out/src/app.txt")).toBe("Hello, new\n");
      expect(out).toContain(`Catalog version: ${NEW}`);
    });

    it.each([
      ["a tag or branch", "release/1.0"],
      ["a commit", OLD.slice(0, 7)],
    ])("reads %s that --ref names", async (_what, ref) => {
      const { code, out } = await fromGitHub("--ref", ref);
      expect(code).toBe(0);
      expect(read("out/src/app.txt")).toBe("Hello, old\n");
      expect(out).toContain(`Catalog version: ${OLD}`);
    });

    it("reads every template of a composite from it", async () => {
      const args = ["--composite", "pair", "--var", "ProjectName=app", "--ref", "release/1.0"];
      await nanohype("scaffold", ...args);
      expect(read("pair/src/app.txt")).toBe("Hello, old\n");
      expect(read("pair/second/src/app-two.txt")).toBe("Hello, old\n");
    });

    it("says that there is no such version, and does not fall back to main", async () => {
      const { code, err } = await fromGitHub("--ref", "9.9");
      expect(code).toBe(1);
      expect(err).toBe("nanohype/nanohype has no branch, tag or commit '9.9'");
      expect(existsSync(join(dir, "out"))).toBe(false);
    });

    it.each([
      // `--ref "$VERSION"` with VERSION unset.
      [["--ref", ""], "--ref is empty"],
      [["--local", ""], "--local is empty"],
      [["--ref", "main", "--local", "."], "--local"],
      [["--ref"], "Option '--ref <value>' argument missing"],
      [["--ref", "--force"], "Did you forget to specify the option argument for '--ref'?\nSee"],
      [["--reff", "release/1.0"], "Unknown option '--reff'\nSee nanohype --help."],
    ])("refuses %j rather than reading main", async (args, message) => {
      const { code, err } = await fromGitHub(...args);
      expect(code).toBe(1);
      expect(err).toContain(message);
      expect(existsSync(join(dir, "out"))).toBe(false);
    });
  });

  describe("variables", () => {
    it("names those the template does not have, and goes on", async () => {
      const { code, err } = await scaffold("--var", "Tone=loud", "--var", "Size=big");
      expect(code).toBe(0);
      expect(err).toBe(
        "warn: Not a variable of greeter: Tone, Size. It takes: ProjectName, Greeting",
      );
    });

    it("names a mistyped one beside the one that is missing for it", async () => {
      const typo = ["--local", catalog, "--var", "Projectname=app"];
      for (const [kind, name] of [["greeter"], ["--composite", "pair"]]) {
        const { code, err } = await nanohype("scaffold", kind, ...(name ? [name] : []), ...typo);
        expect(code).toBe(1);
        expect(err).toContain(`Not a variable of ${name ?? kind}: Projectname`);
        expect(err).toContain("Missing required variable: ProjectName");
      }
    });

    it.each([
      [["Greeting"], "Invalid --var format: Greeting (expected Key=value)"],
      [["Greeting=Good", "day"], "Unexpected argument 'day' (a value with spaces needs quotes)"],
      [["Title=mine"], "Variable 'Title' is derived"],
    ])("refuses --var %j", async (words, message) => {
      const { code, err } = await scaffold("--var", ...words);
      expect(code).toBe(1);
      expect(err).toContain(message);
      expect(existsSync(join(dir, "app"))).toBe(false);
    });

    describe("when a person is there", () => {
      const isTTY = process.stdin.isTTY;
      beforeEach(() => {
        process.stdin.isTTY = true;
        const typed = `
  - { name: Port, type: int, placeholder: __PORT__, description: Port, required: true }
  - { name: Quiet, type: bool, placeholder: __QUIET__, description: Quiet, required: true, prompt: Quiet? }`;
        put("catalog/templates/greeter/template.yaml", template(typed));
        put("catalog/templates/greeter/skeleton/settings", "__PORT__ __QUIET__");
      });
      afterEach(() => {
        process.stdin.isTTY = isTTY;
      });

      it("asks for those that are missing, and for no other", async () => {
        answers.next = [" 8080 ", "true"];
        const { code } = await scaffold();
        expect(code).toBe(0);
        expect(answers.asked).toEqual(["Port (Port): ", "Quiet? (Quiet): "]);
        expect(read("app/settings")).toBe("8080 true");
      });

      it("fails when the prompt is closed instead", async () => {
        const { code, err } = await scaffold();
        expect(code).toBe(1);
        expect(err).toContain("Port");
        expect(existsSync(join(dir, "app"))).toBe(false);
      });
    });
  });

  describe("files that are already there", () => {
    it("writes nothing when one of them holds something else, and names it", async () => {
      put("app/README.md", "my notes\n");
      const { code, err } = await scaffold();
      expect(code).toBe(1);
      expect(err).toContain(`already in ${join(dir, "app")}`);
      expect(err).toContain("\n  README.md\n");
      expect(err).toContain("--force");
      expect(read("app/README.md")).toBe("my notes\n");
      expect(existsSync(join(dir, "app/src"))).toBe(false);
    });

    it("replaces them with --force, and no other", async () => {
      put("app/README.md", "my notes\n");
      put("app/other.md", "keep\n");
      const { code } = await scaffold("--force");
      expect(code).toBe(0);
      expect(read("app/README.md")).toBe("# app\n");
      expect(read("app/other.md")).toBe("keep\n");
    });

    it("runs again over its own result", async () => {
      await scaffold();
      const { code } = await scaffold();
      expect(code).toBe(0);
    });

    it("tells a file from one that only decodes to the same text", async () => {
      put("catalog/templates/greeter/skeleton/icon", "\uFFFD");
      mkdirSync(join(dir, "app"));
      writeFileSync(join(dir, "app/icon"), Buffer.from([0xff]));
      const { code, err } = await scaffold();
      expect(code).toBe(1);
      expect(err).toContain("\n  icon\n");
    });

    it("counts a folder in a file's place, and a file in a folder's", async () => {
      mkdirSync(join(dir, "app/README.md"), { recursive: true });
      put("app/src", "a file\n");
      const { code, err } = await scaffold();
      expect(code).toBe(1);
      expect(err).toContain("\n  README.md\n  src/app.txt\n");
      expect(read("app/src")).toBe("a file\n");
    });

    it("counts those it does not list", async () => {
      for (let i = 10; i < 22; i++) {
        put(`catalog/templates/greeter/skeleton/${i}`, "theirs");
        put(`app/${i}`, "mine");
      }
      const { err } = await scaffold();
      expect(err).toContain("\n  19\n  and 2 more\n");
    });
  });
});

describe("nanohype list", () => {
  it("lists the templates, and the composites", async () => {
    const templates = await nanohype("list", "--local", catalog);
    expect(templates.code).toBe(0);
    expect(templates.out).toBe("NAME     DISPLAY  TAGS\ngreeter  Greeter  demo, text");

    const composites = await nanohype("list", "--composites", "--local", catalog);
    expect(composites.code).toBe(0);
    expect(composites.out).toBe("NAME  DISPLAY  TEMPLATES  TAGS\npair  Pair             2  demo");
  });

  it("says when there are none", async () => {
    const nowhere = join(dir, "nowhere");
    expect((await nanohype("list", "--local", nowhere)).out).toBe("No templates found.");
    const composites = await nanohype("list", "--composites", "--local", nowhere);
    expect(composites.out).toBe("No composites found.");
  });
});

describe("nanohype validate", () => {
  it("passes a template and a composite", async () => {
    const template = join(catalog, "templates/greeter/template.yaml");
    const composite = join(catalog, "composites/pair.yaml");
    expect(await nanohype("validate", template)).toMatchObject({
      code: 0,
      out: `PASS  ${template}`,
    });
    expect(await nanohype("validate", composite)).toMatchObject({
      code: 0,
      out: `PASS  ${composite} (composite)`,
    });
  });

  it("fails a manifest that breaks the contract, and a file it cannot read", async () => {
    put("bad.yaml", "apiVersion: nanohype/v2\nvariables: []\n");
    const bad = await nanohype("validate", "bad.yaml");
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/^FAIL {2}.*bad\.yaml\n {2}.*nanohype\/v2/);

    const missing = await nanohype("validate", "missing.yaml");
    expect(missing).toMatchObject({
      code: 1,
      err: `Cannot read file: ${join(dir, "missing.yaml")}`,
    });
  });
});

describe("nanohype", () => {
  it("explains itself, and fails when it was not asked to", async () => {
    for (const [args, code] of [
      [["--help"], 0],
      [["scaffold", "-h"], 0],
      [[], 1],
    ] as const) {
      const result = await nanohype(...args);
      expect(result.code).toBe(code);
      expect(result.out).toContain("--ref <version>");
    }
  });

  it("fails on a command it does not have, and on one without its argument", async () => {
    expect(await nanohype("destroy")).toMatchObject({ code: 1, err: "Unknown command: destroy" });
    expect(await nanohype("scaffold")).toMatchObject({ code: 1 });
    expect(await nanohype("validate")).toMatchObject({ code: 1 });
  });
});
