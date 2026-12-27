import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { delimiter, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { atoiConfig } from "../atoi.config.ts";
import type { StandInEntry, StandInSettings } from "./atoi-stand-in.ts";
import { firstDifference, packageDigest, readFiles, type Files } from "./package-files.ts";
import { record, settle, tally, toolVersion, type Claim, type ClientResult, type InstallReceipt } from "./receipts.ts";
import { scrubCredentials, serializeProof } from "./scrub.ts";

type Step = { argv: string[]; exit: number | null; output: string };
type Result = ClientResult & { assertions: Required<Omit<Claim, "source">>[]; notes: string[]; steps: Step[] };
/** Whether something could be seen at all, and if not, why. */
type Seen = { finished: boolean; reason?: string };
type Outcome = Seen & { exit: number | null; stdout: string; output: string };
type StepOptions = { timeoutMs?: number; cwd?: string; private?: boolean };
type InstalledAtoi = { path: string; version: string; connected: boolean };
type Package = {
  clone: string;
  commit: string;
  /** What each client is told to add: the clone, or the repository on GitHub. */
  marketplace: string;
  onGitHub: boolean;
  folder: string;
  files: Files;
  name: string;
  version: string;
  skills: string[];
  claudeId: string;
  codexId: string;
};

/** A reason to stop that the person who ran the tool can act on. */
class Refusal extends Error {}

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const programs = { "claude-code": "claude", codex: "codex", cursor: "cursor-agent" };
type ClientName = keyof typeof programs;
const clientNames = Object.keys(programs) as ClientName[];
const BRIDGE = ["mcp", "serve"];
/** The address that the plugin names instead of the bridge, once `atoi.config.ts` says so. */
const HOSTED = atoiConfig.mcp.transport === "hosted" ? atoiConfig.door.resource : null;
const DEFAULT_TIMEOUT_MS = 180_000;
/** Codex goes on without a server that is not up after about a second. A busy machine needs longer to start one. */
const CODEX_WAIT_MS = 60_000;
/**
 * A request that the bridge leaves open for longer than this counts against the bridge. The limit has to be shorter than
 * any client waits before it leaves, or a silent bridge looks like a client that left. Measured on 2026-12-27, the
 * shortest such wait is 5 seconds: that of `claude mcp list` 2.1.358 for a list of tools. Codex 0.180.0 waits 30 seconds.
 * Cursor was not measured. The limit also has to leave time for a slow start: a busy machine took less than half a
 * second to bring `atoi` 0.3.4 as far as its sign-in check.
 */
const ANSWER_LIMIT_MS = 4_000;

/** The variables a client gets besides PATH and HOME. The second row lets it reach GitHub from behind a proxy. */
const passedOn = [
  ...["LANG", "LC_ALL", "TERM", "TMPDIR", "USER"],
  ...["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"].flatMap((name) => [name, name.toLowerCase()]),
  ...["SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "GIT_SSL_CAINFO"],
];

const short = (commit: string) => commit.slice(0, 12);
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const code = (words: string[]) => `\`${words.join(" ")}\``;

function parseJson(text: string): any {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function findProgram(name: string): string | null {
  for (const folder of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
    const path = join(folder, name);
    try {
      accessSync(path, constants.X_OK);
      if (statSync(path).isFile()) return path;
    } catch {}
  }
  return null;
}

/** Runs a program and says whether it came to an end by itself. */
function runProgram(command: string, args: string[], options: { env?: NodeJS.ProcessEnv; cwd?: string; timeoutMs?: number } = {}): Outcome {
  const timeout = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const { status, stdout, stderr, error } = spawnSync(command, args, {
    cwd: options.cwd,
    env: options.env ?? process.env,
    encoding: "utf8",
    timeout,
    maxBuffer: 64 * 1024 * 1024,
  });
  const timedOut = (error as NodeJS.ErrnoException | undefined)?.code === "ETIMEDOUT";
  return {
    finished: status !== null,
    reason: `${code([command, ...args])} did not finish${timedOut ? ` within ${timeout / 1000} seconds` : error ? `: ${error.message}` : ""}`,
    exit: status,
    stdout: stdout ?? "",
    output: `${stdout ?? ""}${stderr ?? ""}`,
  };
}

/** Puts a recording stand-in for `atoi` into a folder, to go first on a client's PATH. */
function putStandIn(folder: string, atoi: InstalledAtoi | null) {
  const [runs, log, settings] = ["atoi.runs", "atoi.log", "atoi.json"].map((name) => join(folder, name));
  const installed = atoi?.connected ? { command: atoi.path, home: homedir() } : null;
  writeFileSync(settings, JSON.stringify({ log, answerLimitMs: ANSWER_LIMIT_MS, installed } satisfies StandInSettings));
  const quoted = (path: string) => `'${path.replaceAll("'", "'\\''")}'`;
  const script = [process.execPath, join(repoRoot, "tooling/atoi-stand-in.ts"), settings].map(quoted);
  // The shell writes down the start, because an impatient client can be gone before Node is up.
  writeFileSync(join(folder, "atoi"), `#!/bin/sh\nprintf '%s\\n' "$*" >> ${quoted(runs)}\nexec ${script.join(" ")} "$@"\n`);
  chmodSync(join(folder, "atoi"), 0o755);
  return { runs, log };
}

const homeOf = (name: ClientName, runFolder: string) => join(runFolder, name, "home");

/** Prepares an empty home for a client. The result collects what its proof does and finds. */
export function startClient(name: ClientName, runFolder: string, redact = scrubCredentials, atoi: InstalledAtoi | null = null) {
  const home = homeOf(name, runFolder);
  const [bin, workspace] = ["bin", "workspace"].map((part) => join(runFolder, name, part));
  for (const folder of [home, bin, workspace]) mkdirSync(folder, { recursive: true });
  // A client looks for skills up to the root of the repository it works in. This makes the empty workspace that root.
  runProgram("git", ["init", "--quiet", workspace]);
  const written = putStandIn(bin, atoi);
  const linesOf = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean) : []);
  const names = name === "cursor" ? [...passedOn, "CURSOR_API_KEY"] : passedOn;
  const env = {
    ...Object.fromEntries(names.filter((variable) => process.env[variable]).map((variable) => [variable, process.env[variable]])),
    PATH: [bin, process.env.PATH].join(delimiter),
    HOME: home,
  };
  const result: Result = { client: name, status: "inconclusive", clientVersion: null, commit: null, assertions: [], notes: [], steps: [] };
  return {
    home,
    workspace,
    result,
    atoi,
    step(command: string, args: string[], options: StepOptions = {}): Outcome {
      const outcome = runProgram(command, args, { env, cwd: options.cwd ?? workspace, timeoutMs: options.timeoutMs });
      result.steps.push({
        argv: [command, ...args].map(redact),
        exit: outcome.exit,
        output: options.private ? `<withheld: ${outcome.output.length} characters>` : redact(outcome.output).slice(0, 4000),
      });
      return outcome;
    },
    /** Records a claim. What an unfinished command says is not held against the plugin. */
    claim(claim: string, seen: Seen, held: boolean, evidence: string) {
      result.assertions.push({
        claim,
        held: seen.finished && held,
        observed: seen.finished,
        evidence: redact(seen.finished ? evidence : `not observed: ${seen.reason}`).slice(0, 600),
      });
    },
    /** What the stand-in for `atoi` wrote down so far: the arguments of each start, and what came after. */
    bridge: () => ({ runs: linesOf(written.runs), entries: linesOf(written.log).map((line): StandInEntry => JSON.parse(line)) }),
  };
}
type Client = ReturnType<typeof startClient>;

/** Runs one client's proof. When it stops with an error, what it found so far is kept and the rest was not observed. */
export function runProver(client: Client, prove: (client: Client) => void): Result {
  try {
    prove(client);
  } catch (error) {
    client.claim("the proof runs to its end", { finished: false, reason: (error as Error).message }, false, "");
  }
  client.result.status = settle(client.result.assertions);
  return client.result;
}

/** Claims that the client fetched the commit that was cloned. A client that was given the clone cannot differ. */
function claimCommit(client: Client, pkg: Package, label: string, step: Outcome, checkout: string | undefined) {
  if (!pkg.onGitHub) {
    client.result.commit = pkg.commit;
    return;
  }
  const claim = `${label} fetches commit ${short(pkg.commit)}`;
  if (!checkout) {
    client.claim(claim, step.finished ? { finished: false, reason: "the client does not say where its copy is" } : step, false, "");
    return;
  }
  const head = client.step("git", ["--git-dir", join(checkout, ".git"), "rev-parse", "HEAD"]);
  if (head.exit !== 0) {
    client.claim(claim, { finished: false, reason: "the client's copy names no commit" }, false, "");
    return;
  }
  const commit = head.stdout.trim();
  client.result.commit = commit;
  const difference = commit === pkg.commit ? "" : `: ${firstDifference(readFiles(pkg.clone), readFiles(checkout)) ?? "every file is the same"}`;
  client.claim(claim, head, commit === pkg.commit, `it holds ${short(commit)}${difference}`);
}

function claimFiles(client: Client, pkg: Package, step: Outcome, folder: string | undefined) {
  const difference = folder && existsSync(folder) ? firstDifference(pkg.files, readFiles(folder)) : "no installed files were found";
  client.claim(
    `the installed files are the ${pkg.files.size} files of ${atoiConfig.plugin.dir} at ${short(pkg.commit)}`,
    step,
    difference === null,
    difference ?? `${pkg.files.size} files, each with the same content`,
  );
}

/** Claims that the client read the plugin's server as this package means it. */
function claimServer(client: Client, step: Outcome, server: any, held: boolean, more = "") {
  const evidence = server ? JSON.stringify(server) : `no server named ${atoiConfig.mcp.server}`;
  const claim = HOSTED ? `connects to ${HOSTED}` : `declares the bridge ${code(["atoi", ...BRIDGE])}${more}`;
  client.claim(`the installed plugin ${claim}`, step, held, evidence);
}

const methodOf = (entries: StandInEntry[], request?: string) => entries.find((entry) => entry.asked && entry.request === request)?.asked;

/**
 * Says what the installed `atoi` did wrong, if it did: the first thing that keeps a client from the list of tools. Another
 * refusal does not. After a refused `server/discover`, for example, a client goes on with `initialize`.
 */
function faultOf(entries: StandInEntry[]): string | null {
  for (const { request, became, code, protocolVersion, ended } of entries) {
    if (ended) return `the installed atoi ended first, ${ended}`;
    const method = methodOf(entries, request);
    if (became === "overdue") return `the installed atoi did not answer ${method} within ${ANSWER_LIMIT_MS / 1000} seconds`;
    if (became === "refused" && (method === "initialize" || method === "tools/list")) return `the installed atoi refused ${method} with error ${code}`;
    if (protocolVersion === null) return "the installed atoi answered initialize without a protocolVersion";
  }
  return null;
}

/** Claims that the client started the bridge. Only the stand-in's own log counts, never what the client says about it. */
function claimBridge(client: Client, pkg: Package, label: string, step: Outcome, said = "") {
  if (HOSTED) {
    client.result.notes.push(`the plugin names ${HOSTED}, and nobody signed in there${said && `. ${label} says: ${said}`}`);
    return;
  }
  const { runs, entries } = client.bridge();
  const asked = [...new Set(entries.flatMap(({ asked }) => asked ?? []))];
  const fault = client.atoi?.connected ? faultOf(entries) : null;
  const started = runs.includes(BRIDGE.join(" "));
  const how = runs.length > 0 ? `run as ${code(["atoi", ...(started ? BRIDGE : [runs[0]])])}` : "not run";
  const evidence = `the stand-in for atoi was ${how}${asked.length > 0 ? ` and asked for ${asked.join(", ")}` : ""}`;
  const seen: Seen = started ? { finished: true } : step;
  const waiting = entries
    .filter(({ became }) => became === "left open")
    .map(({ request, seconds }) => `${methodOf(entries, request)} had been open for ${seconds} seconds`);
  /** A client that left too early to see this says nothing against the plugin. A bridge at fault does. */
  const cutOffBefore = (what: string, reached: boolean): Seen =>
    started && !reached && !fault ? { finished: false, reason: [`the client left before ${what}`, ...waiting, evidence].join("; ") } : seen;
  client.claim(`${label} starts ${code(["atoi", ...BRIDGE])}`, seen, started, `${evidence}${said && `. ${label} says: ${said}`}`);
  client.claim(
    `${label} asks the bridge for its tools`,
    cutOffBefore("the end of the handshake", asked.includes("notifications/initialized") || asked.includes("tools/list")),
    asked.includes("tools/list"),
    fault ? `${evidence}. But ${fault}` : evidence,
  );
  if (!client.atoi?.connected) return;

  const described: string[] = readJson(join(pkg.clone, "tooling/reference/mcp-reference.json")).tools.map((tool: { name: string }) => tool.name);
  const lists = entries.flatMap(({ tools }) => (tools ? [tools] : []));
  const listed = [...new Set(lists.flat())];
  const missing = described.filter((name) => !listed.includes(name));
  const extra = listed.filter((name) => !described.includes(name));
  client.claim(
    `signed in to Atoi, ${label} lists the ${described.length} tools the package describes`,
    cutOffBefore("a list of tools came back", lists.length > 0),
    missing.length + extra.length === 0,
    lists.length === 0 && fault
      ? fault
      : [`${listed.length} tools`, missing.length > 0 && `without ${missing.join(", ")}`, extra.length > 0 && `also ${extra.join(", ")}`]
          .filter(Boolean)
          .join(", "),
  );
}

function proveClaudeCode(client: Client, pkg: Package) {
  const label = "Claude Code";
  const claude = (...args: string[]) => client.step("claude", args);

  const validate = claude("plugin", "validate", "--strict", pkg.clone);
  client.claim("`claude plugin validate --strict` accepts the marketplace", validate, validate.exit === 0, validate.output);
  const add = claude("plugin", "marketplace", "add", pkg.marketplace);
  client.claim(`${label} adds the marketplace`, add, add.exit === 0, add.output);
  const known = claude("plugin", "marketplace", "list", "--json");
  const marketplace = parseJson(known.stdout)?.find((item: any) => `${pkg.name}@${item.name}` === pkg.claudeId);
  claimCommit(client, pkg, label, known, marketplace?.installLocation);
  const install = claude("plugin", "install", pkg.claudeId);
  client.claim(`${label} installs ${pkg.claudeId}`, install, install.exit === 0, install.output);

  const list = claude("plugin", "list", "--json");
  const entry = parseJson(list.stdout)?.find((item: any) => item.id === pkg.claudeId);
  client.claim(`the installed version is ${pkg.version}`, list, entry?.version === pkg.version, `version ${entry?.version ?? "not listed"}`);
  claimFiles(client, pkg, list, entry?.installPath);
  const server = entry?.mcpServers?.[atoiConfig.mcp.server];
  const wanted = HOSTED ? { type: "http", url: HOSTED } : { type: "stdio", command: "atoi", args: BRIDGE };
  claimServer(client, list, server, JSON.stringify(server) === JSON.stringify(wanted));

  const details = claude("plugin", "details", pkg.claudeId);
  const skillLine = details.stdout.match(/Skills \(\d+\)\s+(.*)/);
  const loaded = (skillLine?.[1] ?? "").split(/[,\s]+/).filter(Boolean).sort();
  client.claim(
    `${label} loads these skills and no others: ${pkg.skills.join(", ")}`,
    details,
    loaded.join() === pkg.skills.join(),
    skillLine?.[0] ?? details.output,
  );

  // Claude Code starts a plugin's servers for `mcp list` only in a folder that the person trusts.
  const configFile = join(client.home, ".claude.json");
  const config = existsSync(configFile) ? readJson(configFile) : {};
  config.projects = { [realpathSync(client.workspace)]: { hasTrustDialogAccepted: true } };
  writeFileSync(configFile, JSON.stringify(config));
  const servers = claude("mcp", "list");
  const line = servers.stdout.split("\n").find((text) => text.startsWith(`plugin:${pkg.name}:${atoiConfig.mcp.server}:`));
  claimBridge(client, pkg, label, servers, line ?? servers.output.trim());
}

function proveCodex(client: Client, pkg: Package) {
  const label = "Codex";
  const codex = (...args: string[]) => client.step("codex", args);
  const wait = `mcp_optional_startup_grace_ms = ${CODEX_WAIT_MS}`;
  mkdirSync(join(client.home, ".codex"), { recursive: true });
  writeFileSync(join(client.home, ".codex/config.toml"), `${wait}\n`);
  client.result.notes.push(`Codex was told to wait up to ${CODEX_WAIT_MS / 1000} seconds for the bridge, with ${code([wait])} in its config.toml`);

  const add = codex("plugin", "marketplace", "add", pkg.marketplace, "--json");
  client.claim(`${label} adds the marketplace`, add, add.exit === 0, add.output);
  claimCommit(client, pkg, label, add, parseJson(add.stdout)?.installedRoot);
  const list = codex("plugin", "list");
  const catalog = ".agents/plugins/marketplace.json";
  client.claim(`${label} reads the catalog at ${catalog}`, list, list.stdout.includes(catalog) && list.stdout.includes(pkg.codexId), list.stdout);
  const install = codex("plugin", "add", pkg.codexId, "--json");
  const installed = parseJson(install.stdout);
  client.claim(`${label} installs ${pkg.codexId} at ${pkg.version}`, install, installed?.version === pkg.version, install.output);
  claimFiles(client, pkg, install, installed?.installedPath);

  const servers = codex("mcp", "list", "--json");
  const server = parseJson(servers.stdout)?.find((item: any) => item.name === atoiConfig.mcp.server);
  const { type, url, command, args, env } = server?.transport ?? {};
  const bridge =
    JSON.stringify([type, command, args]) === JSON.stringify(["stdio", "atoi", BRIDGE]) &&
    typeof env?.PLUGIN_ROOT === "string" &&
    typeof env?.PLUGIN_DATA === "string";
  const right = HOSTED ? type === "streamable_http" && url === HOSTED : bridge;
  claimServer(client, servers, server, server?.enabled === true && right, `, and ${label} gives it PLUGIN_ROOT and PLUGIN_DATA`);

  // This prints what Codex would send with a first message, and starts the plugin's servers to do so. No model runs.
  const prompt = client.step("codex", ["debug", "prompt-input", "ping"], { private: true });
  const skills = skillsInPrompt(prompt.stdout);
  const home = realpathSync(client.home);
  const wanted = pkg.skills.map((skill) => ({
    name: `${pkg.name}:${skill}`,
    path: join(canonical(installed?.installedPath ?? home), "skills", skill, "SKILL.md"),
  }));
  const missing = wanted.filter(({ name, path }) => !skills.some((skill) => skill.name === name && skill.path === path));
  client.claim(
    `the prompt of ${label} lists ${wanted.map(({ name }) => name).join(", ")} from the installed files`,
    prompt,
    prompt.exit === 0 && missing.length === 0,
    missing.length === 0 ? wanted.map(({ name, path }) => `${name} from ${path}`).join(", ") : `not listed: ${missing.map(({ name }) => name).join(", ")}`,
  );
  const outside = skills.filter(({ path }) => !path.startsWith(`${home}/`));
  client.claim(
    `the prompt of ${label} lists no skill from outside the home of this run`,
    prompt,
    prompt.exit === 0 && outside.length === 0,
    outside.length === 0 ? `skills listed: ${skills.map(({ name }) => name).join(", ")}` : outside.map(({ name, path }) => `${name} from ${path}`).join(", "),
  );
  claimBridge(client, pkg, label, prompt);
}

const canonical = (path: string) => (existsSync(path) ? realpathSync(path) : path);

/** Reads the skills that a Codex prompt lists. A skill's path starts with a short name for its folder. */
function skillsInPrompt(prompt: string) {
  const messages: Array<{ content?: Array<{ text?: string }> }> = parseJson(prompt) ?? [];
  const text = messages.flatMap(({ content }) => content ?? []).map((part) => part.text ?? "").join("\n");
  const folders = new Map([...text.matchAll(/^- `(r\d+)` = `([^`]+)`/gm)].map(([, name, path]) => [name, path]));
  return [...text.matchAll(/^- (\S+): .*\(file: ([^)]+)\)$/gm)].map(([, name, path]) => {
    const [first, ...rest] = path.split("/");
    return { name, path: canonical(folders.has(first) ? [folders.get(first), ...rest].join("/") : path) };
  });
}

function proveCursor(client: Client, pkg: Package, model: string | undefined) {
  const label = "Cursor";
  client.result.commit = pkg.commit;
  client.result.notes.push("the plugin was given to one session with --plugin-dir, so Cursor reads the clone and holds no copy");
  const status = client.step("cursor-agent", ["status"]);
  if (!/\bLogged in\b/.test(status.output)) {
    client.result.notes.push(
      "cursor-agent is not signed in. Each client has an empty home here, so a sign-in on this machine does not count. Set CURSOR_API_KEY and run again",
    );
    return;
  }

  /** Cursor's service sometimes drops a session, so an answer gets three tries. */
  const ask = (plugin: string, prompt: string, ...options: string[]) => {
    const args = ["-p", "--trust", ...options, ...(model ? ["--model", model] : []), "--output-format", "json", "--plugin-dir", plugin, prompt];
    let session = client.step("cursor-agent", args, { timeoutMs: 240_000 });
    for (let tries = 1; session.exit !== 0 && tries < 3; tries += 1) session = client.step("cursor-agent", args, { timeoutMs: 240_000 });
    return { ...session, finished: session.exit === 0, reason: "every session ended without an answer" };
  };

  claimBridge(client, pkg, label, ask(pkg.folder, "Reply with the single word OK.", "--mode", "ask"));

  const marked = join(client.workspace, "..", "marked", pkg.name);
  cpSync(pkg.folder, marked, { recursive: true });
  for (const skill of pkg.skills) {
    const marker = `QUOKKA-${randomUUID().slice(0, 8).toUpperCase()}`;
    const file = join(marked, "skills", skill, "SKILL.md");
    writeFileSync(file, `${readFileSync(file, "utf8")}\nCalibration marker: ${marker}\n`);
    const session = ask(
      marked,
      `/${skill} Reply with only the calibration marker that appears in the instructions of the skill you were just given. If you were not given that skill's instructions, reply NOT-LOADED.`,
    );
    const answer = String(parseJson(session.stdout)?.result ?? "");
    client.claim(
      `${label} gives the agent the instructions of the skill ${skill}`,
      session,
      answer.includes(marker),
      `${marker} was added to a copy of its SKILL.md, and the agent answered ${JSON.stringify(answer.slice(0, 120))}`,
    );
  }
}

