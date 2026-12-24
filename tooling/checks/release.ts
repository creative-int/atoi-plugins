import { execFileSync } from "node:child_process";
import { realpathSync } from "node:fs";

import { readText, refuse } from "./files.ts";

/** What a client or the Atoi CLI takes from here. A change to any of it reaches people only with a new version. */
const SHIPPED = ["plugins", ".claude-plugin", ".agents", ".cursor-plugin", "server.json", "atoi.config.ts"];

const versionIn = (config: string) => /^ {4}version: "([^"]+)"/m.exec(config)?.[1] ?? refuse("atoi.config.ts holds no plugin version");

/** Compares two versions by the rules of semver.org. */
export function compareVersions(one: string, other: string): number {
  const read = (version: string) => {
    const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(version) ?? refuse(`${version} is not a version like 1.2.3`);
    return { numbers: match.slice(1, 4).map(Number), label: match[4]?.split(".") };
  };
  const [a, b] = [read(one), read(other)];
  for (const [index, number] of a.numbers.entries()) if (number !== b.numbers[index]) return number - b.numbers[index];
  if (!a.label || !b.label) return (a.label ? 0 : 1) - (b.label ? 0 : 1);
  for (let index = 0; index < Math.max(a.label.length, b.label.length); index += 1) {
    const [left, right] = [a.label[index], b.label[index]];
    if (left === right) continue;
    if (left === undefined || right === undefined) return left === undefined ? -1 : 1;
    const [leftIsNumber, rightIsNumber] = [/^\d+$/.test(left), /^\d+$/.test(right)];
    if (leftIsNumber && rightIsNumber) return Number(left) - Number(right);
    if (leftIsNumber !== rightIsNumber) return leftIsNumber ? -1 : 1;
    return left < right ? -1 : 1;
  }
  return 0;
}

/**
 * Claude Code keeps the copy it has while the version is the same. So whatever ships has to
 * carry a higher version than the one on main, where people install from.
 */
export function checkRelease(root: string, required = Boolean(process.env.CI)): string {
  const version = versionIn(readText(root, "atoi.config.ts"));
  const newest = /^## (\S+)/m.exec(readText(root, "CHANGELOG.md"))?.[1];
  if (newest !== version) refuse(`CHANGELOG.md opens with ${newest ?? "no version"}, but the changelog has to open with ${version}, the version in atoi.config.ts`);

  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  const attempt = (...args: string[]) => {
    try {
      return git(...args);
    } catch {
      return undefined;
    }
  };
  const top = attempt("rev-parse", "--show-toplevel");
  const inHere = top !== undefined && realpathSync(top) === realpathSync(root);
  const main = inHere ? attempt("rev-parse", "--verify", "--quiet", "origin/main^{commit}") : undefined;
  const shared = main && attempt("merge-base", "HEAD", main);
  // On main itself the change to judge is the last one.
  const base = shared && shared === attempt("rev-parse", "HEAD") && !attempt("status", "--porcelain", "--", ...SHIPPED) ? attempt("rev-parse", "HEAD^1") : shared;
  if (!base) {
    if (required) refuse("the version cannot be compared with main: fetch the whole history, and origin/main with it");
    return `the changelog opens with ${version}; the version was not compared with main, because this copy has no origin/main`;
  }
  const changed = [
    git("diff", "--name-only", base, "--", ...SHIPPED),
    git("ls-files", "--others", "--exclude-standard", "--", ...SHIPPED),
  ].join("\n").split("\n").filter(Boolean);
  const before = versionIn(git("show", `${base}:atoi.config.ts`));
  const order = compareVersions(version, before);
  if (order < 0) refuse(`the version went down from ${before} to ${version}`);
  if (changed.length > 0 && order === 0) {
    refuse(`${changed[0]}${changed.length > 1 ? ` and ${changed.length - 1} more` : ""} changed since ${base.slice(0, 12)}, but the version is still ${version}. Raise plugin.version, or people keep their old copy.`);
  }
  return `${changed.length} shipped files changed since ${base.slice(0, 12)}, and the version went from ${before} to ${version}`;
}
