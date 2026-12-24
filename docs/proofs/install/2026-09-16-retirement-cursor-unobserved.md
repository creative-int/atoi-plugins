# Two claims about Cursor were not observed (2026-09-16, commit 3baf6d4)

Commit `3baf6d4` removed the files of the plugin's earlier format. Its receipt of
18:40 UTC shows that Claude Code (7/7) and Codex (5/5) still install the plugin. It
shows Cursor as failed 3/5. Cursor proved three things:

- it registered `plugin-atoi-atoi`
- it started `atoi mcp serve` and passed on the bridge's `AtoiConfigError`
- `/atoi-project-work` returned its random word

The other two claims, `/atoi` and `/atoi-proof-review`, never got an answer. All three
attempts for each ended with exit code 1 and no result, because Cursor's servers
dropped the session (`Connection lost, reconnecting …`). The computer was very busy,
with a load between 60 and 80 for one minute. No attempt returned `NOT-LOADED` or a
wrong word, so nothing speaks against the skills having loaded.

The script of that day counted a claim without an answer as failed. Since then it
records such a claim as not observed and the client as inconclusive. It says failed
only when it saw something that contradicts a claim. Each receipt also records how
busy the computer was at the start and at the end. The run at 18:43 UTC proved the
same layout again at the next commit.
