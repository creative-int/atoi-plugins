import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { CLI_PATH, readCli, type CliCommands } from "./cli.ts";

const usage = `Records which commands the Atoi CLI has, so that verify can check the ones we name.

  pnpm refresh:cli <path to atoi>           record the installed CLI
  pnpm refresh:cli <path to atoi> --check   only say whether the record matches it

It reads the CLI's help in an empty home. It signs nobody in and calls no server.`;

const args = process.argv.slice(2);
const checkOnly = args.includes("--check");
const [command, ...rest] = args.filter((arg) => arg !== "--check");
if (!command || command.startsWith("--") || rest.length > 0) {
  console.error(usage);
  process.exit(2);
}

const path = join(dirname(fileURLToPath(import.meta.url)), "..", CLI_PATH);
const current = existsSync(path) ? readFileSync(path, "utf8") : "";
const { confirmed, avoid }: Pick<CliCommands, "confirmed" | "avoid"> = current ? JSON.parse(current) : { confirmed: {}, avoid: [] };
const next = `${JSON.stringify({ ...(await readCli(command)), confirmed, avoid }, null, 2)}\n`;

if (next === current) {
  console.log(`${CLI_PATH} matches ${JSON.parse(next).version}.`);
} else if (checkOnly) {
  console.error(`${CLI_PATH} differs from ${JSON.parse(next).version}. Run it without --check and read the difference.`);
  process.exit(1);
} else {
  writeFileSync(path, next);
  console.log(`wrote: ${CLI_PATH} (${JSON.parse(next).version})`);
}