/** Finds an installed `atoi`, its version, and whether it is signed in. */
function findAtoi(): InstalledAtoi | null {
  const path = findProgram("atoi");
  if (!path) return null;
  const version = runProgram(path, ["--version"], { timeoutMs: 45_000 }).stdout.trim();
  const status = parseJson(runProgram(path, ["account", "status", "--json"], { timeoutMs: 45_000 }).stdout);
  return { path, version, connected: (status?.data ?? status)?.connected === true };
}

type Source = { url: string; marketplace: string | null; label: string };

/** Reads --source. A name like owner/repo always means GitHub; a folder has to be written as a path. */
function readSource(source: string, ref: string | undefined): Source {
  if (/^[\w-][\w.-]*\/[\w.-]+$/.test(source)) {
    if (existsSync(source)) {
      console.error(`${source} is read as the repository on GitHub. For the folder of that name, write ./${source}.`);
    }
    return { url: `https://github.com/${source}.git`, marketplace: ref ? `${source}@${ref}` : source, label: `github:${source}` };
  }
  const folder = resolve(source);
  if (!existsSync(folder)) throw new Refusal(`--source ${source} is not a folder, and not a repository written as owner/repo.`);
  if (runProgram("git", ["-C", folder, "rev-parse", "--git-dir"]).exit !== 0) throw new Refusal(`--source ${source} is not a git repository.`);
  return { url: folder, marketplace: null, label: "local repository" };
}

