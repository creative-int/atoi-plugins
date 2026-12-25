import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { atoiConfig } from "../atoi.config.ts";
import {
  AGENT_PLUGINS_MCP_SCHEMA,
  AGENT_PLUGINS_PLUGIN_SCHEMA,
} from "./agent-plugins.ts";
import { actionsOf, readNotes, readReference, type ReferenceArgument } from "./reference.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { reference, source: referenceSource } = readReference(root);
const notes = readNotes(root, reference);
const skillDir = `${atoiConfig.plugin.dir}/skills/atoi`;
const check = process.argv.includes("--check");
const { marketplace, plugin, claudeCode, codex, mcp, cli, registry, door } = atoiConfig;
const source = `./${plugin.dir}`;
const repositorySlug = plugin.repository.replace("https://github.com/", "");
const repositoryName = repositorySlug.split("/")[1];
const json = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

const author = {
  name: marketplace.owner.name,
  email: marketplace.owner.email,
  url: marketplace.owner.url,
};

const portableManifest = {
  $schema: AGENT_PLUGINS_PLUGIN_SCHEMA,
  name: plugin.name,
  version: plugin.version,
  description: plugin.description,
  author,
  homepage: plugin.homepage,
  repository: plugin.repository,
  license: plugin.license,
  keywords: plugin.keywords,
  extensions: {
    "com.openai": {
      interface: {
        displayName: plugin.displayName,
        shortDescription: codex.shortDescription,
        longDescription: codex.longDescription,
        developerName: marketplace.owner.name,
        category: codex.category,
        capabilities: codex.capabilities,
        websiteURL: plugin.homepage,
        defaultPrompt: codex.defaultPrompt,
        composerIcon: plugin.logo,
        logo: plugin.logo,
      },
    },
  },
};

const portableMcp = {
  $schema: AGENT_PLUGINS_MCP_SCHEMA,
  mcpServers: {
    [mcp.server]:
      mcp.transport === "local"
        ? { type: "stdio", command: mcp.command, args: mcp.args }
        : { type: "streamable-http", url: door.resource },
  },
};

const claudeMarketplace = {
  name: marketplace.name,
  owner: marketplace.owner,
  description: marketplace.description,
  plugins: [
    {
      name: plugin.name,
      displayName: plugin.displayName,
      source,
      description: plugin.description,
      version: plugin.version,
      author,
      homepage: plugin.homepage,
      repository: plugin.repository,
      license: plugin.license,
      keywords: plugin.keywords,
      category: claudeCode.category,
      mcpServers: "./mcp.json",
    },
  ],
};

const codexMarketplace = {
  name: marketplace.name,
  interface: { displayName: marketplace.displayName },
  plugins: [
    {
      name: plugin.name,
      source: { source: "local", path: source },
      policy: {
        installation: codex.installation,
        authentication: codex.authentication,
      },
      category: codex.category,
    },
  ],
};

const cursorMarketplace = {
  name: marketplace.name,
  owner: { name: marketplace.owner.name, email: marketplace.owner.email },
  metadata: { description: marketplace.description },
  plugins: [
    {
      name: plugin.name,
      source,
      description: plugin.description,
      version: plugin.version,
      author: { name: marketplace.owner.name, email: marketplace.owner.email },
      homepage: plugin.homepage,
      repository: plugin.repository,
      license: plugin.license,
      keywords: plugin.keywords,
      logo: `${plugin.dir}/${plugin.logo.replace("./", "")}`,
    },
  ],
};

const serverManifest = {
  $schema:
    "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
  name: `io.github.creative-int/${plugin.name}`,
  description: registry.description,
  version: plugin.version,
  websiteUrl: plugin.homepage,
  repository: { url: plugin.repository, source: "github" },
};

const cell = (text: string) => text.replaceAll("|", "\\|").replaceAll("\n", " ");
const typeOf = (argument: ReferenceArgument) => argument.enum?.join(", ") ?? argument.type;
/** The type column lists the allowed values, so the description need not repeat them. */
const describe = (argument: ReferenceArgument) =>
  argument.description.replace(` Allowed values: ${argument.enum?.join(", ")}.`, "");

/** One row for each argument, with the fields of an object or of a list's items named after it. */
function argumentRows(argument: ReferenceArgument, prefix = ""): string[] {
  const name = `${prefix}${argument.name}`;
  const inner = argument.items ? { fields: argument.items.fields, prefix: `${name}[].` } : { fields: argument.fields, prefix: `${name}.` };
  return [
    `| \`${name}\`${argument.required ? " (required)" : ""} | ${cell(typeOf(argument))} | ${cell(describe(argument))} |`,
    ...(inner.fields ?? []).flatMap((field) => argumentRows(field, inner.prefix)),
  ];
}

