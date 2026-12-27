import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * Plays `claude`, `codex` or `cursor-agent` for the tests of the install proof. It knows the commands the proof uses
 * and answers them the way Claude Code 2.1.358 and Codex 0.180.0 did on 2026-12-24.
 *
 * node fake-client.ts <settings file> <client> <arguments of the client>
 */
export type FakeSettings = {
  /** Every call is added here, with its environment. */
  calls: string;
  /** The repository that `owner/name` leads to. */
  remote?: string;
  fault?:
    | "changes a file"
    | "adds a file"
    | "drops a file"
    | "says another version"
    | "keeps no history"
    | "loses the skill"
    | "hides the plugin folder"
    | "does not start the bridge"
    | "does not ask for the tools"
    | "leaves during the handshake"
    | "leaves before the bridge is up"
    | "is not signed in"
    | "leaks";
  /** What `leaks` prints. */
  secret?: string;
};
export type FakeCall = { client: string; args: string[]; env: Record<string, string> };

const [settingsFile, client, ...args] = process.argv.slice(2);
const settings: FakeSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
const home = process.env.HOME!;
const readJson = (path: string) => JSON.parse(readFileSync(path, "utf8"));
const print = (value: unknown) => console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
const called = (...words: string[]) => words.every((word, index) => args[index] === word);

appendFileSync(settings.calls, `${JSON.stringify({ client, args, env: process.env })}\n`);
if (settings.fault === "leaks") print(`${settings.secret} someone@private.example 0c04d9e9-8953-4741-9a62-eb166e3be81a`);

/** Keeps the marketplace folder between two calls, as a real client does in its home. */
const stateFile = join(home, "marketplace");
const marketplace = () => readFileSync(stateFile, "utf8");
const pluginIn = (root: string) => join(root, "plugins/atoi");
const installed = join(home, client === "claude" ? ".claude" : ".codex", "plugins/cache/atoi/atoi");
const versionOf = (root: string): string => readJson(join(pluginIn(root), "plugin.json")).version;
const saidVersion = () => (settings.fault === "says another version" ? "0.0.1" : versionOf(marketplace()));

function addMarketplace(source: string) {
  let root = source;
  if (!source.startsWith("/")) {
    const [, ref] = source.split("@");
    root = join(home, "marketplaces/atoi");
    execFileSync("git", ["clone", "--quiet", ...(ref ? ["--branch", ref] : []), settings.remote!, root]);
    if (settings.fault === "keeps no history") rmSync(join(root, ".git"), { recursive: true });
  }
  writeFileSync(stateFile, root);
  return root;
}

function install() {
  const folder = join(installed, versionOf(marketplace()));
  cpSync(pluginIn(marketplace()), folder, { recursive: true });
  if (settings.fault === "changes a file") appendFileSync(join(folder, "skills/atoi/SKILL.md"), "one more line\n");
  if (settings.fault === "adds a file") {
    mkdirSync(join(folder, "hooks"));
    writeFileSync(join(folder, "hooks/hooks.json"), "{}");
  }
  if (settings.fault === "drops a file") rmSync(join(folder, "assets/logo.png"));
  return folder;
}

/** Each client has its own name for the type of a server with a web address. */
function servers(folder: string): Record<string, { type: string; url?: string; command?: string; args?: string[] }> {
  try {
    const declared: ReturnType<typeof servers> = readJson(join(folder, "mcp.json")).mcpServers;
    const remote = client === "claude" ? "http" : "streamable_http";
    return Object.fromEntries(Object.entries(declared).map(([name, server]) => [name, server.url ? { ...server, type: remote } : server]));
  } catch {
    return {};
  }
}

/** Codex 0.180.0 goes on without a server that is not up after about a second, unless its config.toml says otherwise. */
function patient() {
  const config = join(home, ".codex/config.toml");
  if (client !== "codex") return true;
  const [, wait] = (existsSync(config) ? readFileSync(config, "utf8") : "").match(/^mcp_optional_startup_grace_ms = (\d+)$/m) ?? [];
  return Number(wait ?? 1000) >= 30_000;
}

/** Starts the plugin's server and talks to it as far as the list of its tools. */
function startBridge(folder: string): "connected" | "disconnected" | "absent" {
  const [server] = Object.values(servers(folder));
  if (!server?.command) return "absent";
  if (settings.fault === "does not start the bridge") return "disconnected";
  const all = [
    { id: 0, method: "server/discover", params: {} },
    { id: 1, method: "initialize", params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: client, version: "1" } } },
    { method: "notifications/initialized" },
    ...(settings.fault === "does not ask for the tools" ? [] : [{ id: 2, method: "tools/list" }]),
  ];
  const messages = settings.fault === "leaves during the handshake" || !patient() ? all.slice(0, 1) : all;
  const input = messages.map((message) => `${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`).join("");
  // An option that Node does not know ends the stand-in before its first line, as a client does that is gone by then.
  const env = settings.fault === "leaves before the bridge is up" ? { ...process.env, NODE_OPTIONS: "--no-such-option" } : process.env;
  const answer = spawnSync(server.command, server.args ?? [], { input, encoding: "utf8", env });
  const answers = (answer.stdout ?? "").split("\n").filter(Boolean).map((line) => JSON.parse(line));
  return answers.some(({ id, result }) => id === 2 && result?.tools) ? "connected" : "disconnected";
}