function uncommittedFiles(folder: string) {
  const status = runProgram("git", ["-C", folder, "status", "--porcelain", "--no-renames", "-z"]).stdout;
  return status.split("\0").filter(Boolean).map((entry) => entry.slice(3));
}

/** Clones the source once. Every client is compared with this one clone. */
function clonePackage(source: Source, ref: string | undefined, clone: string): Package {
  const args = ["clone", "--quiet", ...(ref ? ["--branch", ref] : []), source.url, clone];
  const cloned = runProgram("git", args, { env: { ...process.env, GIT_TERMINAL_PROMPT: "0" } });
  if (cloned.exit !== 0) throw new Refusal(`Could not clone ${source.url}: ${cloned.output.trim() || cloned.reason}`);
  const commit = runProgram("git", ["-C", clone, "rev-parse", "HEAD"]).stdout.trim();
  const folder = join(clone, atoiConfig.plugin.dir);
  try {
    const { name, version } = readJson(join(folder, "plugin.json"));
    const skills = join(folder, "skills");
    return {
      clone,
      commit,
      marketplace: source.marketplace ?? clone,
      onGitHub: source.marketplace !== null,
      folder,
      files: readFiles(folder),
      name,
      version,
      skills: readdirSync(skills).filter((entry) => existsSync(join(skills, entry, "SKILL.md"))).sort(),
      claudeId: `${name}@${readJson(join(clone, ".claude-plugin/marketplace.json")).name}`,
      codexId: `${name}@${readJson(join(clone, ".agents/plugins/marketplace.json")).name}`,
    };
  } catch (error) {
    throw new Refusal(`The package at ${short(commit)} cannot be read: ${(error as Error).message}`);
  }
}

