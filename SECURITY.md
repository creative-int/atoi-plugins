# Security

## Report a problem

Please do not open a public issue for a security problem. Write to
[support@creative-int.com](mailto:support@creative-int.com) with "Security:
atoi-plugins" in the subject, or use **Report a vulnerability** on this
repository's Security tab if it is shown. Say which version you use, what you did
and what happened. Never include a token.

## What is covered

- This repository: the plugin, its skill, the catalogs, and the tools and
  receipts under `tooling/` and `docs/proofs/`.
- Text in the skill that could lead an agent to act without your yes.

Report a problem in Atoi itself, in the Atoi CLI or in the hosted service to the
same address.

## Supported versions

Only the latest version on `main` gets fixes. To update, see
[Check, update, remove](README.md#check-update-remove).

## What runs on your computer

- The plugin contains no program. It tells your client to start `atoi mcp serve`,
  a command of the Atoi CLI that you install and sign in yourself.
- That command sends each call to Atoi with your login. Everything the agent does
  counts as done by you.
- The CLI keeps your token in the macOS Keychain, or on Linux in
  `~/.atoi/secrets.json`, which only your account can read. The plugin never
  reads it.
- `atoi account logout` ends the access. It needs a connection to Atoi. If it reports
  an error, you are still signed in.
