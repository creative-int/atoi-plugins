<p align="center">
  <img src="plugins/atoi/assets/logo.png" alt="Atoi" width="88" height="88" />
</p>

<h1 align="center">Atoi plugins</h1>

<p align="center"><strong>Work in Atoi from the agent you are already in.</strong></p>

<p align="center">
  <a href="https://atoi.app">Atoi</a> ·
  <a href="https://docs.atoi.app">Documentation</a>
</p>

---

The Atoi plugin lets the agent in Claude Code, Codex or Cursor work in your Atoi
account. It adds fifteen Atoi tools, for your Workspaces and Projects, the Thread
each Workspace has with Atoi's agent, Tasks and the changes they make, search,
your Inbox and more. It also adds a skill that teaches your agent how to use them.

## What your agent can do in your name

- **It works with your login.** It can read what you can read, and it sends, starts
  and changes things as you. In a shared Workspace, everyone sees its messages
  under your name.
- **Your client's tool approval is your lock.** The skill tells the agent to ask
  before it sends, spends or changes something, but nothing outside your client
  makes it ask. Most `atoi_*` tools both read and change things, and allowing a tool
  allows all it can do. [Let your agent read without asking](docs/permissions.md)
  shows how to keep the two apart.
- **Some approvals stay with you.** When Atoi's own agent asks to spend, send,
  delete, publish, force push or merge, only you can approve it, in Atoi.
- **It can cost money.** Every reply in a Thread, every Task and every automation
  runs on the model accounts you connected to Atoi. A Task in Atoi's cloud also uses
  your Atoi credit. Ask your agent for `atoi_usage` to see what your turns cost.
- **You can end it.** `atoi account logout` takes the access away. It needs a
  connection to Atoi, so check that it reports success.

## Install

<!-- AUTO-GENERATED:INSTALL START -->

### 1. Install the Atoi CLI and sign in

The plugin reaches Atoi through the Atoi CLI on your computer.

The CLI needs macOS or Linux, Node 22 or newer, and npm, pnpm or bun.

```sh
curl -fsSL https://atoi.app/install.sh | bash
atoi account login
atoi mcp status --probe
```

- If the installer says that a folder is not on your PATH, add that folder, open a new terminal and carry on with the next line.
- `atoi account login` opens your browser to sign you in. It is not `atoi login`, which pairs a computer.
- `atoi mcp status --probe` checks your login, the connection and the tools Atoi returns.

On macOS the CLI keeps your token in the Keychain. On Linux it keeps it in `~/.atoi/secrets.json`, a file only your account can read. Nothing in this repository holds a credential.

### 2. Install the plugin in your client

#### Claude Code

```text
/plugin marketplace add creative-int/atoi-plugins
/plugin install atoi@atoi
```

Then run `/reload-plugins` or start a new session. From a shell, the same two steps are `claude plugin marketplace add creative-int/atoi-plugins` and `claude plugin install atoi@atoi`.

#### Codex

```sh
codex plugin marketplace add creative-int/atoi-plugins
codex plugin add atoi@atoi
```

Then start a new Codex session. `codex mcp list` shows the `atoi` server.

#### Cursor

```sh
git clone https://github.com/creative-int/atoi-plugins.git
cursor-agent --plugin-dir ./atoi-plugins/plugins/atoi
```

This loads the plugin in Cursor's terminal agent for one session. It was last proven with version 2026.09.15. The Cursor app and Cursor's own marketplace command have not been tried yet.

#### Any other agent

Give the agent this MCP server. Most clients read it from a JSON file in this form:

```json
{
  "mcpServers": {
    "atoi": { "command": "atoi", "args": ["mcp", "serve"] }
  }
}
```

Then add the skill. `npx skills add creative-int/atoi-plugins` copies it for the agents it finds, or you can point your agent at [`plugins/atoi/skills/atoi/SKILL.md`](plugins/atoi/skills/atoi/SKILL.md).

<!-- AUTO-GENERATED:INSTALL END -->

## Check, update, remove

<!-- AUTO-GENERATED:MANAGE START -->

Claude Code and Cursor keep the version you have until you update it. Codex can fetch a newer one by itself when it starts. Update now and then, and when something in Atoi has changed.

| | Claude Code | Codex |
| --- | --- | --- |
| Check | `claude plugin list` | `codex plugin list` |
| Update | `claude plugin marketplace update atoi`, then `claude plugin update atoi@atoi` | `codex plugin marketplace upgrade atoi` |
| Remove | `claude plugin uninstall atoi@atoi` | `codex plugin remove atoi@atoi` |

Start a new session after each of these. In Cursor, run `git pull` in the clone to update. To update the CLI, run its installer again.

To take away an agent's access to Atoi, run `atoi account logout`. It signs this computer's CLI out, and every client that uses the plugin loses access. If it reports an error, for example because Atoi cannot be reached, you are still signed in: run it again.

### If something does not work

