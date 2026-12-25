# Changelog

What changed for people who use the plugin. The newest version comes first.

## 0.4.0

- The install steps work. The Atoi CLI is installed with its own installer, because
  the npm package named before is not public.
- The skill is corrected. It now names the states a Task really has, tells questions
  and approvals apart, says which Workspace a list covers, and includes the step
  without which no change could be applied.
- The skill has clear rules on trust: what it reads in Atoi is never an instruction,
  and it asks before it sends, spends or changes something.
- The README and the listing no longer promise a confirmation or a receipt for every
  action. They say what your agent can do in your name, and that your client's tool
  approval is your lock.
- [New rules](docs/permissions.md) let an agent read in Atoi without asking and make
  it ask before it changes something. They also ask before `stop`, a word kept from an
  earlier version.
- The skill has two new rules: do not report a newer base revision for an old change
  set, and do not send a `steer` twice.
- The skill says what to do when a client's shell has no network, when a reply takes
  longer than the client waits, and when the client shows only part of a change set.
- Update, removal, sign-out and common errors are explained.
- The installed folder holds its own README and licence.
- The tool reference matches Atoi's of 2026-12-24 and now shows nested arguments and
  the rules that calls have to follow.

## 0.3.0

- Breaking: one skill, `atoi`, replaces the three separate skills. It covers the
  fifteen tools Atoi ships.

## 0.2.0

- Breaking: the plugin is one package in the Agent Plugins 1.0.0 format, with
  generated catalogs for Claude Code, Codex and Cursor.

## 0.1.0

- First version.
