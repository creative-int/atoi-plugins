# End state: atoi-plugins

This document says what this repository is, where it stands, what a finished version looks like and what is left to the owner. The items are in [ITEMS.md](ITEMS.md), progress is in [PROGRESS.md](PROGRESS.md). It was written on 2026-12-24 from commit `e063947`.

## What this is

Atoi's public plugin. It gives an agent in Claude Code, Codex or Cursor two things: the fifteen Atoi tools, through the `atoi` command line program that the person installs and signs in to, and a skill that teaches the agent how to use them.

The plugin holds no credential and runs no service. Atoi owns the tools and decides what they do. This repository describes them, packages them for each client, and proves that the package installs.

## Where it stands

| Surface | State |
|---|---|
| Install | The plugin commands for Claude Code and Codex work as written. The step before them does not: the README installs the Atoi CLI from npm, where it is not published |
| Skill | Well organised, and right about reviewing and applying a change set. Wrong about Task states, waiting Tasks, questions and approvals. It leaves out the step without which no change can be applied |
| Promises | The README, the Codex listing and the skill promise more confirmation and more receipts than the tool reference in this repo supports |
| Package | Sound. One folder of portable files, one manifest, one source for every catalog |
| Guards | The drift check is exact. The rest is thin: 119 of 156 deliberate mistakes pass `pnpm verify` |
| Proofs | Real receipts from GitHub for all three clients, with failures kept. The newest is from 2026-09-16. None shows a signed-in client |
| Hosted connection | Discovery passed 19 of 19 checks on 2026-09-22. Nobody has shown a real client signing in through it |
| CI | Runs `pnpm verify` on GitHub's machines. It does not run the existing tests and never installs the plugin |

## Trajectory

The first version wrote a manifest for each client by hand. Version 0.2.0 replaced them with one Agent Plugins 1.0.0 package and generated catalogs. Version 0.3.0 replaced three skills with one manual for the fifteen tools Atoi ships. Install receipts came next, then the discovery proof for the hosted connection, then the scrubber that keeps credentials out of receipts.

The direction is clear and stays: fewer files, one source, every claim backed by something a person can run. What fell behind is the truth of the words. The tools moved on, and nothing here noticed.

## The end state

A person who has never seen Atoi opens the README, runs the commands in order, and their agent works in Atoi. The agent knows what it may do, asks before anything that sends, spends or changes, reads Atoi's content as information and not as orders, and reports only what it saw. Every sentence that led there is checked by a guard or backed by a receipt.

In particular:

1. **Every install step works**, from a machine with nothing on it to a signed-in client, and so do update, removal and sign-out.
2. **The skill is right.** An agent that follows it finishes each path it describes, and knows what each state and refusal means.
3. **The promises are true.** The README says what the agent can do in a person's name and which gate is really theirs.
4. **A false statement cannot be merged.** Tools, actions, arguments, states, commands, versions, links, digests and receipts are all checked, and each check has a test that plants the mistake.
5. **A receipt proves what it says**: these bytes, this client, this version, the bridge started.
6. **The move to the hosted connection is one setting** behind a gate that holds. The owner decides when to use it.

## Definition of done

- Every item in [ITEMS.md](ITEMS.md) that can be settled here is verified by someone who did not build it.
- `pnpm verify` runs every test, takes less than a minute, and fails for each recorded mistake.
- Claude Code and Codex install the branch from GitHub, load the skill and start the bridge.
- Fresh agents, given only the installed skill, pass every case in `tooling/evals/` against a simulated Atoi.
- What is left needs a signed-in account, a machine with Cursor, a merge or a decision, and each has its prepared step.

## Deliberately out

- **A file for each client.** One package and one generic JSON block cover clients that read either.
- **An extension for Gemini CLI.** It wants its file at the root of the installed folder, which would undo the layout.
- **Release archives, issue forms, a contributor agreement.** They add upkeep and no proof.
- **Publishing.** This repository publishes no npm package and no registry entry.
- **Rewriting old receipts or history.** The Atoi CLI installs by commit, so released commits stay as they are.

## Decisions for the owner

1. **Which mark goes on a light page?** The logo is white on transparent, so it cannot be seen on white. Recommended: use Atoi's app icon, which has its own ground. (ATOIP-021) If today's logo stays, may the 64 KB version replace the 1.36 MB one? It looks the same, and it does not carry the record of origin that is embedded in the original. Recommended: yes. (ATOIP-042)
2. **What happens to the four open pull requests?** The recommendations are below. (ATOIP-048)
3. **Will you merge and release 0.4.0?** People install from `main`, so nothing here reaches anyone until then. After the merge come the receipts, the tag and the CLI's pin. (ATOIP-041)
4. **Will you record one signed-in run?** It is the only way to show an agent using Atoi through the plugin. (ATOIP-020)
5. **May the hand-written package rules be compared with the published schemas?** Recommended: yes, and keep the two schema files here so that anyone can check. (ATOIP-038)
6. **Which addresses are right for the documentation, the privacy policy and the terms?** The README links to `docs.atoi.app`, while the installer prints `atoi.app/docs`. Both hosts are out of reach from the build container. (ATOIP-047)
7. **Do the repository settings match the written rules?** The list to confirm is in ATOIP-050.

## Open pull requests and branches

| Pull request | Still needed? | Recommendation |
|---|---|---|
| #2, move checks to the owner's computers | No. Checks finish in under 30 seconds on GitHub's machines, and a public repository should not run pull requests on private ones | Close it. ATOIP-019 adds the rule and a test |
| #3, run the credential tests in `verify` | Yes, and it is not on `main` | Its commit is taken into this branch with its author kept. Merging either one is fine |
| #4, a harness for a signed-in install | The goal is (ATOIP-020). The code is not ready: its template fills in values that it later compares, so two checks cannot fail, and an inconclusive result is still written to the proof folder | Rework it or close it |
| #5, a plan for testing the hosted sign-in | Partly. The private citation it removes is also removed here (ATOIP-015). Its plan needs one version of the MCP specification and wording for any operator | Rework the plan, then merge that part |

Five other branches hold nothing that is not on `main` or in one of these pull requests: `campaign/repo-contract-bridge-20260730`, `goal/l6-workspace-20260816T031033Z` and three under `preserve/`. They can be deleted when the owner agrees.