function toolsReference() {
  const lines = [
    "# Atoi MCP tools",
    "",
    `Generated from the tool reference Atoi ships, read on ${referenceSource.readAt}. If your client shows a tool differently, trust your client: it asked Atoi just now.`,
    "",
    "Every tool takes JSON arguments and returns JSON as text. A tool with an `action` argument runs one operation per call. Each entry ends with the rules that the arguments alone do not show.",
    "",
    ...reference.tools.map((tool) => `- [\`${tool.name}\`](#${tool.name}): ${notes[tool.name].plain}.`),
  ];
  for (const tool of reference.tools) {
    const actions = actionsOf(tool);
    lines.push("", `## \`${tool.name}\``, "", tool.summary);
    if (actions.length > 0) {
      lines.push("", `**Actions:** ${actions.map((action) => `\`${action}\``).join(", ")}`);
    }
    const rows = tool.arguments.filter((argument) => argument.name !== "action").flatMap((argument) => argumentRows(argument));
    if (rows.length > 0) {
      lines.push("", "| Argument | Type | Description |", "| --- | --- | --- |", ...rows);
    }
    const rules = [...(tool.notes ?? []), ...notes[tool.name].rules];
    if (rules.length > 0) {
      lines.push("", "**Rules**", "", ...rules.map((rule) => `- ${rule}`));
    }
    if (tool.example?.call?.arguments) {
      lines.push("", "Example:", "", "```json", JSON.stringify(tool.example.call.arguments), "```");
    }
    if (tool.result) lines.push("", /^Returns\b/.test(tool.result) ? tool.result : `Returns: ${tool.result}`);
  }
  return `${lines.join("\n")}\n`;
}

function toolsTable() {
  return [
    "| Tool | Actions |",
    "| --- | --- |",
    ...reference.tools.map((tool) => {
      const actions = actionsOf(tool);
      return `| \`${tool.name}\` | ${actions.length > 0 ? actions.map((action) => `\`${action}\``).join(" ") : "search by `query`"} |`;
    }),
  ].join("\n");
}

function readmeTools() {
  return [
    "| Tool | What it does |",
    "| --- | --- |",
    ...reference.tools.map((tool) => `| \`${tool.name}\` | ${notes[tool.name].plain} |`),
  ].join("\n");
}

/** Rules that let an agent read in Atoi without asking and make it ask for the rest. */
function permissionsPage() {
  const tool = (name: string) => `mcp__plugin_${plugin.name}_${mcp.server}__${name}`;
  const ask = reference.tools.flatMap(({ name }) => [...notes[name].writes, ...(notes[name].keptFromEarlierVersion ?? [])].map((action) => `${tool(name)}(action:${action})`));
  const readOnly = reference.tools.filter(({ name }) => notes[name].writes.length === 0).map(({ name }) => name);
  return `${[
    "# Let your agent read without asking",
    "",
    "Most Atoi tools do several things behind one name. `atoi_tasks` follows a Task, and it also applies its changes. If you tell your client to always allow a tool, you allow everything it does. These rules let your agent read in Atoi freely and still ask you before it sends, spends or changes something.",
    "",
    "They cover the tools of the Atoi plugin only. An agent that may run shell commands can also use the `atoi` command, which these rules do not see.",
    "",
    "## Claude Code",
    "",
    "Check `claude --version` first: these rules need 2.1.352 or newer. An older version may not understand the `ask` rules, and then it would allow everything. Add this to `~/.claude/settings.json`, or to `.claude/settings.json` in one project. An `ask` rule wins over an `allow` rule.",
    "",
    fence("json", JSON.stringify({ permissions: { allow: [tool("*")], ask } }, null, 2).split("\n")),
    "",
    "Atoi can add an action at any time, without an update of the plugin. It is allowed until it has its rule, so read this page again now and then.",
    "",
    "## Codex",
    "",
    "Codex cannot tell the actions of a tool apart, so allow only the tools that never change anything. Add this to `~/.codex/config.toml`:",
    "",
    fence("toml", readOnly.flatMap((name, index) => [
      ...(index > 0 ? [""] : []),
      `[plugins."${plugin.name}@${marketplace.name}".mcp_servers.${mcp.server}.tools.${name}]`,
      'approval_mode = "approve"',
    ])),
    "",
    "`codex exec` runs with nobody there to answer, so it cancels every Atoi tool that is not allowed this way. Setting `default_tools_approval_mode` for the whole server would also allow everything that changes your account.",
  ].join("\n")}\n`;
}

