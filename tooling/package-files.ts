import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { atoiConfig } from "../atoi.config.ts";

/** Content of every file, by its path. */
export type Files = Map<string, Buffer>;

/** What a person receives: the plugin folder, and the catalogs that lead a client to it. */
export const packagePaths = [
  atoiConfig.plugin.dir,
  ".claude-plugin/marketplace.json",
  ".agents/plugins/marketplace.json",
  ".cursor-plugin/marketplace.json",
];

const sha256 = (content: Buffer | string) => createHash("sha256").update(content).digest("hex");

/** Reads every file under a folder. Git's own folder is left out, and a link counts as the path it holds. */
export function readFiles(folder: string, from = ""): Files {
  const files: Files = new Map();
  for (const entry of readdirSync(join(folder, from))) {
    if (entry === ".git") continue;
    const path = from ? `${from}/${entry}` : entry;
    const info = lstatSync(join(folder, path));
    if (info.isDirectory()) for (const [name, content] of readFiles(folder, path)) files.set(name, content);
    else files.set(path, info.isSymbolicLink() ? Buffer.from(readlinkSync(join(folder, path))) : readFileSync(join(folder, path)));
  }
  return files;
}

/** Reads the files that ship from a checkout. */
export function readPackage(root: string): Files {
  const files: Files = new Map();
  for (const path of packagePaths) {
    const info = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (info?.isDirectory()) for (const [name, content] of readFiles(root, path)) files.set(name, content);
    else if (info) files.set(path, readFileSync(join(root, path)));
  }
  return files;
}

/** Says how `held` differs from `wanted`, naming the first file, or returns null when they are the same. */
export function firstDifference(wanted: Files, held: Files): string | null {
  const differences = [...new Set([...wanted.keys(), ...held.keys()])].sort().flatMap((path) => {
    const [one, other] = [wanted.get(path), held.get(path)];
    if (!other) return `${path} is missing`;
    if (!one) return `${path} is extra`;
    return one.equals(other) ? [] : `${path} has other content`;
  });
  if (differences.length === 0) return null;
  return differences.length === 1 ? differences[0] : `${differences[0]}, and ${differences.length - 1} more`;
}

/**
 * One digest for everything that ships: the SHA-256 of the lines `sha256sum` prints for the files, sorted by path.
 */
export function packageDigest(root: string): string {
  const files = readPackage(root);
  return sha256([...files.keys()].sort().map((path) => `${sha256(files.get(path)!)}  ${path}\n`).join(""));
}
