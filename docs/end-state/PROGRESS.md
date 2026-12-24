# Progress

Newest first.

## 2026-12-24: built, not yet verified

- The skill, the README and the listing say what Atoi does today. The tool reference matches the product's and carries its own digest.
- `pnpm verify` holds ten checks and 257 tests and takes about 15 seconds. It compares every tool, action, argument and `atoi` command in our pages with Atoi's reference and with the CLI people can install. CI also installs the plugin in Claude Code and Codex.
- The proof tools are new: an install receipt covers each file that the client installed and the start of the bridge, and the check of the hosted address fails for a faulty server.
- The second reading found five more gaps. Three were rules that the skill lacked, and two were missing from the README. They are ATOIP-051 to ATOIP-055, and all are built.
- One mistake in our own checks: Node exits 0 when no test has the name it was asked for, so three acceptance checks proved nothing. Each such check now asks for a passing test with that name.
- Next: somebody who built none of this tries to break it, and fresh agents try the skill in eleven cases, three times each.

## 2026-12-24: definition written

- Eight readers covered every tracked file, the public CLI and three clients. A second group is checking their findings; two of four batches are done, and corrections are folded in.
- Baseline at `e063947`: `pnpm verify` exits 0 in about 6 seconds. The credential suite, which is in no script, passes 123 of 123.
- 49 items. Nothing is built yet.
- Not reachable from here: atoi.app, docs.atoi.app, cursor.com, a signed-in Atoi account, Cursor.
- Next: the words and the skill in one lane, the guards and tests in the other.