const skillsIn = (folder: string) => (existsSync(folder) ? readdirSync(folder) : []);
const pluginSkills = (folder: string) => (settings.fault === "loses the skill" ? [] : skillsIn(join(folder, "skills")));

/** Codex reads the skills of the repository it works in. */
function repositoryRoot(folder: string): string {
  return existsSync(join(folder, ".git")) || folder === dirname(folder) ? folder : repositoryRoot(dirname(folder));
}

if (client === "claude") {
  const folder = () => join(installed, versionOf(marketplace()));
  if (called("--version")) print("2.1.358 (Claude Code)");
  else if (called("plugin", "validate", "--strict")) print(`✔ Validation passed: ${readJson(join(args[3], ".claude-plugin/marketplace.json")).name}`);
  else if (called("plugin", "marketplace", "add")) print(`✔ Successfully added marketplace: ${addMarketplace(args[3]) && "atoi"}`);
  else if (called("plugin", "marketplace", "list", "--json")) print([{ name: "atoi", installLocation: marketplace() }]);
  else if (called("plugin", "install", "atoi@atoi")) print(`✔ Successfully installed plugin: atoi@atoi ${install() && "(scope: user)"}`);
  else if (called("plugin", "list", "--json")) {
    print([{ id: "atoi@atoi", version: saidVersion(), installPath: folder(), mcpServers: servers(folder()) }]);
  } else if (called("plugin", "details", "atoi@atoi")) {
    const skills = pluginSkills(folder());
    print(`Component inventory\n  Skills (${skills.length})  ${skills.join(", ")}\n  Agents (0)`);
  } else if (called("mcp", "list")) {
    const configFile = join(home, ".claude.json");
    const trusted = existsSync(configFile) && readJson(configFile).projects?.[process.cwd()]?.hasTrustDialogAccepted === true;
    const said = { connected: "✔ Connected", disconnected: "✘ disconnected" };
    const state = trusted ? startBridge(folder()) : "untrusted";
    if (state !== "absent") {
      print(`plugin:atoi:atoi: atoi mcp serve - ${state === "untrusted" ? "- Not checked (folder not trusted; run `claude` here)" : said[state]}`);
    }
  } else throw new Error(`the fake claude does not know: ${args.join(" ")}`);
}

if (client === "codex") {
  const folder = () => join(installed, versionOf(marketplace()));
  if (called("--version")) print("codex-cli 0.180.0");
  else if (called("plugin", "marketplace", "add")) print({ marketplaceName: "atoi", installedRoot: addMarketplace(args[3]) });
  else if (called("plugin", "add", "atoi@atoi", "--json")) print({ pluginId: "atoi@atoi", version: saidVersion(), installedPath: install() });
  else if (called("plugin", "list")) print(`Marketplace \`atoi\`\n${marketplace()}/.agents/plugins/marketplace.json\n\natoi@atoi  installed, enabled`);
  else if (called("mcp", "list", "--json")) {
    const env = settings.fault === "hides the plugin folder" ? {} : { PLUGIN_ROOT: folder(), PLUGIN_DATA: join(home, "data") };
    print(
      Object.entries(servers(folder())).map(([name, server]) => ({
        name,
        enabled: true,
        transport: server.url ? { ...server, http_headers: null } : { ...server, env },
      })),
    );
  } else if (called("debug", "prompt-input")) {
    startBridge(folder());
    const own = [join(home, ".agents/skills"), join(repositoryRoot(process.cwd()), ".agents/skills")];
    const skills = [
      ...own.flatMap((folder) => skillsIn(folder).map((name) => ({ name, folder }))),
      ...pluginSkills(folder()).map((name) => ({ name: `atoi:${name}`, folder: join(folder(), "skills") })),
    ];
    const lines = [
      "the instructions of the client, which are not ours to publish",
      ...skills.map((skill, index) => `- \`r${index}\` = \`${skill.folder}\``),
      ...skills.map(({ name }, index) => `- ${name}: words (file: r${index}/${name.replace("atoi:", "")}/SKILL.md)`),
    ];
    print([{ role: "developer", content: [{ type: "input_text", text: lines.join("\n") }] }]);
  } else throw new Error(`the fake codex does not know: ${args.join(" ")}`);
}

if (client === "cursor-agent") {
  if (called("--version")) print("2026.09.15-d2fe57e");
  else if (called("status")) print(settings.fault === "is not signed in" ? "Not logged in" : "✓ Logged in as someone@private.example");
  else if (called("-p")) {
    const folder = args[args.indexOf("--plugin-dir") + 1];
    const state = startBridge(folder);
    mkdirSync(join(home, "cursor-agent-logs-1"), { recursive: true });
    appendFileSync(join(home, "cursor-agent-logs-1/session-1.log"), `plugin-atoi-atoi ${state}\n`);
    const [, skill] = args.at(-1)!.match(/^\/(\S+) /) ?? [];
    const marker = skill && readFileSync(join(folder, "skills", skill, "SKILL.md"), "utf8").match(/Calibration marker: (\S+)/)?.[1];
    const answer = settings.fault === "loses the skill" ? "NOT-LOADED" : (marker ?? "OK");
    print({ type: "result", result: answer, session_id: "7d24eb54-a58b-42ec-83b0-d78a8fc8e555" });
  } else throw new Error(`the fake cursor-agent does not know: ${args.join(" ")}`);
}
