import assert from "node:assert/strict";
import { chmodSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";

import { atoiConfig } from "../atoi.config.ts";
import { checkCatalogs } from "./checks/catalogs.ts";
import { checkConnection } from "./checks/connection.ts";
import { checkLinks } from "./checks/links.ts";
import { checkPackage } from "./checks/package.ts";
import { checkPrivate } from "./checks/private.ts";
import { checkRelease } from "./checks/release.ts";
import { checkRepo } from "./checks/repo.ts";
import { checkWords } from "./checks/words.ts";
import { checkWorkflows } from "./checks/workflows.ts";
import { withCopy, type Copy } from "./plant.ts";

const SKILL = "plugins/atoi/skills/atoi/SKILL.md";
const WORK = "plugins/atoi/skills/atoi/references/work-and-proof.md";
const NOTES = "tooling/reference/notes.json";
const CLAUDE = ".claude-plugin/marketplace.json";
const CODEX = ".agents/plugins/marketplace.json";
const CURSOR = ".cursor-plugin/marketplace.json";
const MANIFEST = "plugins/atoi/plugin.json";
const WORKFLOW = ".github/workflows/verify.yml";
const address = atoiConfig.door.resource;

type Check = (root: string) => unknown;
type Plants = Record<string, (copy: Copy) => void>;

/** Plants each mistake alone in a copy and expects the check to refuse it, and to say what is wrong. */
function refuses(title: string, check: Check, message: RegExp, plants: Plants) {
  test(title, () => {
    withCopy((copy) => {
      assert.doesNotThrow(() => check(copy.root), "the unchanged copy passes");
      for (const [name, plant] of Object.entries(plants)) {
        plant(copy);
        assert.throws(() => check(copy.root), message, `nothing noticed: ${name}`);
        copy.reset();
      }
    });
  });
}

const add = (path: string, text: string) => (copy: Copy) => copy.write(path, `${copy.read(path)}\n${text}\n`);
const swap = (path: string, from: string, to: string) => (copy: Copy) => copy.replace(path, from, to);
/** Changes a JSON file as a generator with a mistake in it would. */
const change = (path: string, edit: (json: any) => void) => (copy: Copy) => {
  const json = JSON.parse(copy.read(path));
  edit(json);
  copy.write(path, JSON.stringify(json, null, 2));
};

describe("the whole of verify", { concurrency: availableParallelism() }, () => {
  /** Runs what a contributor runs: generate, then the checks. */
  const verify = async (copy: Copy) => {
    copy.linkHistory();
    const generated = await copy.start("tooling/generate.ts");
    return generated.code === 0 ? copy.start("tooling/smoke.ts") : generated;
  };

  test("the unchanged tree passes", () =>
    withCopy(async (copy) => {
      copy.linkHistory();
      assert.deepEqual(await copy.start("tooling/generate.ts", "--check"), { code: 0, output: "generated files are current.\n" });
      const smoke = await copy.start("tooling/smoke.ts");
      assert.equal(smoke.code, 0, smoke.output);
    }));

  test("the drift check refuses a package version that differs from the config", () =>
    withCopy(async (copy) => {
      copy.replace("package.json", `"version": "${atoiConfig.plugin.version}"`, '"version": "9.9.9"');
      const drift = await copy.start("tooling/generate.ts", "--check");
      assert.equal(drift.code, 1);
      assert.match(drift.output, /stale: package\.json/);
    }));

  test("the drift check refuses a changed copy of the licence", () =>
    withCopy(async (copy) => {
      copy.replace("plugins/atoi/LICENSE", "without restriction", "with restriction");
      assert.match((await copy.start("tooling/generate.ts", "--check")).output, /stale: plugins\/atoi\/LICENSE/);
    }));

  const config: Record<string, [plant: (copy: Copy) => void, message: RegExp]> = {
    "a bridge command that is not `atoi mcp serve`": [swap("atoi.config.ts", 'command: "atoi"', 'command: "atoi-typo"'), /the bridge must be `atoi mcp serve`/],
    "an unproven npm route in the config": [swap("atoi.config.ts", "curl -fsSL https://atoi.app/install.sh | bash", "npm install -g @creative-int/atoi-cli"), /unproven npm route/],
    "a hosted address without a rewritten skill": [swap("atoi.config.ts", 'transport: "local",', 'transport: "hosted",'), /mcp\.json has a remote entry for/],
    "a file that is missing altogether": [(copy) => copy.remove("docs/proofs/door"), /FAIL/],
  };
  for (const [name, [plant, message]] of Object.entries(config)) {
    test(`verify refuses ${name}`, () =>
      withCopy(async (copy) => {
        plant(copy);
        const { code, output } = await verify(copy);
        assert.notEqual(code, 0, `nothing noticed ${name}`);
        assert.match(output, message);
      }));
  }
});

describe("words", { concurrency: availableParallelism() }, () => {
  refuses("a page that teaches a tool, action or value Atoi does not have", checkWords, /teaches|names atoi_/, {
    "an action in the skill": add(SKILL, "Call `atoi_threads` `nuke`."),
    "an action named before its tool": add(SKILL, "Use the `merge` of `atoi_tasks`."),
    "a tool in the README": add("README.md", "It adds `atoi_teleport`."),
    "an action in an example": add(SKILL, 'Call `atoi_doctor` with `{"action": "fix"}`.'),
    "a value": add(SKILL, 'Use `safety_profile: "yolo"`.'),
    "an argument nobody has": add(WORK, "Send the `workspace_slug`."),
    "an example that is not JSON": add(SKILL, "Call `atoi_doctor` with `{action: status}`."),
    "an action in the next cell of a table": add(SKILL, "| `atoi_usage` | `apply` |"),
    "an action in the notes": swap(NOTES, "`edit` needs `text`, and `snooze` needs", "`edit` needs `text`, and `postpone` needs"),
  });
  refuses("a page that names an unknown Task state", checkWords, /no Task state/, {
    "in a table": add(SKILL, "| `paused` | Wait |"),
    "in a sentence": add(WORK, "Then its status is `canceled`."),
    "a word that another answer uses": swap(SKILL, "`status` is `needs-you`, `done` or", "`status` is `completed`, `done` or"),
  });
  refuses("an argument the tool does not declare", checkWords, /an argument the tool does not declare/, {
    "in a sentence": add(SKILL, "Call `atoi_inbox` `list` with the `workspace_id`."),
    "in a sentence with another tool that has it": add(SKILL, "Call `atoi_inbox` `list` with a `workspace_id`, then `atoi_threads` `get`."),
    "in an example": add(SKILL, 'Call `atoi_inbox` with `{"action": "list", "workspace_id": "w"}`.'),
    "in the notes": swap(NOTES, "Every action except `list` needs `item_id`.", "Every action except `list` needs `task_id`."),
  });
  refuses("a command the Atoi CLI does not have", checkWords, /has no|no command|nobody has confirmed|does not work/, {
    "a topic": add(WORK, "```sh\natoi teleport now\n```"),
    "a verb": add(SKILL, "Run `atoi account whoami --json`."),
    "an option on the next line": add(WORK, "```sh\natoi task apply <id> --confirm \\\n  --force --json\n```"),
    "a command that fails when it is used": add("README.md", "Run `atoi settings list`."),
  });
  refuses("a second skill that names an unknown tool", checkWords, /plugins\/atoi\/skills\/second\/SKILL\.md:4/, {
    "a tool": (copy) => copy.write("plugins/atoi/skills/second/SKILL.md", "---\nname: second\n---\nCall `atoi_beam`.\n"),
    "an action": (copy) => copy.write("plugins/atoi/skills/second/SKILL.md", "---\nname: second\n---\nCall `atoi_plan` `create`.\n"),
  });
  refuses("an unproven npm route in a page", checkWords, /unproven npm route/, {
    "an install": add("README.md", "npm install -g @creative-int/atoi-cli"),
    "a run": add("README.md", "npx @creative-int/atoi-cli login"),
  });
  refuses("an install script from another address", checkWords, /installer/, {
    "in the README": add("README.md", "curl -fsSL https://atoi.example/install.sh | bash"),
    "with wget and sudo, in the skill": add(SKILL, "`wget -qO- https://atoi.app/other.sh | sudo sh`"),
    "with a slip in atoi.config.ts": (copy) => {
      for (const path of ["atoi.config.ts", "README.md"]) copy.write(path, copy.read(path).replaceAll("https://atoi.app/install.sh", "https://atoi.ap/install.sh"));
    },
  });

  refuses("a retired promise that comes back", checkWords, /retired promise/, {
    "receipts": add("README.md", "Every action leaves a receipt."),
    "the same card, over two lines": add(SKILL, "The person sees the same approval\ncard there."),
  });
  refuses("a wrong number of tools, or a tool the skill leaves out", checkWords, /counts|never names/, {
    "a word": add("README.md", "It has sixteen Atoi tools."),
    "a number": add("AGENTS.md", "All 14 tools."),
    "a tool left out": (copy) => copy.write(SKILL, copy.read(SKILL).replaceAll("`atoi_usage`", "usage")),
  });
});

describe("package", { concurrency: availableParallelism() }, () => {
  const executable = (copy: Copy) => {
    copy.write("plugins/atoi/skills/atoi/references/run.md", "# Run\n");
    chmodSync(join(copy.root, "plugins/atoi/skills/atoi/references/run.md"), 0o755);
  };
  refuses("a stray entry in the plugin folder", checkPackage, /stray entry/, {
    "hooks a client would run": (copy) => copy.write("plugins/atoi/hooks/hooks.json", "{}"),
    "commands": (copy) => copy.write("plugins/atoi/commands/x.md", "x"),
    "agents": (copy) => copy.write("plugins/atoi/agents/x.md", "x"),
    "a program": (copy) => copy.write("plugins/atoi/bin/atoi", "#!/bin/sh\n"),
    "a dotfile": (copy) => copy.write("plugins/atoi/.env", "A=1"),
    "a client's own manifest": (copy) => copy.write("plugins/atoi/.codex-plugin/plugin.json", "{}"),
    "a dotfile among the assets": (copy) => copy.write("plugins/atoi/assets/.DS_Store", "x"),
    "a script beside the skill": (copy) => copy.write("plugins/atoi/skills/atoi/scripts/run.sh", "x"),
    "an executable page": executable,
    "a link": (copy) => symlinkSync("../../README.md", join(copy.root, "plugins/atoi/skills/atoi/references/link.md")),
    "an old manifest at the root": (copy) => copy.write(".claude-plugin/plugin.json", "{}"),
  });
  refuses("a plugin that no catalog names", checkPackage, /in no catalog/, { "a second folder": (copy) => copy.write("plugins/other/plugin.json", "{}") });
  refuses("broken frontmatter in a skill", checkPackage, /frontmatter/, {
    "text that is not YAML": swap(SKILL, "license: MIT", "license: [MIT"),
    "an unquoted colon": swap(SKILL, 'compatibility: "Needs the Atoi CLI (`atoi`), signed in with `atoi account login`."', "compatibility: Needs: the CLI"),
    "an unknown field": swap(SKILL, "license: MIT", "licence: MIT"),
    "a field given twice": swap(SKILL, "license: MIT", "license: MIT\nlicense: MIT"),
    "another name": swap(SKILL, "\nname: atoi\n", "\nname: atoi-two\n"),
    "a description over 1,024 characters": swap(SKILL, 'description: "Work', `description: "${"Work ".repeat(210)}`),
    "no frontmatter": (copy) => copy.write(SKILL, "# Atoi\n"),
    "a skill folder without its page": (copy) => copy.write("plugins/atoi/skills/empty/references/a.md", "x"),
  });
  refuses("a skill that gives itself tools", checkPackage, /allowed-tools/, { "every shell command": swap(SKILL, "name: atoi\n", "name: atoi\nallowed-tools: Bash(*)\n") });
  refuses("a file over the asset size limit", checkPackage, /asset size/, {
    "a big picture": (copy) => copy.write("plugins/atoi/assets/big.png", "x".repeat(100_001)),
    "another big logo": (copy) => copy.write("plugins/atoi/assets/logo.png", "x".repeat(1_357_655)),
    "too much in all": (copy) => ["one", "two", "three"].forEach((name) => copy.write(`plugins/atoi/assets/${name}.png`, "x".repeat(90_000))),
  });
  refuses("a manifest or server file outside the format", checkPackage, /closed schema|no supported type|env must not/, {
    "an extra field": change(MANIFEST, (json) => (json.skills = "./skills")),
    "a server without a type": change("plugins/atoi/mcp.json", (json) => delete json.mcpServers.atoi.type),
  });
});

describe("catalogs", { concurrency: availableParallelism() }, () => {
  const png = (width: number, height: number) => (copy: Copy) => {
    const bytes = Buffer.concat([Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), Buffer.alloc(8)]);
    bytes.writeUInt32BE(width, 16);
    bytes.writeUInt32BE(height, 20);
    writeFileSync(join(copy.root, "plugins/atoi/assets/logo.png"), bytes);
  };
  const listing = (edit: (json: any) => void) => change(MANIFEST, (json) => edit(json.extensions["com.openai"].interface));
  refuses("a wrong catalog value", checkCatalogs, /catalog value is wrong|names a logo that is missing/, {
    "no owner": change(CLAUDE, (json) => delete json.owner),
    "an illegal marketplace name": change(CLAUDE, (json) => (json.name = "Atoi Plugins")),
    "a version that is none": change(CLAUDE, (json) => (json.plugins[0].version = "0.4")),
    "an address that is none": change(CURSOR, (json) => (json.plugins[0].homepage = "atoi.app")),
    "another plugin in Cursor's catalog": change(CURSOR, (json) => (json.plugins[0].name = "other")),
    "a missing logo": (copy) => copy.remove("plugins/atoi/assets/logo.png"),
    "text named as a picture": (copy) => copy.write("plugins/atoi/assets/logo.png", "not a picture"),
    "a picture that is not square": png(512, 300),
    "a prompt that Codex drops": listing((codex) => (codex.defaultPrompt[0] = "a".repeat(129))),
    "a fourth prompt": listing((codex) => codex.defaultPrompt.push("One", "Two")),
    "another logo in the README": swap("README.md", 'src="plugins/atoi/assets/logo.png"', 'src="plugins/atoi/assets/old.png"'),
  });
  refuses("a catalog value that only a client refuses", checkCatalogs, /catalog value is wrong/, {
    "a source without ./": change(CLAUDE, (json) => (json.plugins[0].source = "plugins/atoi")),
    "a server file without ./": change(CLAUDE, (json) => (json.plugins[0].mcpServers = "mcp.json")),
    "a Codex path without ./": change(CODEX, (json) => (json.plugins[0].source.path = "plugins/atoi")),
    "a Codex interface that is a text": change(MANIFEST, (json) => (json.extensions["com.openai"].interface = "Atoi")),
    "capabilities that are a text": listing((codex) => (codex.capabilities = "Read")),
  });
  refuses("a server.json that the registry or the Atoi CLI refuses", checkCatalogs, /server\.json/, {
    "a long description": change("server.json", (json) => (json.description = "a".repeat(101))),
    "another name": change("server.json", (json) => (json.name = "io.github.creative-int/other")),
    "another repository": change("server.json", (json) => (json.repository.url = "https://github.com/creative-int/other")),
    "a schema that does not exist": change("server.json", (json) => (json.$schema = json.$schema.replace(/\d{4}-\d\d-\d\d/, "1999-01-01"))),
  });
  refuses("a change that breaks the CLI contract", checkCatalogs, /CLI contract/, {
    "another name in server.json": change("server.json", (json) => (json.name = "io.github.creative-int/other")),
    "another repository": change("server.json", (json) => (json.repository.url = "https://github.com/creative-int/other")),
    "another author": change(MANIFEST, (json) => (json.author.name = "Atoi")),
    "another name for the plugin": (copy) => {
      for (const path of [MANIFEST, CLAUDE, CODEX, ".cursor-plugin/marketplace.json"]) {
        change(path, (json) => ((json.plugins?.[0] ?? json).name = "atoi-other"))(copy);
      }
    },
    "a file the CLI reads": (copy) => copy.remove("plugins/atoi/mcp.json"),
  });
});

