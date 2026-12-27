# Install proofs

Each row is one run of `pnpm proof:install`. A run clones the repository, installs the plugin into each client, and writes down every command, its exit code, and each claim with its evidence. The last cell links that receipt.

- **proven**: every claim held.
- **failed**: the run saw something that contradicts a claim.
- **inconclusive**: nothing contradicts a claim, but at least one could not be observed.
- **not installed**: the client was not on the machine, so the run says nothing about it.

The numbers are the claims that held, out of those that were observed. Claims that were not observed are counted beside them.

The run of 2026-12-27 09:35 says failed for Codex: the client left during the handshake, before it asked for the tools.

From the run of 2026-12-27 10:08 on, Codex was told to wait up to 60 seconds for the bridge. That is longer than it waits by itself, so proven does not say that the bridge is fast enough for Codex without that setting.

Receipts from 2026-12-24 on also show three things: the client holds the same files as the recorded commit, it ran in a home folder of its own, and it started `atoi mcp serve`. Unless the row says that the run was signed in, a stand-in for `atoi` answered the client. Older receipts compared the version, not the files.

A proven run does not say that the head of a `SKILL.md` is well formed. On 2026-12-24 Claude Code 2.1.358 and Codex 0.180.0 both loaded a skill whose head was not valid YAML. `pnpm verify` is the check for that.

Before a receipt is written, `tooling/scrub.ts` takes out credentials, and the run takes out email addresses, session ids and the paths of the machine. Words such as `<redacted>`, `<email>`, `<id>`, `<home>` and `<run>` stand where they were.

| Run (UTC) | Version | Commit | Source | Claude Code | Codex | Cursor | Signed in | Receipt |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-27 10:08 | 0.4.0 | `3423220` | github:creative-int/atoi-plugins | proven 10/10, 2.1.358 | proven 10/10, 0.180.0 | not run | no | [json](2026-12-27T10-08-28-589Z-34232203da01.json) |
| 2026-12-27 09:35 | 0.4.0 | `3423220` | github:creative-int/atoi-plugins | proven 10/10, 2.1.358 | failed 9/10, 0.180.0 | not run | no | [json](2026-12-27T09-35-04-701Z-34232203da01.json) |
| 2026-09-16 18:43 | 0.3.0 | `0ccfa4a` | github:creative-int/atoi-plugins | proven 7/7, 2.1.273 | proven 5/5, 0.153.4 | proven 3/3, 2026.09.15-d2fe57e | no | [json](2026-09-16T18-43-26-451Z-0ccfa4a99bbe.json) |
| 2026-09-16 18:40 | 0.2.0 | `3baf6d4` | github:creative-int/atoi-plugins | proven 7/7, 2.1.273 | proven 5/5, 0.153.4 | failed 3/5, 2026.09.15-d2fe57e | no | [json](2026-09-16T18-40-40-994Z-3baf6d45b9af.json) |
| 2026-09-16 18:24 | 0.2.0 | `af47da6` | github:creative-int/atoi-plugins | proven 7/7, 2.1.273 | proven 5/5, 0.153.4 | proven 5/5, 2026.08.11-e8db854 | no | [json](2026-09-16T18-24-10-497Z-af47da610112.json) |
| 2026-09-16 17:49 | 0.2.0 | `af47da6` | github:creative-int/atoi-plugins | proven 7/7, 2.1.273 | proven 5/5, 0.153.4 | failed 2/3, 2026.08.11-e8db854 | no | [json](2026-09-16T17-49-52-179Z-af47da610112.json) |

## Notes

- [2026-09-16-retirement-cursor-unobserved](2026-09-16-retirement-cursor-unobserved.md)
- [2026-09-16-cursor-skill-marker](2026-09-16-cursor-skill-marker.md)

Not shown by these runs: an agent that uses an Atoi tool in a session, and any hosted client (ChatGPT, Claude.ai).