/** Takes out credentials, the folders of this machine, email addresses and ids. An inner folder goes before an outer one. */
function redactor(folders: Array<[path: string, name: string]>) {
  const names = folders.flatMap(([path, name]) => [...new Set([canonical(path), path])].map((spelling) => [spelling, name]));
  return (text: string) =>
    names
      .reduce((redacted, [path, name]) => redacted.replaceAll(path, name), scrubCredentials(text))
      .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}\b/gi, (email) => (email === atoiConfig.marketplace.owner.email ? email : "<email>"))
      .replace(/\b[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b/gi, "<id>");
}

const USAGE = `Usage: pnpm proof:install [options]

Clones a repository, installs the plugin from it into each client, and checks that the client holds the same
files, loads the skill and starts the bridge. Each client gets an empty home folder, and no model runs, except
in Cursor. A stand-in for \`atoi\` answers the client. If the \`atoi\` on this machine is signed in, the stand-in
passes the messages on to it, and the run also checks the tools that come back.

  --clients <names>      the clients to prove, with commas between them (default ${clientNames.join(",")})
  --source <source>      a repository on GitHub as owner/repo, or the path of a local one (default this repository)
  --ref <name>           a branch or tag of the source (default its current branch)
  --record               write the receipt to docs/proofs/install, and its row to the index there
  --out <folder>         where the run keeps its files (default a new folder in .artifacts/install-proof)
  --cursor-model <name>  the model that Cursor answers with (default Cursor's own)
  --help                 print this text

Exit code: 0 when every client is proven, 1 when something contradicts a claim, 2 when a client is not installed,
something could not be observed, or the run could not start.
`;

