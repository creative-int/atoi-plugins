import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { atoiConfig } from "../atoi.config.ts";
import { checkCatalogs } from "./checks/catalogs.ts";
import { checkConnection } from "./checks/connection.ts";
import { refuse } from "./checks/files.ts";
import { checkLinks } from "./checks/links.ts";
import { checkPackage } from "./checks/package.ts";
import { checkPrivate } from "./checks/private.ts";
import { checkRelease } from "./checks/release.ts";
import { checkRepo } from "./checks/repo.ts";
import { checkWords } from "./checks/words.ts";
import { checkWorkflows } from "./checks/workflows.ts";
import { checkReceipts, coverage } from "./receipts.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");

const checks: [string, () => string][] = [
  ["package", () => checkPackage(root)],
  ["catalogs", () => checkCatalogs(root)],
  ["connection", () => checkConnection(root, atoiConfig.door.resource)],
  ["words", () => checkWords(root)],
  ["links", () => checkLinks(root)],
  ["private", () => checkPrivate(root)],
  ["workflows", () => checkWorkflows(root)],
  ["repo", () => checkRepo(root)],
  ["release", () => checkRelease(root)],
  ["receipts", () => {
    const problems = checkReceipts(root);
    return problems.length > 0 ? refuse(problems.join("\n")) : `each status and count follows from its claims, and the indexes from the receipts. ${coverage(root).line}`;
  }],
];

let failed = 0;
for (const [name, check] of checks) {
  try {
    console.log(`ok    ${name.padEnd(11)} ${check()}`);
  } catch (error) {
    failed += 1;
    console.error(`FAIL  ${name.padEnd(11)} ${(error as Error).message}`);
  }
}
if (failed > 0) process.exitCode = 1;
else console.log("\nThis does not start a client: `pnpm proof:install` does. Nothing here signs in to Atoi.");
