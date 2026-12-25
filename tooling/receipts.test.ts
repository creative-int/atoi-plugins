import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { atoiConfig } from "../atoi.config.ts";
import { packageDigest } from "./package-files.ts";
import { repoRoot, withCopy, type Copy } from "./plant.ts";
import { checkReceipts, coverage, record, renderIndex, settle, type InstallReceipt } from "./receipts.ts";

const installFolder = "docs/proofs/install";
const doorFolder = "docs/proofs/door";
const newestInstall = `${installFolder}/2026-09-16T18-43-26-451Z-0ccfa4a99bbe.json`;
const newestDoor = `${doorFolder}/2026-09-22T04-36-54-482Z.json`;

const held = { claim: "a", held: true, observed: true, evidence: "" };
const contradicted = { claim: "b", held: false, observed: true, evidence: "" };
const unseen = { claim: "c", held: false, observed: false, evidence: "" };

function edit(copy: Copy, path: string, change: (receipt: any) => void) {
  const receipt = JSON.parse(copy.read(path));
  change(receipt);
  copy.write(path, `${JSON.stringify(receipt, null, 2)}\n`);
}

/** Writes both indexes again, so that only the receipt itself can give a plant away. */
function indexAgain(copy: Copy) {
  const written = copy.run("tooling/receipts.ts");
  assert.equal(written.code, 0, written.output);
}

test("one contradicted claim makes a run failed, whatever else held or was not observed", () => {
  assert.equal(settle([held, held]), "proven");
  assert.equal(settle([held, contradicted]), "failed");
  assert.equal(settle([contradicted, unseen]), "failed");
  assert.equal(settle([held, unseen]), "inconclusive");
  assert.equal(settle([]), "inconclusive");
});

test("a claim from before `observed` was recorded counts as observed", () => {
  assert.equal(settle([{ claim: "old", held: false, evidence: "" }]), "failed");
  assert.equal(settle([{ claim: "old", held: true, evidence: "" }]), "proven");
});

test("the committed receipts and their indexes agree", () => {
  assert.deepEqual(checkReceipts(repoRoot), []);
});

const plants: Array<[title: string, plant: (copy: Copy) => void, message: RegExp]> = [
  [
    "an edited index cell",
    (copy) => copy.replace(`${installFolder}/README.md`, "failed 3/5", "proven 5/5"),
    /docs\/proofs\/install\/README\.md, line \d+, does not say what the receipts say/,
  ],
  [
    "a receipt relabelled from failed to proven",
    (copy) => {
      edit(copy, `${doorFolder}/2026-09-16T20-55-58-518Z.json`, (receipt) => {
        receipt.status = "proven";
      });
      indexAgain(copy);
    },
    /2026-09-16T20-55-58-518Z\.json says proven, but its claims say failed/,
  ],
  [
    "an empty receipt that says proven",
    (copy) => {
      edit(copy, newestDoor, (receipt) => Object.assign(receipt, { checks: [], held: 0, total: 0 }));
      indexAgain(copy);
    },
    /2026-09-22T04-36-54-482Z\.json says proven, but it holds no claims/,
  ],
  [
    "a row whose receipt is missing",
    (copy) => copy.remove(newestInstall),
    /docs\/proofs\/install\/README\.md links 2026-09-16T18-43-26-451Z-0ccfa4a99bbe\.json, which is not there/,
  ],
];

for (const [title, plant, message] of plants) {
  test(`verify refuses a receipt folder with ${title}`, () => {
    withCopy((copy) => {
      copy.linkHistory();
      plant(copy);
      const smoke = copy.run("tooling/smoke.ts");
      assert.notEqual(smoke.code, 0, `nothing noticed ${title}`);
      assert.match(smoke.output, message);
    });
  });
}

const alterations: Array<[title: string, path: string, change: (receipt: any) => void, message: RegExp]> = [
  ["counts that differ from its claims", newestDoor, (r) => { r.held = 18; }, /says 18\/19, but its claims say 19\/19/],
  ["one client relabelled", newestInstall, (r) => { r.results[0].assertions[0].held = false; }, /claude-code in .* says proven, but its claims say failed/],
  ["a client that is proven by nothing", newestInstall, (r) => { r.results[1].assertions = []; }, /codex in .* says proven, but it holds no claims/],
  ["no client at all", newestInstall, (r) => { r.results = []; }, /holds no client/],
  ["a claim that held unseen", newestInstall, (r) => { r.results[2].assertions[0].observed = false; r.results[2].status = "inconclusive"; }, /cursor in .* holds a claim that held without being observed/],
  ["a client proven at another commit", newestInstall, (r) => { r.results[0].commit = "f".repeat(40); }, /claude-code in .* is proven at ffffffffffff, but the receipt is for 0ccfa4a99bbe/],
  ["claims for a client that was not installed", newestInstall, (r) => { r.results[2].status = "not installed"; }, /cursor in .* says not installed, but it holds claims/],
  ["another time than its name", newestInstall, (r) => { r.timestamp = "2026-12-16T18:43:26.451Z"; }, /should be named 2026-12-16T18-43-26-451Z-0ccfa4a99bbe\.json/],
];

for (const [title, path, change, message] of alterations) {
  test(`a receipt with ${title} is refused`, () => {
    withProofs((root) => {
      const receipt = JSON.parse(readFileSync(join(root, path), "utf8"));
      change(receipt);
      writeFileSync(join(root, path), JSON.stringify(receipt));
      assert.match(checkReceipts(root).join("\n"), message);
    });
  });
}

