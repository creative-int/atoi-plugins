import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { digest, portableReference, REFERENCE_PATH, SOURCE_PATH, type Reference, type ReferenceSource } from "./reference.ts";

const usage = `Usage:
  pnpm refresh:reference <file> --commit <sha>   replace the vendored MCP reference
  pnpm refresh:reference <file> --check          say whether it is the same as <file>

<file> is the MCP reference the Atoi product generated, and <sha> the product commit it was read at.`;

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { check: { type: "boolean" }, commit: { type: "string" }, help: { type: "boolean" } },
});
const [file, ...rest] = positionals;
if (values.help) {
  console.log(usage);
  process.exit(0);
}
if (!file || rest.length > 0 || Boolean(values.check) === Boolean(values.commit)) {
  console.error(usage);
  process.exit(2);
}

const next = portableReference(readFileSync(file, "utf8"));
const current = readFileSync(join(root, REFERENCE_PATH), "utf8");
const tools = (text: string) => new Map((JSON.parse(text) as Reference).tools.map((tool) => [tool.name, JSON.stringify(tool)]));

if (next === current) {
  console.log(`The vendored reference is current: ${tools(current).size} tools.`);
} else {
  const [before, after] = [tools(current), tools(next)];
  const changed = [...new Set([...before.keys(), ...after.keys()])].filter((name) => before.get(name) !== after.get(name));
  console.log(`Tools that differ: ${changed.join(", ") || "none, only the order or the layout"}.`);
  if (values.check) process.exit(1);
}

if (values.commit) {
  if (!/^[0-9a-f]{40}$/.test(values.commit)) {
    console.error("--commit takes the full 40-character commit.");
    process.exit(2);
  }
  const recorded = JSON.parse(readFileSync(join(root, SOURCE_PATH), "utf8")) as Partial<ReferenceSource>;
  const unchanged = next === current && recorded.productCommit === values.commit && recorded.sha256 === digest(next);
  if (!unchanged) {
    const source: ReferenceSource = {
      productCommit: values.commit,
      readAt: new Date().toISOString().slice(0, 10),
      tools: tools(next).size,
      sha256: digest(next),
    };
    writeFileSync(join(root, REFERENCE_PATH), next);
    writeFileSync(join(root, SOURCE_PATH), `${JSON.stringify(source, null, 2)}\n`);
    console.log("Recorded. Now run `pnpm generate`, read what changed, and bump plugin.version.");
  }
}