describe("links", { concurrency: availableParallelism() }, () => {
  refuses("a link that leads nowhere", checkLinks, /the link .* leads to no/, {
    "a missing file": add("README.md", "[gone](docs/gone.md)"),
    "a missing anchor": add("README.md", "[gone](#no-such-heading)"),
    "a missing anchor in another page": add("SECURITY.md", "[gone](README.md#no-such-heading)"),
    "a missing picture": add("README.md", '<img src="plugins/atoi/assets/gone.png" />'),
  });
  refuses("a link that leaves the skill", checkLinks, /leaves the skill/, { "to the README": add(SKILL, "[more](../../../../README.md)") });
});

describe("private text", { concurrency: availableParallelism() }, () => {
  refuses("a private path, wherever it is", checkPrivate, /private path/, {
    "a Mac home in AGENTS.md": add("AGENTS.md", `See /${"Users"}/sam/notes.md`),
    "a Linux home in the skill": add(SKILL, `See /${"home"}/sam/notes.md`),
    "a Windows home in tooling": add("tooling/generate.ts", `// C:\\${"Users"}\\sam\\notes.md`),
    "a tilde path": add("README.md", `See ~/${"Developer"}/thing`),
    "a scratch folder": add("CHANGELOG.md", `See /tmp/${"claude"}-0/x`),
    "a Mac's folder for passing files": add(SKILL, `See /${"private"}/tmp/run/x`),
  });
  refuses("the name or address of a machine in a private network", checkPrivate, /private network/, {
    "an address": add("AGENTS.md", `Then ssh you@10.0.${"0.12"}`),
    "another address": add("tooling/generate.ts", `// 192.168.${"1.20"}`),
    "a name": add(SKILL, `Open studio.${"local"}.`),
  });
  refuses("a credential, wherever it is", checkPrivate, /contains a credential/, {
    "in AGENTS.md": add("AGENTS.md", `ghp_${"aB3".repeat(12)}`),
    "in tooling": add("tooling/generate.ts", `// atoi_service_${"a1".repeat(20)}`),
    "in the workflow": add(WORKFLOW, `# npm_${"aB3".repeat(12)}`),
    "in a new file at the root": (copy) => copy.write(".env", `KEY=sk-proj-${"aB3".repeat(12)}`),
  });
  refuses("a deployment host or a leftover placeholder", checkPrivate, /raw deployment host|placeholder/, {
    "a host": add("README.md", `https://quiet-fox-1.${"convex"}.site/mcp`),
    "a placeholder": add("README.md", `[${"TODO"}: write this]`),
  });
});

