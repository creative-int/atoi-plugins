# Atoi Plugins

This is Atoi's public `agent-plugin-companion`. It ships one plugin,
`plugins/atoi`, in the Agent Plugins 1.0.0 format (`spec/1.0.0.md` in
agentplugins/agent-plugins-spec), and the catalogs that Claude Code, Codex and
Cursor read. The Atoi product decides what the tools do. This repository describes
them, packages them and proves that the package installs.

What it is working towards, and what is left, is in `docs/end-state/`.

## Where to edit

| To change | Edit |
| --- | --- |
| Name, version, listing text, catalog settings, the MCP server | `atoi.config.ts` |
| What agents read | `plugins/atoi/skills/` |
| Rules for a tool that the reference leaves out, and the README's tool list | `tooling/reference/notes.json` |
| The install and update sections of the README | `tooling/generate.ts` |

Then run `pnpm generate`. Never edit what it writes:

- `plugins/atoi/plugin.json`, `plugins/atoi/mcp.json`
- `plugins/atoi/skills/atoi/references/tools.md`
- `.claude-plugin/marketplace.json`, `.agents/plugins/marketplace.json`,
  `.cursor-plugin/marketplace.json`
- `plugins/atoi/README.md`, `plugins/atoi/LICENSE`, `docs/permissions.md`
- `server.json`, and the version in `package.json`
- everything between `AUTO-GENERATED` markers in `README.md` and `SKILL.md`

## Layout

- The plugin folder holds portable files only: `plugin.json`, `mcp.json`,
  `skills/`, `assets/`, a short README and the licence. Codex's listing sits under `extensions.com.openai` in
  `plugin.json`. A client would load any other folder it knows, such as `hooks/`,
  so `pnpm verify` refuses everything else.
- Claude Code reads its metadata from the catalog and the server from `./mcp.json`,
  which the catalog names. Its documents do not mention a root `plugin.json`, but
  version 2.1.358 installs with the version in that file and updates to the one in
  the catalog. The generator writes the same version to both.
- Cursor is proven with `--plugin-dir` only. Its catalog is there for Cursor's own
  marketplace command, which nobody has tried yet, so no document may offer it.
- A second plugin needs its own folder under `plugins/`, an entry in each catalog,
  and generator and checks that know about more than one. They do not today.

## Work

```sh
pnpm generate
pnpm verify
git status --short
git add <the files you meant to change>
git commit -m "fix: ..."
```

- Run `pnpm verify` before every commit. It runs every test.
- A new check needs a test in `tooling/guards.test.ts` that plants the mistake and
  sees the check fail.
- Checks run on GitHub-hosted runners only. The repository is public, so a pull
  request can bring any code, and it must never reach a private machine.

## Release

People install from `main`, so a merge is a release.

1. Raise `plugin.version` when anything a client installs has changed. Claude Code
   keeps the old copy while the version is the same. `pnpm verify` checks this
   against `main`.
2. Add the version to the top of `CHANGELOG.md`.
3. After the merge, run
   `pnpm proof:install --source creative-int/atoi-plugins --record` and commit the
   receipt. The steps for a named client may be documented only when a receipt covers
   them. The README's steps for any other agent have none, and the README says so.
4. Tag the merge commit as `claude plugin tag plugins/atoi` names it, for example
   `atoi--v0.4.0`.
5. Tell the Atoi product team the new commit. The Atoi CLI can install this plugin
   too, and it installs a release that the product has approved. Never rewrite a
   released commit, and talk to the product team before you rename the plugin or
   move its files.

## When Atoi's tools change

1. Get the product's generated MCP reference at a named commit and run
   `pnpm refresh:reference <file> --commit <sha>`. It says which tools differ.
2. Read those tools in `tooling/reference/notes.json` and correct the rules. Mark
   each new action as one that reads or one that writes.
3. Run `pnpm generate` and `pnpm verify`, correct the skill, and raise the version.

When the CLI has a new version, install it and run `pnpm refresh:cli <path to atoi>`.
`pnpm verify` checks every `atoi` command in our pages against that record.

## The hosted address

The plugin uses the local bridge, `atoi mcp serve`. `mcp.transport` in
`atoi.config.ts` is the switch. The hosted address
`https://atoi.app/api/mcp` passed its sign-in discovery proof on 2026-09-22, and no
real client has been shown signing in. The owner decides when to switch. Before
that, `pnpm verify` refuses a remote server without a recent proven receipt from
`pnpm proof:door --record`.

Before the switch, also try a reply that takes several minutes. Claude Code waits 60
seconds for a hosted server's answer, and the Agent Plugins format has no field to
raise that.

## Boundaries

- Never put a token, a raw deployment host or a private path in any file here.
  Everything in this repository is public.
- Name a command, an install route or a tool only after you have checked it against
  the CLI people can install, or against Atoi's reference.
- The skill may use the Atoi CLI and the documented tools. It must not depend on a
  private path or on another product's repository.
- Do not publish an npm package or a registry entry from here.
- Do not add a workspace, Turbo, Biome, Knip, Codecov, `TESTING.md` or `.npmrc`.
  This is an `agent-plugin-companion`: tooling only, with no product runtime.

`CLAUDE.md` must stay a symlink to this file.