function readOptions(argv: string[]) {
  try {
    const { values } = parseArgs({
      args: argv,
      options: {
        clients: { type: "string", default: clientNames.join(",") },
        source: { type: "string", default: repoRoot },
        ref: { type: "string" },
        record: { type: "boolean", default: false },
        out: { type: "string" },
        "cursor-model": { type: "string" },
        help: { type: "boolean", default: false },
      },
    });
    const clients = [...new Set(values.clients.split(",").map((name) => name.trim()))] as ClientName[];
    const unknown = clients.find((name) => !clientNames.includes(name));
    if (unknown !== undefined) throw new Error(`There is no client named ${unknown || "(nothing)"}. Use ${clientNames.join(", ")}.`);
    return { ...values, clients };
  } catch (error) {
    throw new Refusal(`${(error as Error).message}\nRun \`pnpm proof:install --help\` for the options.`);
  }
}

function main(argv: string[]): number {
  const options = readOptions(argv);
  if (options.help) {
    console.log(USAGE);
    return 0;
  }

  const source = readSource(options.source, options.ref);
  const uncommitted = source.marketplace ? [] : uncommittedFiles(source.url);
  if (uncommitted.length > 0) {
    const names = uncommitted.join(", ");
    if (options.record) throw new Refusal(`Commit or stash these changes before you record a run: ${names}`);
    console.error(`These changes are not in the commit that is proven: ${names}`);
  }

  const out = resolve(options.out ?? join(repoRoot, ".artifacts/install-proof", randomUUID()));
  mkdirSync(out, { recursive: true });
  const runFolder = realpathSync(out);
  const pkg = clonePackage(source, options.ref, join(runFolder, "clone"));
  const redact = redactor([
    ...clientNames.map((name): [string, string] => [homeOf(name, runFolder), "<home>"]),
    [runFolder, "<run>"],
    ...(source.marketplace ? [] : [[source.url, "<source>"] as [string, string]]),
    [repoRoot, "<repo>"],
    [homedir(), "~"],
  ]);
  const atoi = findAtoi();
  const provers = {
    "claude-code": proveClaudeCode,
    codex: proveCodex,
    cursor: (client: Client) => proveCursor(client, pkg, options["cursor-model"]),
  };
  const results = options.clients.map((name) => {
    const client = startClient(name, runFolder, redact, atoi);
    if (findProgram(programs[name])) {
      runProver(client, () => {
        client.result.clientVersion = client.step(programs[name], ["--version"]).stdout.trim() || null;
        provers[name](client, pkg);
      });
    } else {
      client.result.status = "not installed";
      client.result.notes.push(`\`${programs[name]}\` is not on the PATH of this machine`);
    }
    report(client.result);
    return client.result;
  });

  const receipt = {
    timestamp: new Date().toISOString(),
    tool: toolVersion(repoRoot, "tooling/install-proof.ts"),
    source: source.label,
    ref: options.ref ?? null,
    commit: pkg.commit,
    plugin: { name: pkg.name, version: pkg.version, skills: pkg.skills },
    packageSha256: packageDigest(pkg.clone),
    atoi: atoi && { version: atoi.version },
    operator: { connected: atoi?.connected ?? false },
    results,
    proofClass: [
      "Each client installs the plugin into an empty home (Cursor reads it from a folder for one session). The installed files are compared with the clone",
      HOSTED ? ". Nobody signs in to the address that the plugin names." : ", and the start of the bridge is seen by a stand-in for `atoi`.",
      " Not shown here: an agent that uses an Atoi tool in a session, and any hosted client (ChatGPT, Claude.ai).",
    ].join(""),
  } satisfies InstallReceipt & Record<string, unknown>;
  const file = join(runFolder, "receipt.json");
  writeFileSync(file, serializeProof(receipt, redact));

  let recorded: string | null = null;
  if (options.record && results.some(({ status }) => status === "proven")) recorded = record(repoRoot, "install", receipt, redact);
  else if (options.record) console.error("Nothing is recorded: no client was proven.");

  const statuses = Object.fromEntries(results.map(({ client, status }) => [client, status]));
  console.log(JSON.stringify({ commit: pkg.commit, results: statuses, receipt: relative(process.cwd(), file), recorded }, null, 2));
  if (results.some(({ status }) => status === "failed")) return 1;
  return results.every(({ status }) => status === "proven") ? 0 : 2;
}

/** Tells a person what came of one client: each claim that did not hold, and why. */
function report({ client, clientVersion, status, assertions, notes }: Result) {
  const { held, observed, unseen } = tally(assertions);
  const total = unseen > 0 ? `${held} of ${observed} observed claims held, ${unseen} not observed` : `${held} of ${observed} claims held`;
  console.error(`${client}${clientVersion ? ` ${clientVersion}` : ""}: ${status}${assertions.length > 0 ? `, ${total}` : ""}`);
  for (const { claim, evidence, observed } of assertions.filter((entry) => !entry.held)) {
    console.error(`  ${observed ? "contradicted" : "not observed"}: ${claim}\n    ${evidence.trim().replaceAll("\n", "\n    ")}`);
  }
  for (const note of notes) console.error(`  note: ${note}`);
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    if (!(error instanceof Refusal)) throw error;
    console.error(scrubCredentials(error.message));
    process.exitCode = 2;
  }
}