/** What somebody finds who opens the installed folder. It has no links into the repository, which is not there. */
function pluginReadme() {
  return [
    `# ${plugin.displayName}`,
    "",
    plugin.description,
    "",
    "This folder is the plugin as your client installed it, in the Agent Plugins 1.0.0 format:",
    "",
    "- `plugin.json` describes the plugin.",
    `- \`mcp.json\` tells your client how to reach Atoi's tools. It holds no credential.`,
    "- `skills/atoi/` teaches your agent how to use them.",
    "- `assets/` holds the logo.",
    "",
    `How to install, update and remove it, and what your agent can do in your name, is in the [README of the repository](${plugin.repository}#readme).`,
    "",
  ].join("\n");
}

const generatedFiles: Record<string, string> = {
  [`${plugin.dir}/plugin.json`]: json(portableManifest),
  [`${plugin.dir}/mcp.json`]: json(portableMcp),
  ".claude-plugin/marketplace.json": json(claudeMarketplace),
  ".agents/plugins/marketplace.json": json(codexMarketplace),
  ".cursor-plugin/marketplace.json": json(cursorMarketplace),
  "server.json": json(serverManifest),
  [`${skillDir}/references/tools.md`]: toolsReference(),
  "docs/permissions.md": permissionsPage(),
  [`${plugin.dir}/README.md`]: pluginReadme(),
  [`${plugin.dir}/LICENSE`]: readFileSync(join(root, "LICENSE"), "utf8"),
};

function fence(language: string, lines: string[]) {
  return ["```" + language, ...lines, "```"].join("\n");
}

const addAndInstall = {
  claude: [`plugin marketplace add ${repositorySlug}`, `plugin install ${plugin.name}@${marketplace.name}`],
  codex: [`plugin marketplace add ${repositorySlug}`, `plugin add ${plugin.name}@${marketplace.name}`],
};

function installBlock() {
  return [
    "### 1. Install the Atoi CLI and sign in",
    "",
    mcp.transport === "local"
      ? "The plugin reaches Atoi through the Atoi CLI on your computer."
      : `The plugin connects your client to \`${door.resource}\`, and your client signs you in. The skill also uses the Atoi CLI on your computer.`,
    "",
    "The CLI needs macOS or Linux, Node 22 or newer, and npm, pnpm or bun.",
    "",
    fence("sh", [cli.install, "atoi account login", "atoi mcp status --probe"]),
    "",
    "- If the installer says that a folder is not on your PATH, add that folder, open a new terminal and carry on with the next line.",
    "- `atoi account login` opens your browser to sign you in. It is not `atoi login`, which pairs a computer.",
    "- `atoi mcp status --probe` checks your login, the connection and the tools Atoi returns.",
    "",
    "On macOS the CLI keeps your token in the Keychain. On Linux it keeps it in `~/.atoi/secrets.json`, a file only your account can read. Nothing in this repository holds a credential.",
    "",
    "### 2. Install the plugin in your client",
    "",
    "#### Claude Code",
    "",
    fence("text", addAndInstall.claude.map((command) => `/${command}`)),
    "",
    `Then run \`/reload-plugins\` or start a new session. From a shell, the same two steps are \`claude ${addAndInstall.claude[0]}\` and \`claude ${addAndInstall.claude[1]}\`.`,
    "",
    "#### Codex",
    "",
    fence("sh", addAndInstall.codex.map((command) => `codex ${command}`)),
    "",
    "Then start a new Codex session. `codex mcp list` shows the `atoi` server.",
    "",
    "#### Cursor",
    "",
    fence("sh", [`git clone ${plugin.repository}.git`, `cursor-agent --plugin-dir ./${repositoryName}/${plugin.dir}`]),
    "",
    "This loads the plugin in Cursor's terminal agent for one session. It was last proven with version 2026.09.15. The Cursor app and Cursor's own marketplace command have not been tried yet.",
    "",
    "#### Any other agent",
    "",
    "Give the agent this MCP server. Most clients read it from a JSON file in this form:",
    "",
    fence("json", [
      "{",
      '  "mcpServers": {',
      mcp.transport === "local"
        ? `    "${mcp.server}": { "command": "${mcp.command}", "args": [${mcp.args.map((arg) => JSON.stringify(arg)).join(", ")}] }`
        : `    "${mcp.server}": { "type": "http", "url": "${door.resource}" }`,
      "  }",
      "}",
    ]),
    "",
    `Then add the skill. \`npx skills add ${repositorySlug}\` copies it for the agents it finds, or you can point your agent at [\`${plugin.dir}/skills/atoi/SKILL.md\`](${plugin.dir}/skills/atoi/SKILL.md).`,
  ].join("\n");
}

