import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import {
  appendFileSync,
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { after, describe, it } from "node:test";

import type { FakeCall, FakeSettings } from "./fake-client.ts";
import { runProver, startClient } from "./install-proof.ts";
import { packageDigest } from "./package-files.ts";
import { repoRoot, withCopy } from "./plant.ts";
import { checkReceipts } from "./receipts.ts";

const base = mkdtempSync(join(tmpdir(), "atoi-plugins-install-"));
after(() => rmSync(base, { recursive: true, force: true }));

const git = (folder: string, ...args: string[]) =>
  execFileSync("git", ["-C", folder, "-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], {
    encoding: "utf8",
  }).trim();
const commitAll = (folder: string) => {
  git(folder, "add", "--all");
  git(folder, "commit", "--quiet", "-m", "t");
  return git(folder, "rev-parse", "HEAD");
};

/**
 * The working tree as a repository with one commit. Tests only copy it. No proof may run in it: `git status` makes a
 * lock file for a moment, and a copy that is under way then fails.
 */
const original = join(base, "original");
withCopy((copy) => cpSync(copy.root, original, { recursive: true, verbatimSymlinks: true }));
git(original, "init", "--quiet", "--initial-branch=main");
const commit = commitAll(original);

function copySource() {
  const folder = join(mkdtempSync(join(base, "copy-")), "atoi-plugins");
  cpSync(original, folder, { recursive: true, verbatimSymlinks: true });
  return folder;
}

/** The copy that the tests share, for proofs that change nothing in it. */
const source = copySource();

function program(path: string, script: string) {
  writeFileSync(path, `#!/bin/sh\n${script}\n`);
  chmodSync(path, 0o755);
}

const hostGit = (process.env.PATH ?? "").split(delimiter).map((folder) => join(folder, "git")).find((path) => existsSync(path))!;

type Case = {
  /** The clients on the machine, each with the way it goes wrong. */
  machine?: Partial<Record<"claude" | "codex" | "cursor-agent", FakeSettings["fault"] | "works">>;
  secret?: string;
  /** Another program on the machine: its name and its shell script. */
  programs?: Record<string, string>;
  /** Where `https://github.com/owner/name.git` leads, for the proof and for the clients. */
  github?: { proof: string; clients: string };
  env?: Record<string, string>;
  cwd?: string;
  /** The checkout whose tool runs. */
  tool?: string;
  /** Shell commands that run before a client does. */
  before?: Record<string, string>;
  out?: string;
};

/** Runs the install proof on a machine that has only the given clients. */
async function prove(args: string[], given: Case = {}) {
  const machine = mkdtempSync(join(base, "machine-"));
  const [bin, home] = ["bin", "home"].map((name) => join(machine, name));
  const out = given.out ?? join(machine, "out");
  for (const folder of [bin, home]) mkdirSync(folder);
  symlinkSync(hostGit, join(bin, "git"));
  const calls = join(machine, "calls.jsonl");
  writeFileSync(calls, "");
  for (const [client, fault] of Object.entries(given.machine ?? {})) {
    const settings = join(machine, `${client}.json`);
    const { secret, github } = given;
    writeFileSync(settings, JSON.stringify({ calls, remote: github?.clients, fault, secret } satisfies Record<keyof FakeSettings, unknown>));
    program(join(bin, client), `${given.before?.[client] ?? ":"}\nexec "${process.execPath}" "${join(repoRoot, "tooling/fake-client.ts")}" "${settings}" ${client} "$@"`);
  }
  for (const [name, script] of Object.entries(given.programs ?? {})) program(join(bin, name), script);

  const env: Record<string, string> = { PATH: [bin, "/usr/bin", "/bin"].join(delimiter), HOME: home, ...given.env };
  if (given.github) {
    mkdirSync(join(machine, "github/owner"), { recursive: true });
    symlinkSync(given.github.proof, join(machine, "github/owner/name.git"));
    Object.assign(env, {
      GIT_CONFIG_COUNT: "1",
      GIT_CONFIG_KEY_0: `url.${join(machine, "github")}/.insteadOf`,
      GIT_CONFIG_VALUE_0: "https://github.com/",
    });
  }
  const tool = join(given.tool ?? source, "tooling/install-proof.ts");
  const { code, output } = await new Promise<{ code: number; output: string }>((resolve) =>
    execFile(process.execPath, [tool, "--out", out, ...args], { cwd: given.cwd ?? machine, env }, (error, stdout, stderr) =>
      resolve({ code: error ? Number(error.code) : 0, output: `${stdout}${stderr}` }),
    ),
  );
  const file = join(out, "receipt.json");
  const text = existsSync(file) ? readFileSync(file, "utf8") : null;
  return {
    code,
    output,
    home,
    text,
    receipt: text ? JSON.parse(text) : null,
    calls: readFileSync(calls, "utf8").split("\n").filter(Boolean).map((line): FakeCall => JSON.parse(line)),
  };
}

type Run = Awaited<ReturnType<typeof prove>>;
const resultOf = (run: Run, client: string) => run.receipt.results.find((entry: any) => entry.client === client);
const contradicted = (run: Run, client: string): Array<{ claim: string; evidence: string }> =>
  resultOf(run, client).assertions.filter((entry: any) => entry.observed && !entry.held);
const both = ["--clients", "claude-code,codex"];
const working = { claude: "works", codex: "works" } as const;

describe("install proof", { concurrency: availableParallelism() }, () => {
  it("proves both clients from a folder, and names the commit, the package digest and the versions", async () => {
    const run = await prove([...both, "--source", source], { machine: working });
    assert.equal(run.code, 0, run.output);
    assert.equal(run.receipt.commit, commit);
    assert.equal(run.receipt.packageSha256, packageDigest(source));
    assert.equal(run.receipt.source, "local repository");
    assert.equal(run.receipt.atoi, null);
    assert.equal(run.receipt.tool.path, "tooling/install-proof.ts");
    for (const [client, version] of [["claude-code", "2.1.358 (Claude Code)"], ["codex", "codex-cli 0.180.0"]]) {
      const result = resultOf(run, client);
      assert.equal(result.status, "proven", run.output);
      assert.equal(result.clientVersion, version);
      assert.equal(result.commit, commit);
      const started = result.assertions.find((entry: any) => /starts `atoi mcp serve`/.test(entry.claim));
      assert.match(started.evidence, /the stand-in for atoi was run as `atoi mcp serve`/);
    }
  });

  const faults: Array<[fault: FakeSettings["fault"], claude: RegExp, codex: RegExp]> = [
    ["changes a file", /^skills\/atoi\/SKILL\.md has other content$/, /^skills\/atoi\/SKILL\.md has other content$/],
    ["adds a file", /^hooks\/hooks\.json is extra$/, /^hooks\/hooks\.json is extra$/],
    ["drops a file", /^assets\/logo\.png is missing$/, /^assets\/logo\.png is missing$/],
    ["says another version", /^version 0\.0\.1$/, /"version": "0\.0\.1"/],
    ["loses the skill", /^Skills \(0\)/, /^not listed: atoi:atoi$/],
    ["does not ask for the tools", /asked for server\/discover, initialize, notifications\/initialized$/, /asked for .*initialized$/],
  ];
  for (const [fault, claude, codex] of faults) {
    it(`fails a client that ${fault}, and says so`, async () => {
      const run = await prove([...both, "--source", source], { machine: { claude: fault, codex: fault } });
      assert.equal(run.code, 1);
      for (const [client, evidence] of [["claude-code", claude], ["codex", codex]] as const) {
        assert.equal(resultOf(run, client).status, "failed");
        const [found, ...others] = contradicted(run, client);
        assert.match(found.evidence, evidence);
        assert.deepEqual(others, [], "nothing else is contradicted");
        assert.ok(run.output.includes(found.evidence.trim().split("\n")[0]), "the person who runs it reads the same");
      }
    });
  }

  for (const fault of ["leaves during the handshake", "leaves before the bridge is up"] as const) {
    it(`does not observe a client that ${fault}: that is no failure and no pass`, async () => {
      const own = copySource();
      const run = await prove(["--source", own, "--record"], { tool: own, machine: { claude: "works", codex: fault } });
      assert.equal(run.code, 2, run.output);
      const { status, assertions } = resultOf(run, "codex");
      assert.equal(status, "inconclusive");
      assert.deepEqual(contradicted(run, "codex"), []);
      const [missed, ...others] = assertions.filter((entry: any) => !entry.held);
      assert.deepEqual([missed.claim, missed.observed, others], ["Codex asks the bridge for its tools", false, []]);
      assert.match(missed.evidence, /^not observed: the client left before the end of the handshake; the stand-in for atoi was run as `atoi mcp serve`/);
      const held = assertions.length - 1;
      assert.match(run.output, new RegExp(`^codex .*: inconclusive, ${held} of ${held} observed claims held, 1 not observed$`, "m"));
      assert.match(readFileSync(join(own, "docs/proofs/install/README.md"), "utf8"), new RegExp(`\\| inconclusive ${held}/${held}, 1 not observed, 0\\.180\\.0 \\|`));
      assert.deepEqual(checkReceipts(own), []);
    });
  }

  it("tells Codex to wait for the bridge, and writes down for how long", async () => {
    const run = await prove(["--clients", "codex", "--source", source], { machine: working });
    assert.match(resultOf(run, "codex").notes.join(), /wait up to 60 seconds for the bridge, with `mcp_optional_startup_grace_ms = 60000`/);
  });

  it("proves the hosted address when the plugin has moved to it, and fails a package that still holds the bridge", async () => {
    const hosted = copySource();
    const config = join(hosted, "atoi.config.ts");
    const manifest = join(hosted, "plugins/atoi/mcp.json");
    const address = "https://atoi.app/api/mcp";
    writeFileSync(config, readFileSync(config, "utf8").replace('transport: "local",', 'transport: "hosted",'));
    commitAll(hosted);
    const early = await prove([...both, "--source", hosted], { machine: working, tool: hosted });
    assert.equal(early.code, 1);
    writeFileSync(manifest, JSON.stringify({ mcpServers: { atoi: { type: "streamable-http", url: address } } }));
    commitAll(hosted);
    const run = await prove([...both, "--source", hosted], { machine: working, tool: hosted });
    assert.equal(run.code, 0, run.output);
    for (const client of ["claude-code", "codex"]) {
      const claim = `the installed plugin connects to ${address}`;
      assert.deepEqual(contradicted(early, client).map((entry) => entry.claim), [claim]);
      const { status, assertions, notes } = resultOf(run, client);
      assert.equal(status, "proven");
      assert.ok(assertions.some((entry: any) => entry.claim === claim && entry.evidence.includes(address)));
      assert.ok(!assertions.some((entry: any) => /bridge|atoi mcp serve/.test(entry.claim)), "there is no bridge to start");
      assert.match(notes.join(), /nobody signed in/);
    }
    assert.doesNotMatch(run.receipt.proofClass, /bridge/);
  });

  it("fails Codex when it does not tell the bridge where the plugin is", async () => {
    const run = await prove(["--clients", "codex", "--source", source], { machine: { codex: "hides the plugin folder" } });
    assert.equal(run.code, 1);
    assert.deepEqual(contradicted(run, "codex").map(({ claim }) => claim.replace(/.*, and /, "")), ["Codex gives it PLUGIN_ROOT and PLUGIN_DATA"]);
  });

  it("fails when GitHub moved between the clone and the client, and names the first file that differs", async () => {
    const moved = copySource();
    appendFileSync(join(moved, "README.md"), "\nlater\n");
    const later = commitAll(moved);
    const run = await prove([...both, "--source", "owner/name"], { machine: working, github: { proof: source, clients: moved } });
    assert.equal(run.code, 1);
    assert.equal(run.receipt.commit, commit);
    for (const client of ["claude-code", "codex"]) {
      assert.equal(resultOf(run, client).commit, later);
      const [{ claim, evidence }, ...others] = contradicted(run, client);
      assert.match(claim, new RegExp(`fetches commit ${commit.slice(0, 12)}`));
      assert.match(evidence, new RegExp(`it holds ${later.slice(0, 12)}: README\\.md has other content`));
      assert.deepEqual(others, [], "the plugin itself is the same in both commits");
    }
  });

  it("does not observe the commit of a client that keeps no history, even inside another repository", async () => {
    const around = mkdtempSync(join(base, "history-"));
    git(around, "init", "--quiet");
    writeFileSync(join(around, "file"), "");
    commitAll(around);
    const run = await prove([...both, "--source", "owner/name"], {
      machine: { claude: "keeps no history", codex: "keeps no history" },
      github: { proof: source, clients: source },
      out: join(around, "out"),
    });
    assert.equal(run.code, 2, run.output);
    for (const client of ["claude-code", "codex"]) {
      const { status, commit, assertions } = resultOf(run, client);
      assert.deepEqual([status, commit], ["inconclusive", null]);
      const [missed, ...others] = assertions.filter(({ held }: { held: boolean }) => !held);
      assert.match(missed.evidence, /^not observed: .*no commit/);
      assert.deepEqual(others, []);
    }
  });

  it("proves a branch on GitHub, and the receipt names it", async () => {
    const branched = copySource();
    git(branched, "switch", "--quiet", "--create", "try-it");
    appendFileSync(join(branched, "plugins/atoi/skills/atoi/SKILL.md"), "\non the branch\n");
    const tip = commitAll(branched);
    git(branched, "switch", "--quiet", "main");
    const run = await prove([...both, "--source", "owner/name", "--ref", "try-it"], {
      machine: working,
      github: { proof: branched, clients: branched },
    });
    assert.equal(run.code, 0, run.output);
    assert.deepEqual([run.receipt.source, run.receipt.ref, run.receipt.commit], ["github:owner/name", "try-it", tip]);
    const added = run.calls.filter(({ args }) => args.includes("add") && args.includes("marketplace")).map(({ args }) => args[3]);
    assert.deepEqual(added, ["owner/name@try-it", "owner/name@try-it"]);
  });

  it("fails both clients when the plugin has no mcp.json", async () => {
    const broken = copySource();
    rmSync(join(broken, "plugins/atoi/mcp.json"));
    commitAll(broken);
    const run = await prove([...both, "--source", broken], { machine: working });
    assert.equal(run.code, 1);
    for (const client of ["claude-code", "codex"]) {
      assert.equal(resultOf(run, client).status, "failed");
      assert.match(contradicted(run, client).at(0)!.claim, /`atoi mcp serve`/);
    }
  });

  it("fails both clients when the plugin starts something else than `atoi mcp serve`", async () => {
    const broken = copySource();
    const mcp = join(broken, "plugins/atoi/mcp.json");
    writeFileSync(mcp, readFileSync(mcp, "utf8").replace('"serve"', '"server"'));
    commitAll(broken);
    const run = await prove([...both, "--source", broken], { machine: working });
    assert.equal(run.code, 1);
    for (const client of ["claude-code", "codex"]) {
      const [declares, starts] = contradicted(run, client);
      assert.match(declares.claim, /declares the bridge `atoi mcp serve`/);
      assert.match(starts.evidence, /was run as `atoi mcp server`/);
    }
  });

  it("does not read a disconnected bridge as connected, whatever the client's log says", async () => {
    const fault = "does not start the bridge";
    const run = await prove(["--source", source], { machine: { claude: fault, codex: fault, "cursor-agent": fault } });
    assert.equal(run.code, 1);
    for (const client of ["claude-code", "codex", "cursor"]) {
      assert.equal(resultOf(run, client).status, "failed");
      assert.match(contradicted(run, client)[0].evidence, /the stand-in for atoi was not run/);
    }
  });

  it("says that a client is not installed, for all three, and records nothing", async () => {
    const own = copySource();
    const run = await prove(["--source", own, "--record"], { tool: own });
    assert.equal(run.code, 2);
    assert.deepEqual(
      run.receipt.results.map(({ client, status, assertions, notes }: any) => [client, status, assertions, notes]),
      ["claude", "codex", "cursor-agent"].map((command) => [
        command === "claude" ? "claude-code" : command === "codex" ? "codex" : "cursor",
        "not installed",
        [],
        [`\`${command}\` is not on the PATH of this machine`],
      ]),
    );
    assert.match(run.output, /Nothing is recorded: no client was proven\./);
    assert.equal(git(own, "status", "--porcelain"), "");
  });

  it("is not a full success when one of the clients asked for is missing, but can be recorded", async () => {
    const own = copySource();
    const run = await prove(["--source", own, "--record"], { tool: own, machine: { claude: "works" } });
    assert.equal(run.code, 2, run.output);
    assert.deepEqual(run.receipt.results.map(({ status }: any) => status), ["proven", "not installed", "not installed"]);
    assert.deepEqual(checkReceipts(own), []);
    const [receipt] = git(own, "ls-files", "--others", "--exclude-standard").split("\n");
    assert.match(receipt, new RegExp(`^docs/proofs/install/.*-${commit.slice(0, 12)}\\.json$`));
    assert.match(readFileSync(join(own, "docs/proofs/install/README.md"), "utf8"), /proven \d+\/\d+, 2\.1\.358 \| not installed \| not installed \| no \|/);
  });

  const nowhere = join(base, "nowhere");
  const refused: Array<[title: string, args: string[], message: RegExp]> = [
    ["an unknown option", ["--recrod"], /Unknown option '--recrod'/],
    ["an unknown client", ["--clients", "claude-code,vim"], /There is no client named vim\. Use claude-code, codex, cursor\./],
    ["an option without its value", ["--clients"], /--clients/],
    ["a folder that does not exist", ["--source", nowhere], /--source .*nowhere is not a folder/],
    ["a folder that is not a repository", ["--source", tmpdir()], /is not a git repository/],
    ["a repository that cannot be reached", ["--source", "owner/name"], /Could not clone https:\/\/github\.com\/owner\/name\.git/],
    ["a ref that does not exist", ["--source", source, "--ref", "gone"], /Could not clone .*gone/s],
  ];
  for (const [title, args, message] of refused) {
    it(`stops at ${title} with a plain reason, before any client runs`, async () => {
      const own = copySource();
      const run = await prove([...args, "--record"], {
        machine: working,
        tool: own,
        github: { proof: nowhere, clients: nowhere },
      });
      assert.equal(run.code, 2);
      assert.match(run.output, message);
      assert.doesNotMatch(run.output, /\n\s+at /, "no stack trace");
      assert.deepEqual(run.calls, []);
      assert.equal(run.receipt, null);
      assert.equal(git(own, "status", "--porcelain"), "");
    });
  }

  it("prints how to use it for --help, and runs nothing", async () => {
    const run = await prove(["--help"], { machine: working });
    assert.equal(run.code, 0);
    assert.match(run.output, /^Usage: pnpm proof:install/);
    assert.deepEqual(run.calls, []);
    assert.equal(run.receipt, null);
  });

  it("reads owner/name as GitHub even beside a folder of that name, and says so", async () => {
    const cwd = mkdtempSync(join(base, "cwd-"));
    mkdirSync(join(cwd, "owner/name"), { recursive: true });
    const run = await prove(["--clients", "codex", "--source", "owner/name"], {
      cwd,
      machine: working,
      github: { proof: source, clients: source },
    });
    assert.equal(run.code, 0, run.output);
    assert.equal(run.receipt.source, "github:owner/name");
    assert.match(run.output, /owner\/name is read as the repository on GitHub\. For the folder of that name, write \.\/owner\/name\./);
  });

  it("names uncommitted changes, which the clone does not have, and does not record beside them", async () => {
    const dirty = copySource();
    appendFileSync(join(dirty, "plugins/atoi/mcp.json"), "broken");
    writeFileSync(join(dirty, "new file.txt"), "");
    const run = await prove(["--clients", "claude-code", "--source", dirty], { machine: working });
    assert.equal(run.code, 0, run.output);
    assert.match(run.output, /not in the commit that is proven: .*plugins\/atoi\/mcp\.json, new file\.txt/);
    const recording = await prove(["--clients", "claude-code", "--source", dirty, "--record"], { machine: working, tool: dirty });
    assert.equal(recording.code, 2);
    assert.match(recording.output, /Commit or stash .* before you record/);
    assert.deepEqual(recording.calls, []);
  });

  it("gives each client a home of its own and none of the machine's other variables", async () => {
    const run = await prove([...both, "--source", source], {
      machine: working,
      env: { SOME_API_KEY: "synthetic", CODEX_HOME: "/elsewhere", CLAUDE_CONFIG_DIR: "/elsewhere", HTTPS_PROXY: "http://127.0.0.1:1", LANG: "C" },
    });
    const homes = new Set(run.calls.map(({ client, env }) => `${client} ${env.HOME}`));
    assert.equal(homes.size, 2);
    // macOS itself puts __CF_USER_TEXT_ENCODING into the environment of a Node program, also when it starts with an empty one.
    const notOurs = ["_", "PWD", "SHLVL", "OLDPWD", "__CF_USER_TEXT_ENCODING"];
    for (const { env } of run.calls) {
      assert.notEqual(env.HOME, run.home);
      assert.deepEqual(Object.keys(env).filter((name) => !notOurs.includes(name)).sort(), ["HOME", "HTTPS_PROXY", "LANG", "PATH"]);
    }
  });

  const addSkill = (folder: string, name: string) => {
    mkdirSync(join(folder, ".agents/skills", name), { recursive: true });
    writeFileSync(join(folder, ".agents/skills", name, "SKILL.md"), "");
  };

  it("keeps the skills of the host's home and of the folder around the run out of Codex", async () => {
    const host = mkdtempSync(join(base, "host-"));
    addSkill(host, "host-only");
    const around = mkdtempSync(join(base, "around-"));
    addSkill(around, "around-only");
    git(around, "init", "--quiet");
    const out = join(around, "out");
    const run = await prove(["--clients", "codex", "--source", source], { machine: working, env: { HOME: host }, out });
    assert.equal(run.code, 0, run.output);
    assert.doesNotMatch(run.text!, /host-only|around-only/);
    const claim = resultOf(run, "codex").assertions.find((entry: any) => /no skill from outside/.test(entry.claim));
    assert.match(claim.evidence, /^skills listed: atoi:atoi$/);
  });

  it("fails Codex when its prompt lists a skill from somewhere else", async () => {
    const elsewhere = mkdtempSync(join(base, "elsewhere-"));
    addSkill(elsewhere, "smuggled");
    const reach = `link="$HOME/.agents"; [ -e "$link" ] || ln -s "${elsewhere}/.agents" "$link"`;
    const run = await prove(["--clients", "codex", "--source", source], { machine: working, before: { codex: reach } });
    assert.equal(run.code, 1);
    assert.match(contradicted(run, "codex").map(({ evidence }) => evidence).join(), /^smuggled from /);
  });

  it("keeps credentials, addresses, ids and the paths of the machine out of the receipt", async () => {
    const secret = ["atoi", "oauth", "a1".repeat(32)].join("_");
    const own = copySource();
    const run = await prove(["--source", own, "--record"], {
      tool: own,
      secret,
      machine: { claude: "leaks", codex: "leaks", "cursor-agent": "works" },
    });
    const recorded = git(own, "ls-files", "--others", "--exclude-standard").split("\n").filter(Boolean);
    const written = [run.text!, ...recorded.map((path) => readFileSync(join(own, path), "utf8"))];
    assert.equal(written.length, 2, run.output);
    for (const text of written) {
      for (const hidden of [secret, "someone@private.example", "0c04d9e9-8953-4741-9a62-eb166e3be81a", "7d24eb54-a58b-42ec-83b0-d78a8fc8e555", base]) {
        assert.equal(text.includes(hidden), false, `${hidden} is not in the receipt`);
      }
      assert.match(text, /<email>/);
      assert.match(text, /<id>/);
      assert.match(text, /<home>\/\.codex/);
      assert.doesNotMatch(text, /\/home\//);
      assert.doesNotMatch(text, /the instructions of the client/, "the prompt of Codex is not ours to publish");
    }
  });

  const tools: string[] = JSON.parse(readFileSync(join(source, "tooling/reference/mcp-reference.json"), "utf8")).tools.map(
    (tool: { name: string }) => tool.name,
  );
  /** An installed `atoi` that is signed in for one home, and the way it serves its tools. */
  const signedIn = (home: string, serve: string) => `case "$*" in
    --version) echo 0.4.2 ;;
    "account status --json") echo '{"data":{"connected":true,"summary":"someone in a private workspace"}}' ;;
    "mcp serve") test "$HOME" = "${home}" && ${serve} ;;
  esac`;
  const said = (id: number, body: string) => `echo '{"jsonrpc":"2.0","id":${id},${body}}'`;
  const listing = (names: string[]) => said(2, `"result":{"tools":[${names.map((name) => `{"name":"${name}"}`).join(",")}]}`);
  const welcome = said(1, '"result":{"protocolVersion":"2025-11-25"}');
  /** Answers each request with a shell command. The command `:` leaves a request open. */
  const answering = ({ initialize = welcome, list = listing(tools) }) => `while read -r line; do case "$line" in
      *'"server/discover"'*) ${said(0, '"error":{"code":-32601}')} ;;
      *'"initialize"'*) ${initialize} ;;
      *'"tools/list"'*) ${list} ;;
    esac; done`;
  const [first, ...others] = tools;
  type Operator = { title: string; serve: string; status: "proven" | "failed" | "inconclusive"; evidence: RegExp; fault?: FakeSettings["fault"] };
  const operators: Operator[] = [
    { title: "proves the tools of a signed-in operator apart from the start of the bridge", serve: answering({}), status: "proven", evidence: /^15 tools$/ },
    { title: "proves a bridge that ends after it listed its tools", serve: answering({ list: `${listing(tools)}; exit 0` }), status: "proven", evidence: /^15 tools$/ },
    { title: "fails a bridge that leaves out a tool", serve: answering({ list: listing(others) }), status: "failed", evidence: /^14 tools, without atoi_projects$/ },
    {
      title: "fails a bridge that lists another tool",
      serve: answering({ list: listing(["atoi_other", ...others]) }),
      status: "failed",
      evidence: /^15 tools, without atoi_projects, also atoi_other$/,
    },
    { title: "fails a bridge that lists no tools", serve: answering({ list: listing([]) }), status: "failed", evidence: /^0 tools, without atoi_projects, / },
    {
      title: "fails a bridge that refuses to list its tools",
      serve: answering({ list: said(2, '"error":{"code":-32603}') }),
      status: "failed",
      evidence: /^the installed atoi refused tools\/list with error -32603$/,
    },
    {
      title: "fails a bridge that never answers when it is asked for its tools",
      serve: answering({ list: ":" }),
      status: "failed",
      evidence: /^the installed atoi did not answer tools\/list within 4 seconds$/,
    },
    {
      title: "fails a bridge that refuses the handshake",
      serve: answering({ initialize: said(1, '"error":{"code":-32602}') }),
      status: "failed",
      evidence: /^the installed atoi refused initialize with error -32602$/,
    },
    {
      title: "fails a bridge that never answers the handshake",
      serve: answering({ initialize: ":" }),
      status: "failed",
      evidence: /^the installed atoi did not answer initialize within 4 seconds$/,
    },
    {
      title: "fails a bridge whose answer to the handshake carries no protocol version",
      serve: answering({ initialize: said(1, '"result":{}') }),
      status: "failed",
      evidence: /^the installed atoi answered initialize without a protocolVersion$/,
    },
    { title: "fails a bridge that breaks off with an error", serve: "exit 3", status: "failed", evidence: /^the installed atoi ended first, with exit code 3$/ },
    { title: "fails a bridge that ends early without an error", serve: "exit 0", status: "failed", evidence: /^the installed atoi ended first, with exit code 0$/ },
    { title: "fails a bridge that a signal ends", serve: "kill -9 $$", status: "failed", evidence: /^the installed atoi ended first, by SIGKILL$/ },
    {
      title: "fails a bridge that ends when it is asked for its tools",
      serve: answering({ list: "exit 0" }),
      status: "failed",
      evidence: /^the installed atoi ended first, with exit code 0$/,
    },
    {
      title: "does not observe the tools when the client leaves between two requests",
      serve: answering({}),
      fault: "leaves during the handshake",
      status: "inconclusive",
      evidence: /^not observed: the client left before a list of tools came back; the stand-in for atoi was run as `atoi mcp serve` and asked for server\/discover$/,
    },
    {
      title: "does not observe the tools when the client leaves after a right answer to the handshake",
      serve: answering({}),
      fault: "leaves before notifications/initialized",
      status: "inconclusive",
      evidence: /^not observed: the client left before a list of tools came back; the stand-in for atoi was run as `atoi mcp serve` and asked for server\/discover, initialize$/,
    },
    {
      title: "does not observe the tools when the client leaves while it waits for them",
      serve: answering({ list: ":" }),
      fault: "leaves while tools/list is open",
      status: "inconclusive",
      evidence: /^not observed: the client left before a list of tools came back; tools\/list had been open for [123](\.\d)? seconds; the stand-in for atoi was run as `atoi mcp serve`/,
    },
    {
      title: "does not observe the tools when the client leaves during a handshake that is still open",
      serve: answering({ initialize: ":" }),
      fault: "leaves while initialize is open",
      status: "inconclusive",
      evidence: /^not observed: the client left before a list of tools came back; initialize had been open for [123](\.\d)? seconds; /,
    },
  ];
  for (const { title, serve, status, evidence, fault } of operators) {
    it(title, async () => {
      assert.equal(first, "atoi_projects");
      const host = mkdtempSync(join(base, "operator-"));
      const programs = { atoi: signedIn(host, serve) };
      const machine = fault ? { claude: fault, codex: fault } : working;
      const run = await prove([...both, "--source", source], { machine, programs, env: { HOME: host } });
      assert.equal(run.code, { proven: 0, failed: 1, inconclusive: 2 }[status], run.output);
      assert.deepEqual([run.receipt.atoi, run.receipt.operator], [{ version: "0.4.2" }, { connected: true }]);
      assert.doesNotMatch(run.text!, /private workspace/);
      for (const client of ["claude-code", "codex"]) {
        const claims = resultOf(run, client).assertions;
        assert.equal(claims.find((entry: any) => /starts `atoi mcp serve`/.test(entry.claim)).held, true);
        const claim = claims.find((entry: any) => /^signed in to Atoi, /.test(entry.claim));
        assert.match(claim.evidence, evidence);
        assert.deepEqual([claim.held, claim.observed], [status === "proven", status !== "inconclusive"]);
        assert.equal(resultOf(run, client).status, status);
      }
    });
  }

  it("proves Cursor by the bridge it starts and the marker it returns", async () => {
    const run = await prove(["--clients", "cursor", "--source", source], { machine: { "cursor-agent": "works" } });
    assert.equal(run.code, 0, run.output);
    assert.equal(resultOf(run, "cursor").status, "proven");
  });

  it("fails Cursor when the agent does not have the instructions of the skill", async () => {
    const run = await prove(["--clients", "cursor", "--source", source], { machine: { "cursor-agent": "loses the skill" } });
    assert.equal(run.code, 1);
    assert.match(contradicted(run, "cursor")[0].evidence, /the agent answered "NOT-LOADED"/);
  });

  it("calls Cursor inconclusive, not failed, when it is not signed in", async () => {
    const run = await prove(["--clients", "cursor", "--source", source], { machine: { "cursor-agent": "is not signed in" } });
    assert.equal(run.code, 2);
    assert.equal(resultOf(run, "cursor").status, "inconclusive");
    assert.match(run.output, /CURSOR_API_KEY/);
  });

  it("keeps the steps of a client whose proof stops with an error, and does not hold the error against the plugin", () => {
    const client = startClient("codex", mkdtempSync(join(base, "stops-")));
    const result = runProver(client, () => {
      client.step(process.execPath, ["--version"]);
      client.claim("the first claim", { finished: true }, true, "seen");
      throw new Error("something unexpected");
    });
    assert.equal(result.steps.length, 1);
    assert.equal(result.status, "inconclusive");
    assert.match(result.assertions.at(-1)!.evidence, /something unexpected/);
  });

  it("does not observe a claim whose command never finished", () => {
    const client = startClient("codex", mkdtempSync(join(base, "hangs-")));
    const result = runProver(client, () => {
      const step = client.step(process.execPath, ["-e", "setTimeout(() => {}, 60_000)"], { timeoutMs: 200 });
      client.claim("it installs", step, true, step.output);
    });
    assert.equal(result.status, "inconclusive");
    assert.deepEqual([result.assertions[0].observed, result.assertions[0].held], [false, false]);
    assert.match(result.assertions[0].evidence, /did not finish/);
  });
});