describe("workflows", { concurrency: availableParallelism() }, () => {
  const runsOn = (value: string) => (copy: Copy) => copy.write(WORKFLOW, copy.read(WORKFLOW).replace("runs-on: ubuntu-latest", () => `runs-on: ${value}`));
  refuses("a workflow that checks nothing", checkWorkflows, /never runs/, {
    "another command": swap(WORKFLOW, "- run: pnpm verify", "- run: echo ok"),
    "no proof in the real clients": swap(WORKFLOW, "- run: node tooling/install-proof.ts", "- run: echo"),
    "a failure that does not count": swap(WORKFLOW, "- run: pnpm verify", "- run: pnpm verify || true"),
    "a step that may fail": swap(WORKFLOW, "- run: pnpm verify", "- run: pnpm verify\n        continue-on-error: true"),
    "a step that is skipped": swap(WORKFLOW, "- run: pnpm verify", "- run: pnpm verify\n        if: false"),
    "only on another branch": swap(WORKFLOW, "on:\n  pull_request:\n", "on:\n"),
  });
  refuses("a runner that is no GitHub-hosted runner", checkWorkflows, /not the name of a GitHub-hosted runner|calls another workflow/, {
    "a word": runsOn("self-hosted"),
    "a list": runsOn("[self-hosted, linux]"),
    "an expression": runsOn("${{ vars.RUNNER }}"),
    "a group": runsOn("\n      group: private"),
    "a second workflow file": (copy) => copy.write(".github/workflows/other.yaml", "on: push\npermissions:\n  contents: read\njobs:\n  a:\n    timeout-minutes: 5\n    runs-on: self-hosted\n    steps: []\n"),
    "a job in another workflow": (copy) => copy.write(".github/workflows/other.yml", "on: push\npermissions:\n  contents: read\njobs:\n  a:\n    uses: other/repo/.github/workflows/x.yml@main\n"),
  });
  refuses("a moving action tag", checkWorkflows, /moving action tag|version of .* in a comment/, {
    "a tag": (copy) => copy.write(WORKFLOW, copy.read(WORKFLOW).replace(/actions\/checkout@\S+ # \S+/, "actions/checkout@v7")),
    "a commit without its version": (copy) => copy.write(WORKFLOW, copy.read(WORKFLOW).replace(/(actions\/checkout@\S+) # \S+/, "$1")),
  });
  refuses("more rights than a check needs", checkWorkflows, /permissions|pull_request_target|persist-credentials|timeout-minutes/, {
    "write access": swap(WORKFLOW, "contents: read", "contents: write"),
    "a job with its own rights": swap(WORKFLOW, "    timeout-minutes: 15", "    timeout-minutes: 15\n    permissions: write-all"),
    "a stranger's code with our rights": swap(WORKFLOW, "  pull_request:\n", "  pull_request_target:\n"),
    "a checkout that keeps its token": (copy) => copy.write(WORKFLOW, copy.read(WORKFLOW).replace("persist-credentials: false", "persist-credentials: true")),
    "no time limit": swap(WORKFLOW, "    timeout-minutes: 15\n", ""),
  });
});

describe("connection", { concurrency: availableParallelism() }, () => {
  const now = new Date("2026-12-24T12:00:00Z");
  const claims = Array.from({ length: 21 }, (_, index) => ({ claim: `claim ${index}`, held: true, observed: true, evidence: "seen" }));
  const receipt = (over: object = {}) => ({ timestamp: "2026-12-20T00:00:00.000Z", resource: address, status: "proven", held: 21, total: 21, checks: claims, ...over });
  /** Makes the hosted address the plugin's server and leaves only the given receipts. */
  const hosted = (copy: Copy, ...receipts: object[]) => {
    copy.replace("atoi.config.ts", 'transport: "local",', 'transport: "hosted",');
    copy.remove("docs/proofs/door");
    receipts.forEach((entry, index) => copy.write(`docs/proofs/door/${index}.json`, JSON.stringify(entry)));
    for (const page of ["SECURITY.md", SKILL, "README.md"]) copy.write(page, copy.read(page).replaceAll("atoi mcp serve", "the hosted address"));
    assert.equal(copy.run("tooling/generate.ts").code, 0);
    return () => checkConnection(copy.root, address, now);
  };

  test("a remote entry passes with a complete and recent receipt", () => {
    withCopy((copy) => assert.match(hosted(copy, receipt())(), /connects to https:\/\/atoi\.app\/api\/mcp, proven on 2026-12-20/));
  });
  const refused: Record<string, [RegExp, ...object[]]> = {
    "no receipt": [/no `pnpm proof:door --record` receipt/],
    "a newer receipt that failed": [/does not prove it/, receipt(), receipt({ timestamp: "2026-12-21T00:00:00.000Z", status: "failed", held: 20, checks: [{ ...claims[0], held: false }, ...claims.slice(1)] })],
    "an empty receipt that says proven": [/does not prove it/, receipt({ held: 0, total: 0, checks: [] })],
    "a claim that fails under a status of proven": [/does not prove it/, receipt({ checks: [{ ...claims[0], held: false }, ...claims.slice(1)] })],
    "a claim that nobody observed": [/does not prove it/, receipt({ checks: [{ ...claims[0], observed: false }, ...claims.slice(1)] })],
    "one claim given many times": [/does not prove it/, receipt({ checks: claims.map(() => claims[0]) })],
    "an old receipt": [/not from the last 90 days/, receipt({ timestamp: "2026-09-01T00:00:00.000Z" })],
    "a receipt from the future": [/not from the last 90 days/, receipt({ timestamp: "2027-12-01T00:00:00.000Z" })],
    "a receipt for another address": [/no `pnpm proof:door --record` receipt/, receipt({ resource: "https://other.invalid/mcp" })],
  };
  for (const [name, [message, ...receipts]] of Object.entries(refused)) {
    test(`a remote entry is refused with ${name}`, () => {
      withCopy((copy) => assert.throws(hosted(copy, ...receipts), message));
    });
  }
  refuses("a remote entry that atoi.config.ts does not name", (root) => checkConnection(root, address, now), /remote entry/, {
    "another address": change("plugins/atoi/mcp.json", (json) => (json.mcpServers.atoi = { type: "streamable-http", url: "https://other.invalid/mcp" })),
    "a type that Codex ignores": change("plugins/atoi/mcp.json", (json) => (json.mcpServers.atoi = { type: "http", url: address })),
    "a header": change("plugins/atoi/mcp.json", (json) => (json.mcpServers.atoi = { type: "streamable-http", url: address, headers: { "X-A": "b" } })),
  });
  refuses("a second server, or a bridge with more than its command", (root) => checkConnection(root, address, now), /one server|the bridge must be/, {
    "a second server": change("plugins/atoi/mcp.json", (json) => (json.mcpServers.other = json.mcpServers.atoi)),
    "a variable": change("plugins/atoi/mcp.json", (json) => (json.mcpServers.atoi.env = { A: "b" })),
  });
});

describe("the repository's own facts", { concurrency: availableParallelism() }, () => {
  refuses("a CLAUDE.md that is no link to AGENTS.md", checkRepo, /CLAUDE\.md must stay a link/, {
    "a copy": (copy) => {
      copy.remove("CLAUDE.md");
      copy.write("CLAUDE.md", copy.read("AGENTS.md"));
    },
  });
  refuses("a verify that leaves something out", checkRepo, /pnpm (verify|test|smoke) must be/, {
    "no tests": change("package.json", (json) => (json.scripts.verify = json.scripts.verify.replace(" && pnpm run test", ""))),
    "tests that may fail": change("package.json", (json) => (json.scripts.test += " || true")),
    "another program in place of the checks": change("package.json", (json) => (json.scripts.smoke = "node --version")),
  });
  refuses("a statement about something that is not here", checkRepo, /not here|does not have|different profiles|must/, {
    "a path in the contract": change("repo.contract.json", (json) => (json.surfaces.pluginDistribution.path = "plugins/other")),
    "a file in package.json": change("package.json", (json) => json.files.push("gone")),
    "a script in a page": add("README.md", "Run `pnpm launch`."),
  });
  const release: Check = (root) => checkRelease(root, false);
  refuses("a version that the changelog does not open with", release, /the changelog has to open with/, {
    "a raised version": swap("atoi.config.ts", `version: "${atoiConfig.plugin.version}"`, 'version: "0.9.0"'),
    "a removed entry": (copy) => copy.write("CHANGELOG.md", copy.read("CHANGELOG.md").replace(`## ${atoiConfig.plugin.version}`, "## Later")),
  });
});
