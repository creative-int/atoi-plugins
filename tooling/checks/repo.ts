import { existsSync, lstatSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { atoiConfig } from "../../atoi.config.ts";
import { readJson, readText, refuse, repoFiles } from "./files.ts";

/** What `pnpm verify` runs. A shorter one would pass everything, so a change here is a change to the rules. */
const SCRIPTS: Record<string, string> = {
  verify: "pnpm run check:generated && pnpm run typecheck && pnpm run smoke && pnpm run test",
  "check:generated": "node tooling/generate.ts --check",
  typecheck: "tsc --noEmit",
  smoke: "node tooling/smoke.ts",
  test: 'node --test "tooling/**/*.test.ts"',
};

/** Checks the facts this repository states about itself, for people, agents and the workspace linter. */
export function checkRepo(root: string): string {
  const guide = join(root, "CLAUDE.md");
  if (!lstatSync(guide, { throwIfNoEntry: false })?.isSymbolicLink() || readlinkSync(guide) !== "AGENTS.md") refuse("CLAUDE.md must stay a link to AGENTS.md, so that every agent reads the same rules");

  const contract = readJson(root, "repo.contract.json");
  for (const path of [contract.surfaces.pluginDistribution.path, contract.workspace.sourceOfTruth, ...contract.rootShape.additions]) {
    if (!existsSync(join(root, path))) refuse(`repo.contract.json names ${path}, which is not here`);
  }
  if (contract.surfaces.pluginDistribution.path !== atoiConfig.plugin.dir) refuse(`repo.contract.json must name ${atoiConfig.plugin.dir}`);

  const manifest = readJson(root, "package.json");
  if (manifest.repoProfile !== contract.profile) refuse("package.json and repo.contract.json name different profiles");
  if (manifest.private !== true) refuse("package.json must stay private: nothing is published to npm from here");
  for (const path of manifest.files) if (!existsSync(join(root, path))) refuse(`package.json lists ${path}, which is not here`);

  for (const [name, command] of Object.entries(SCRIPTS)) if (manifest.scripts[name] !== command) refuse(`pnpm ${name} must be \`${command}\``);

  // Commands in a page have to be in package.json.
  for (const page of repoFiles(root).filter((path) => path.endsWith(".md") && !path.startsWith("docs/end-state/"))) {
    if (page === "CLAUDE.md") continue;
    for (const [, script] of readText(root, page).matchAll(/\bpnpm (?:run )?([a-z]+(?::[a-z]+)*)\b/g)) {
      if (!["install", "and", "or", "add", "dlx"].includes(script) && !manifest.scripts[script]) refuse(`${page} names \`pnpm ${script}\`, which package.json does not have`);
    }
  }
  return "CLAUDE.md, repo.contract.json, package.json and the commands in the pages agree with what is here";
}
