import { execFile, execFileSync, spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { filesUnder, repoFiles } from "./checks/files.ts";

/** The repository these tools belong to. */
export const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

export type Copy = {
  /** Absolute path of the copy. */
  root: string;
  read(path: string): string;
  write(path: string, content: string): void;
  /** Replaces text that must be there exactly once, so that a plant can never miss without notice. */
  replace(path: string, from: string, to: string): void;
  remove(path: string): void;
  /** Takes back every change, which is faster than another copy. Empty folders stay. */
  reset(): void;
  /**
   * Makes the copy a git repository with the HEAD and the origin/main of this one, which the release check compares.
   * Without an origin/main here the copy gets none, and the check says so.
   */
  linkHistory(): void;
  /** Runs one of the copy's own tools and returns what it said. */
  run(...args: string[]): { code: number; output: string };
  /** The same without waiting, so that tests can run side by side. */
  start(...args: string[]): Promise<{ code: number; output: string }>;
};

type Original = { mode: number; content: Buffer } | { link: string };

/** The working tree as it was when the tests started. Every copy starts from it. */
let tree: Map<string, Original> | undefined;
function readTree(): Map<string, Original> {
  return new Map(
    repoFiles(repoRoot).map((path) => {
      const full = join(repoRoot, path);
      const info = lstatSync(full);
      return [path, info.isSymbolicLink() ? { link: readlinkSync(full) } : { mode: info.mode & 0o777, content: readFileSync(full) }];
    }),
  );
}

/** Makes a throwaway copy of the working tree, hands it to `use`, and removes it when `use` is done, promise or not. */
export function withCopy<T>(use: (copy: Copy) => T): T {
  tree ??= readTree();
  const root = mkdtempSync(join(tmpdir(), "atoi-plugins-copy-"));
  const put = (path: string, original: Original) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    if ("link" in original) symlinkSync(original.link, join(root, path));
    else writeFileSync(join(root, path), original.content, { mode: original.mode });
  };
  const same = (path: string, original: Original) => {
    const info = lstatSync(join(root, path), { throwIfNoEntry: false });
    if (!info || info.isSymbolicLink() !== "link" in original) return false;
    if ("link" in original) return readlinkSync(join(root, path)) === original.link;
    return (info.mode & 0o777) === original.mode && readFileSync(join(root, path)).equals(original.content);
  };
  const copy: Copy = {
    root,
    read: (path) => readFileSync(join(root, path), "utf8"),
    write(path, content) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      writeFileSync(join(root, path), content);
    },
    replace(path, from, to) {
      const text = copy.read(path);
      const found = text.split(from).length - 1;
      if (found !== 1) throw new Error(`${path} holds the text to replace ${found} times, not once: ${from}`);
      copy.write(path, text.replace(from, () => to));
    },
    remove: (path) => rmSync(join(root, path), { recursive: true }),
    reset() {
      for (const path of filesUnder(root, "")) if (!tree!.has(path)) rmSync(join(root, path));
      for (const [path, original] of tree!) {
        if (same(path, original)) continue;
        rmSync(join(root, path), { recursive: true, force: true });
        put(path, original);
      }
    },
    linkHistory() {
      const asked = ["--show-toplevel", "--git-path", "objects", "HEAD^{commit}", "origin/main^{commit}"];
      const found = spawnSync("git", ["rev-parse", "--path-format=absolute", ...asked], { cwd: repoRoot, encoding: "utf8" });
      const [top, objects, head, main] = found.stdout.split("\n");
      if (found.status !== 0 || realpathSync(top) !== realpathSync(repoRoot)) return;
      const git = (...args: string[]) => execFileSync("git", args, { cwd: root });
      git("init", "--quiet");
      // The copy reads the commits where they are.
      writeFileSync(join(root, ".git/objects/info/alternates"), `${objects}\n`);
      git("update-ref", "refs/remotes/origin/main", main);
      git("update-ref", "--no-deref", "HEAD", head);
      git("read-tree", "HEAD");
    },
    run(...args) {
      const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
      return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
    },
    start: (...args) =>
      new Promise((done) => {
        execFile(process.execPath, args, { cwd: root, encoding: "utf8" }, (error, stdout, stderr) => {
          done({ code: error ? Number(error.code ?? 1) || 1 : 0, output: `${stdout}${stderr}` });
        });
      }),
  };
  const clear = () => rmSync(root, { recursive: true, force: true });
  let pending = false;
  try {
    for (const [path, original] of tree) put(path, original);
    symlinkSync(join(repoRoot, "node_modules"), join(root, "node_modules"));
    const result = use(copy);
    if (!(result instanceof Promise)) return result;
    pending = true;
    return result.finally(clear) as T;
  } finally {
    if (!pending) clear();
  }
}