test("a receipt that is not JSON is named, not thrown", () => {
  withProofs((root) => {
    writeFileSync(join(root, newestInstall), "{");
    assert.match(checkReceipts(root).join("\n"), /0ccfa4a99bbe\.json is not readable as JSON/);
  });
});

test("a recorded receipt is redacted, and the index gets its row", () => {
  withProofs((root) => {
    const secret = ["atoi", "oauth", "a1".repeat(32)].join("_");
    const file = record(root, "install", receiptFor({ evidence: `kept ${secret} /somewhere/private` }), (text) =>
      text.replaceAll(secret, "<redacted>").replaceAll("/somewhere/private", "<run>"),
    );
    assert.equal(file, `${installFolder}/2027-01-02T03-04-05-678Z-aaaaaaaaaaaa.json`);
    const written = readFileSync(join(root, file), "utf8");
    assert.match(written, /kept <redacted> <run>/);
    const index = readFileSync(join(root, installFolder, "README.md"), "utf8");
    assert.equal(index, renderIndex(root, "install"));
    assert.match(index, /\| 2027-01-02 03:04 \| 9\.9\.9 \| `aaaaaaa` \| github:owner\/name@try-it \| proven 1\/1, 2\.1\.358 \| not installed \| not run \| no \|/);
    assert.deepEqual(checkReceipts(root), []);
  });
});

test("the version is not covered when the newest receipt is for an older one, and the line names both", () => {
  withPackage((root) => {
    record(root, "install", receiptFor({ version: "0.0.1", digest: packageDigest(root) }));
    const { covered, line } = coverage(root);
    assert.equal(covered, false);
    assert.match(line, new RegExp(`Version ${atoiConfig.plugin.version.replaceAll(".", "\\.")} is not covered by an install receipt`));
    assert.match(line, /2027-01-02T03-04-05-678Z-aaaaaaaaaaaa\.json, is for 0\.0\.1/);
  });
});

test("the version is not covered when a shipped file changed after the receipt", () => {
  withPackage((root) => {
    record(root, "install", receiptFor({ digest: packageDigest(root) }));
    assert.equal(coverage(root).covered, true);
    assert.match(coverage(root).line, /is covered by .*: claude-code proven, codex not installed\./);
    writeFileSync(join(root, ".agents/plugins/marketplace.json"), "{}");
    assert.equal(coverage(root).covered, false);
    assert.match(coverage(root).line, /not covered .* other files of the same version/);
  });
});

test("a receipt without a digest is compared with its commit, and an unknown commit is called unknown", () => {
  withPackage((root) => {
    record(root, "install", receiptFor({}));
    assert.equal(coverage(root).covered, null);
    assert.match(coverage(root).line, /unknown/);

    const git = (...args: string[]) => execFileSync("git", ["-C", root, ...args], { encoding: "utf8" });
    git("init", "--quiet");
    git("add", ".");
    git("-c", "user.name=t", "-c", "user.email=t@example.invalid", "-c", "commit.gpgsign=false", "commit", "--quiet", "-m", "t");
    record(root, "install", receiptFor({ commit: git("rev-parse", "HEAD").trim(), timestamp: "2027-02-02T03:04:05.678Z" }));
    assert.equal(coverage(root).covered, true);
    writeFileSync(join(root, atoiConfig.plugin.dir, "extra.txt"), "x");
    assert.equal(coverage(root).covered, false);
    assert.match(coverage(root).line, /plugins\/atoi\/extra\.txt is extra/);
  });
});

test("verify prints whether the newest receipt covers the package, and does not fail for it", () => {
  withCopy((copy) => {
    for (const file of readdirSync(join(copy.root, installFolder)).filter((name) => name > "2026-09-17")) {
      copy.remove(`${installFolder}/${file}`);
    }
    indexAgain(copy);
    copy.linkHistory();
    const smoke = copy.run("tooling/smoke.ts");
    assert.equal(smoke.code, 0, smoke.output);
    assert.match(smoke.output, new RegExp(`Version ${atoiConfig.plugin.version.replaceAll(".", "\\.")} is not covered`));
  });
});

type Shape = { version?: string; digest?: string; evidence?: string; commit?: string; timestamp?: string };

function receiptFor(shape: Shape): InstallReceipt {
  const commit = shape.commit ?? "a".repeat(40);
  return {
    timestamp: shape.timestamp ?? "2027-01-02T03:04:05.678Z",
    source: "github:owner/name",
    ref: "try-it",
    commit,
    plugin: { name: "atoi", version: shape.version ?? (shape.evidence ? "9.9.9" : atoiConfig.plugin.version), skills: ["atoi"] },
    ...(shape.digest ? { packageSha256: shape.digest } : {}),
    operator: { connected: false },
    results: [
      {
        client: "claude-code",
        status: "proven",
        clientVersion: "2.1.358 (Claude Code)",
        commit,
        assertions: [{ ...held, evidence: shape.evidence ?? "" }],
      },
      { client: "codex", status: "not installed", clientVersion: null, commit: null, assertions: [] },
    ],
  };
}

/** A folder that holds only the committed proofs. */
function withProofs(use: (root: string) => void) {
  const root = mkdtempSync(join(tmpdir(), "atoi-plugins-proofs-"));
  try {
    cpSync(join(repoRoot, "docs/proofs"), join(root, "docs/proofs"), { recursive: true });
    use(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/** The same, with the files that ship beside them. */
function withPackage(use: (root: string) => void) {
  withProofs((root) => {
    for (const path of [atoiConfig.plugin.dir, ".claude-plugin", ".agents", ".cursor-plugin"]) {
      cpSync(join(repoRoot, path), join(root, path), { recursive: true });
    }
    use(root);
  });
}
