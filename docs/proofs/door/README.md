# Hosted connection proofs

A hosted client, such as Claude.ai or ChatGPT, would reach Atoi's tools at a web address, without the `atoi` program. Each row is one run of `pnpm proof:door` against that address. A run asks for what a client reads before anyone signs in, and checks each answer. It uses no credential.

The newest run, on 2026-09-22, is proven. It covers discovery only: a real client signing in has not been shown here.

A proven row does not move the plugin to this address. The plugin stays on the local bridge until the owner decides to switch, and `pnpm verify` then also asks for a proven receipt.

Each claim names the public document it rests on, or one of the dated decisions in [DECISIONS.md](DECISIONS.md). Receipts from before 2026-12-24 name a page that was not public. They stay as they were recorded, and DECISIONS.md states the decisions those claims rest on.

Before a receipt is written, `tooling/scrub.ts` takes out credentials. The checks read the answer as it came.

| Run (UTC) | Address | Status | Held | Receipt |
| --- | --- | --- | --- | --- |
| 2026-09-22 04:36 | `https://atoi.app/api/mcp` | proven | 19/19 | [json](2026-09-22T04-36-54-482Z.json) |
| 2026-09-16 20:55 | `https://atoi.app/api/mcp` | failed | 0/19 | [json](2026-09-16T20-55-58-518Z.json) |
| 2026-09-16 20:55 | `https://atoi.app/api/mcp` | failed | 0/19 | [json](2026-09-16T20-55-40-489Z.json) |