function manageBlock() {
  const id = `${plugin.name}@${marketplace.name}`;
  return [
    "Claude Code and Cursor keep the version you have until you update it. Codex can fetch a newer one by itself when it starts. Update now and then, and when something in Atoi has changed.",
    "",
    "| | Claude Code | Codex |",
    "| --- | --- | --- |",
    `| Check | \`claude plugin list\` | \`codex plugin list\` |`,
    `| Update | \`claude plugin marketplace update ${marketplace.name}\`, then \`claude plugin update ${id}\` | \`codex plugin marketplace upgrade ${marketplace.name}\` |`,
    `| Remove | \`claude plugin uninstall ${id}\` | \`codex plugin remove ${id}\` |`,
    "",
    "Start a new session after each of these. In Cursor, run `git pull` in the clone to update. To update the CLI, run its installer again.",
    "",
    "To take away an agent's access to Atoi, run `atoi account logout`. It signs this computer's CLI out, and every client that uses the plugin loses access. If it reports an error, for example because Atoi cannot be reached, you are still signed in: run it again.",
    "",
    "### If something does not work",
    "",
    "| What you see | What to do |",
    "| --- | --- |",
    "| `Executable not found in $PATH`, or `atoi: command not found` | The Atoi CLI is not installed, or its folder is not on the PATH of the program that starts your agent. Do step 1, then restart the client |",
    "| The `atoi` server fails or closes its connection | You are probably signed out. Run `atoi account login`, then restart the client |",
    "| `Atoi operator login required` | Run `atoi account login`, then restart the client |",
    "| The tools are there but every call fails | Run `atoi mcp status --probe`. It names the part that fails, or says `fetch failed` when it cannot reach Atoi |",
    "| `MCP tool call cancelled: interactive approval is unavailable` in `codex exec` | Codex asks before each Atoi tool, and nobody is there to answer. [Allow the tools it needs](docs/permissions.md#codex) |",
    "| The plugin or marketplace is called `abbie` | That is this plugin's old name. Run `claude plugin marketplace remove abbie`, then do step 2 |",
    "| The agent cannot approve something in Atoi | Some approvals can only be given in Atoi. Open Atoi and approve it there |",
    `| An update says you are current, but the version is old | Run \`claude plugin marketplace update ${marketplace.name}\` first. Claude Code does not look again within 30 seconds |`,
    "",
    `Still stuck? [Open an issue](${plugin.repository}/issues) with your client's version, the output of \`atoi --version\` and the message you see. Leave out ids and tokens. For a security problem, read [SECURITY.md](SECURITY.md).`,
  ].join("\n");
}

function read(path: string) {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
}

function write(relativePath: string, content: string) {
  const path = join(root, relativePath);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

function fill(current: string, marker: string, body: string, file: string) {
  const start = `<!-- AUTO-GENERATED:${marker} START -->`;
  const end = `<!-- AUTO-GENERATED:${marker} END -->`;
  const markers = new RegExp(`${start}[\\s\\S]*?${end}`);
  if (!markers.test(current)) {
    throw new Error(`${file} is missing the ${marker} markers.`);
  }
  return current.replace(markers, () => `${start}\n\n${body}\n\n${end}`);
}

const markedFiles: Record<string, Array<[string, string]>> = {
  "README.md": [
    ["INSTALL", installBlock()],
    ["MANAGE", manageBlock()],
    ["TOOLS", readmeTools()],
  ],
  [`${skillDir}/SKILL.md`]: [["TOOLS", toolsTable()]],
};

// package.json is written by hand except for its version, which must be the plugin's.
const packageJson = readFileSync(join(root, "package.json"), "utf8");
generatedFiles["package.json"] = packageJson.replace(
  /^  "version": "[^"]*"/m,
  () => `  "version": ${JSON.stringify(plugin.version)}`,
);

let stale = 0;
for (const [relativePath, content] of Object.entries(generatedFiles)) {
  if (read(join(root, relativePath)) === content) continue;
  stale += 1;
  console.log(`${check ? "stale" : "wrote"}: ${relativePath}`);
  if (!check) write(relativePath, content);
}

for (const [relativePath, blocks] of Object.entries(markedFiles)) {
  const current = read(join(root, relativePath));
  if (current === null) throw new Error(`${relativePath} is missing.`);
  const next = blocks.reduce(
    (text, [marker, body]) => fill(text, marker, body, relativePath),
    current,
  );
  if (next === current) continue;
  stale += 1;
  console.log(`${check ? "stale" : "wrote"}: ${relativePath} (generated blocks)`);
  if (!check) write(relativePath, next);
}

if (check && stale > 0) {
  console.error(
    `${stale} generated file(s) are stale. Run \`pnpm generate\` and commit them.`,
  );
  process.exit(1);
}

console.log(check ? "generated files are current." : "generated all files.");
