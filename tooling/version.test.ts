import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { test } from "node:test";

import { atoiConfig } from "../atoi.config.ts";
import { checkRelease, compareVersions } from "./checks/release.ts";
import { repoRoot, withCopy, type Copy } from "./plant.ts";

const { version } = atoiConfig.plugin;
const SKILL = "plugins/atoi/skills/atoi/SKILL.md";

const git = (copy: Copy, ...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: copy.root, encoding: "utf8" }).trim();
const commit = (copy: Copy) => {
  git(copy, "add", "--all");
  git(copy, "commit", "--quiet", "--allow-empty", "-m", "t");
};
/** Makes the copy a branch that has just left main. */
const branch = (copy: Copy) => {
  git(copy, "init", "--quiet", "--initial-branch=main");
  commit(copy);
  commit(copy);
  git(copy, "update-ref", "refs/remotes/origin/main", "HEAD");
  git(copy, "switch", "--quiet", "--create", "work");
};
const release = (copy: Copy, next: string) => {
  copy.replace("atoi.config.ts", `    version: "${version}"`, `    version: "${next}"`);
  copy.replace("CHANGELOG.md", `## ${version}`, `## ${next}\n\nx\n\n## ${version}`);
};
const change = (copy: Copy) => copy.write(SKILL, `${copy.read(SKILL)}\nOne more line.\n`);

test("a shipped change needs a higher version, committed or not", () => {
  withCopy((copy) => {
    branch(copy);
    assert.match(checkRelease(copy.root, true), /^0 shipped files changed/);
    change(copy);
    assert.throws(() => checkRelease(copy.root, true), /SKILL\.md changed since .* but the version is still/);
    commit(copy);
    assert.throws(() => checkRelease(copy.root, true), /SKILL\.md changed since .* but the version is still/);
    release(copy, "9.0.0");
    assert.match(checkRelease(copy.root, true), /went from .* to 9\.0\.0/);
    copy.write("plugins/atoi/skills/atoi/references/new.md", "x\n");
    assert.match(checkRelease(copy.root, true), /^3 shipped files changed/);
  });
});

test("a new file that nobody has added to git counts as a change", () => {
  withCopy((copy) => {
    branch(copy);
    copy.write("plugins/atoi/skills/atoi/references/new.md", "x\n");
    assert.throws(() => checkRelease(copy.root, true), /new\.md changed since/);
  });
});

test("a version that goes down is refused, and a change outside the package is not", () => {
  withCopy((copy) => {
    branch(copy);
    copy.write("AGENTS.md", `${copy.read("AGENTS.md")}\nOne more line.\n`);
    assert.match(checkRelease(copy.root, true), /^0 shipped files changed/);
    release(copy, "0.0.1");
    assert.throws(() => checkRelease(copy.root, true), /the version went down from .* to 0\.0\.1/);
  });
});

test("a commit on main is held against the one before it", () => {
  withCopy((copy) => {
    branch(copy);
    change(copy);
    commit(copy);
    git(copy, "update-ref", "refs/remotes/origin/main", "HEAD");
    assert.throws(() => checkRelease(copy.root, true), /SKILL\.md changed since/);
  });
});

test("without main the check says so, and in CI it fails", () => {
  withCopy((copy) => {
    assert.match(checkRelease(copy.root, false), /was not compared with main/);
    assert.throws(() => checkRelease(copy.root, true), /cannot be compared with main/);
    git(copy, "init", "--quiet", "--initial-branch=main");
    commit(copy);
    assert.throws(() => checkRelease(copy.root, true), /cannot be compared with main/);
  });
});

test("a copy with the history is compared with main as the repository itself is", () => {
  withCopy((copy) => {
    copy.linkHistory();
    assert.equal(checkRelease(copy.root), checkRelease(repoRoot));
  });
});

test("versions compare as numbers, and a pre-release comes before its release", () => {
  const rising = ["0.9.9", "0.10.0-alpha", "0.10.0-alpha.1", "0.10.0-alpha.beta", "0.10.0-beta.2", "0.10.0-beta.11", "0.10.0", "1.0.0"];
  for (const [index, one] of rising.entries()) {
    for (const [other, two] of rising.entries()) assert.equal(Math.sign(compareVersions(one, two)), Math.sign(index - other), `${one} and ${two}`);
  }
  assert.throws(() => compareVersions("1.0", "1.0.0"), /1\.0 is not a version/);
});