| What you see | What to do |
| --- | --- |
| `Executable not found in $PATH`, or `atoi: command not found` | The Atoi CLI is not installed, or its folder is not on the PATH of the program that starts your agent. Do step 1, then restart the client |
| The `atoi` server fails or closes its connection | You are probably signed out. Run `atoi account login`, then restart the client |
| `Atoi operator login required` | Run `atoi account login`, then restart the client |
| The tools are there but every call fails | Run `atoi mcp status --probe`. It names the part that fails, or says `fetch failed` when it cannot reach Atoi |
| `MCP tool call cancelled: interactive approval is unavailable` in `codex exec` | Codex asks before each Atoi tool, and nobody is there to answer. [Allow the tools it needs](docs/permissions.md#codex) |
| The plugin or marketplace is called `abbie` | That is this plugin's old name. Run `claude plugin marketplace remove abbie`, then do step 2 |
| The agent cannot approve something in Atoi | Some approvals can only be given in Atoi. Open Atoi and approve it there |
| An update says you are current, but the version is old | Run `claude plugin marketplace update atoi` first. Claude Code does not look again within 30 seconds |

Still stuck? [Open an issue](https://github.com/creative-int/atoi-plugins/issues) with your client's version, the output of `atoi --version` and the message you see. Leave out ids and tokens. For a security problem, read [SECURITY.md](SECURITY.md).

<!-- AUTO-GENERATED:MANAGE END -->

## The tools

<!-- AUTO-GENERATED:TOOLS START -->

| Tool | What it does |
| --- | --- |
| `atoi_projects` | List, open, create, change, archive and restore Projects |
| `atoi_workspace` | List, create and rename Workspaces; show and set the repository a Project works on |
| `atoi_tasks` | Start a Task, follow it, stop it, and review, apply or publish the changes it made |
| `atoi_threads` | Read and write in the Thread of a Workspace, give or refuse approvals, and start a Task from there |
| `atoi_search` | Search Threads, messages, Projects, Tasks, files and results |
| `atoi_inbox` | Read what is waiting for you, and answer, keep, dismiss or snooze it |
| `atoi_ideas` | Read the Ideas Atoi wrote for you, refresh them, answer one or dismiss one |
| `atoi_usage` | Read what your use of Atoi cost, by day and by model |
| `atoi_plan` | List plans, and archive or restore one |
| `atoi_automations` | List, create, change, run and remove Automations |
| `atoi_channels` | List, connect, test and disconnect message channels such as Slack and Telegram |
| `atoi_skills` | List the skills in your Atoi account, and turn one on or off or remove it |
| `atoi_plugins` | List Atoi's own plugins, and install one, turn it on or off or remove it |
| `atoi_settings` | Read and change settings, and connect or disconnect services such as GitHub |
| `atoi_doctor` | Check whether Atoi is ready to work for you |

<!-- AUTO-GENERATED:TOOLS END -->

Each tool's arguments, rules and an example are in
[tools.md](plugins/atoi/skills/atoi/references/tools.md). The
[skill](plugins/atoi/skills/atoi/SKILL.md) is what your agent reads: whose words
to trust, when to ask you, and how to run, review and apply a Task.

## How it connects

```text
your agent ──▶ atoi mcp serve ──HTTPS──▶ Atoi
               (on your computer, with your login)
```

The plugin declares one MCP server, `atoi mcp serve`. The Atoi CLI adds your login
to each call and passes it on to Atoi. The plugin itself never sees a token.

ChatGPT and Claude.ai cannot start a program on your computer, so they need Atoi's
hosted address, `https://atoi.app/api/mcp`. On 2026-09-22 that address passed all
19 checks of how a client finds its sign-in
([receipts](docs/proofs/door/README.md)). Nobody has yet shown a real client
signing in through it, so this plugin stays with the CLI.

## What has been tested

The steps for Claude Code, Codex and Cursor are listed under Install only after they
have been run in the real client. The
[install receipts](docs/proofs/install/README.md) say which version, which client
and what each one loaded, failures included. The steps for any other agent were
tried by hand and have no receipt. No receipt shows a signed-in client working in
Atoi yet.

## Repository layout

```text
plugins/atoi/                     the plugin, in the Agent Plugins 1.0.0 format
  plugin.json                     name, version and listing text
  mcp.json                        the MCP server
  skills/                         what your agent reads
  assets/                         the logo
.claude-plugin/marketplace.json   Claude Code catalog
.agents/plugins/marketplace.json  Codex catalog
.cursor-plugin/marketplace.json   Cursor catalog
server.json                       describes the MCP server in the registry's format; not published
atoi.config.ts                    the one source for every manifest and catalog
tooling/                          the generator, the checks, the proofs and their tests
docs/proofs/                      receipts for installs and for the hosted address
docs/end-state/                   what this repository is working towards, and what is left
```

## Develop

You need Node 22.18 or newer (in Node 23, at least 23.6), because the tools are
TypeScript files that Node runs directly.

```sh
corepack pnpm@10.28.2 install
pnpm generate
pnpm verify
```

Edit `atoi.config.ts` or a file under `plugins/atoi/skills/`, never a generated
file. `pnpm verify` fails when a generated file is out of date, a manifest breaks
the package rules in `tooling/agent-plugins.ts`, the text names a tool, action,
state or command that Atoi does not have, a shipped file changed without a new
version, or a file holds a token or a private path. [AGENTS.md](AGENTS.md) has the
rules and the release steps, and [CHANGELOG.md](CHANGELOG.md) says what changed.

- `pnpm proof:install --source creative-int/atoi-plugins` installs the published
  plugin into each client in a throwaway home and says what each one loaded. Add
  `--record` to keep a receipt.
- `pnpm proof:door` checks how a client finds the sign-in of the hosted address.
  It uses no login.

## Report a problem

[Open an issue](https://github.com/creative-int/atoi-plugins/issues) for a fault in
the plugin. For a security problem, read [SECURITY.md](SECURITY.md) and write to us
privately.

## License

[MIT](LICENSE) © creative-int
