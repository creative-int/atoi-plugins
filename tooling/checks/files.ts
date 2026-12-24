import { execFileSync } from "node:child_process";
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";

/** Fails a check. The message goes straight to the person who has to mend it. */
export function refuse(message: string): never {
  throw new Error(message);
}

export const readText = (root: string, path: string) => readFileSync(join(root, path), "utf8");
export const readJson = (root: string, path: string) => JSON.parse(readText(root, path));

function walk(root: string, folder: string): string[] {
  return readdirSync(join(root, folder)).flatMap((entry) => {
    const path = folder ? `${folder}/${entry}` : entry;
    if (entry === ".git" || path === "node_modules" || path === ".artifacts") return [];
    return lstatSync(join(root, path)).isDirectory() ? walk(root, path) : [path];
  });
}

/** Every file under a folder of the repository, links included. */
export const filesUnder = (root: string, folder: string) => walk(root, folder).sort();

/** Every file that is in the repository or would be with the next `git add`. */
export function repoFiles(root: string): string[] {
  const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
  try {
    if (realpathSync(git("rev-parse", "--show-toplevel").trim()) !== realpathSync(root)) return walk(root, "").sort();
  } catch {
    return walk(root, "").sort();
  }
  const listed = git("ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0").filter(Boolean);
  return [...new Set(listed)].filter((path) => lstatSync(join(root, path), { throwIfNoEntry: false })).sort();
}

export const lineOf = (text: string, index: number) => text.slice(0, index).split("\n").length;
