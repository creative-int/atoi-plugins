import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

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
  /** Runs one of the copy's own tools and returns what it said. */
  run(...args: string[]): { code: number; output: string };
};

/** Makes a throwaway copy of the working tree, hands it to `use`, and removes it. */
export function withCopy<T>(use: (copy: Copy) => T): T {
  const root = mkdtempSync(join(tmpdir(), "atoi-plugins-copy-"));
  try {
    const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
      cwd: repoRoot,
      encoding: "utf8",
    });
    for (const file of new Set(files.split("\0").filter(Boolean))) {
      mkdirSync(dirname(join(root, file)), { recursive: true });
      cpSync(join(repoRoot, file), join(root, file), { verbatimSymlinks: true });
    }
    symlinkSync(join(repoRoot, "node_modules"), join(root, "node_modules"));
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
      run(...args) {
        const result = spawnSync(process.execPath, args, { cwd: root, encoding: "utf8" });
        return { code: result.status ?? 1, output: `${result.stdout}${result.stderr}` };
      },
    };
    return use(copy);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
