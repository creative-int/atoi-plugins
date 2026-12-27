import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { atoiConfig } from "../atoi.config.ts";
import { firstDifference, packageDigest, packagePaths, readPackage, type Files } from "./package-files.ts";
import { scrubCredentials, serializeProof } from "./scrub.ts";

/** `observed` is missing in the first receipts. A claim without it was observed. */
export type Claim = { claim: string; held: boolean; observed?: boolean; evidence: string; source?: string };
export type Status = "proven" | "failed" | "inconclusive";
export type ClientResult = {
  client: string;
  status: Status | "not installed";
  clientVersion: string | null;
  commit: string | null;
  assertions: Claim[];
};
export type InstallReceipt = {
  timestamp: string;
  source: string;
  ref?: string | null;
  commit: string;
  plugin: { name: string; version: string; skills: string[] };
  packageSha256?: string;
  operator: { connected: boolean };
  results: ClientResult[];
};
export type DoorReceipt = {
  timestamp: string;
  resource: string;
  status: Status;
  held: number;
  total: number;
  checks: Claim[];
};
type Receipts = { install: InstallReceipt; door: DoorReceipt };
type Kind = keyof Receipts;

const folders: Record<Kind, string> = { install: "docs/proofs/install", door: "docs/proofs/door" };
const contradicts = (claim: Claim) => claim.observed !== false && !claim.held;
const short = (commit: string | null) => (commit ?? "unknown").slice(0, 12);

/** What a run showed: one contradicted claim makes it failed, and one that nobody saw keeps it from being proven. */
export function settle(claims: Claim[]): Status {
  if (claims.some(contradicts)) return "failed";
  return claims.length > 0 && claims.every((claim) => claim.held) ? "proven" : "inconclusive";
}

export function count(claims: Claim[]) {
  return { held: claims.filter((claim) => claim.held).length, total: claims.length };
}

/** Counts the claims that held among those that somebody saw, and apart from them the ones that nobody saw. */
export function tally(claims: Claim[]) {
  const unseen = claims.filter((claim) => claim.observed === false).length;
  return { held: count(claims).held, observed: claims.length - unseen, unseen };
}

/** Names the version of the tool that makes a receipt, by the content of its file. */
export function toolVersion(root: string, path: string) {
  return { path, sha256: createHash("sha256").update(readFileSync(join(root, path))).digest("hex") };
}

function fileName(kind: Kind, receipt: Receipts[Kind]) {
  const stamp = receipt.timestamp.replace(/[:.]/g, "-");
  return kind === "install" ? `${stamp}-${short((receipt as InstallReceipt).commit)}.json` : `${stamp}.json`;
}

/** Reads a folder's receipts, newest first. */
function readReceipts<K extends Kind>(root: string, kind: K): Array<{ file: string; receipt: Receipts[K] }> {
  const folder = join(root, folders[kind]);
  if (!existsSync(folder)) return [];
  return readdirSync(folder)
    .filter((entry) => entry.endsWith(".json"))
    .map((file) => ({ file, receipt: JSON.parse(readFileSync(join(folder, file), "utf8")) as Receipts[K] }))
    .sort((a, b) => b.receipt.timestamp.localeCompare(a.receipt.timestamp));
}

/** Writes a receipt into its folder, renders that folder's index again, and returns the receipt's path. */
export function record<K extends Kind>(root: string, kind: K, receipt: Receipts[K], redact = scrubCredentials): string {
  const path = `${folders[kind]}/${fileName(kind, receipt)}`;
  mkdirSync(join(root, folders[kind]), { recursive: true });
  writeFileSync(join(root, path), serializeProof(receipt, redact));
  writeIndex(root, kind);
  return path;
}

function writeIndex(root: string, kind: Kind) {
  writeFileSync(join(root, folders[kind], "README.md"), renderIndex(root, kind));
}

export function renderIndex(root: string, kind: Kind): string {
  return scrubCredentials(kind === "install" ? installIndex(root) : doorIndex(root));
}

const row = (cells: string[]) => `| ${cells.join(" | ")} |`;
const minute = (timestamp: string) => timestamp.replace("T", " ").slice(0, 16);

function clientCell(receipt: InstallReceipt, client: string) {
  const result = receipt.results.find((entry) => entry.client === client);
  if (!result) return "not run";
  if (result.status === "not installed") return "not installed";
  const { held, observed, unseen } = tally(result.assertions);
  const version = result.clientVersion?.match(/\d+(?:\.\d+)+\S*/)?.[0] ?? "version unknown";
  return `${result.status} ${held}/${observed}${unseen ? `, ${unseen} not observed` : ""}, ${version}`;
}

function installIndex(root: string) {
  const notes = readdirSync(join(root, folders.install))
    .filter((entry) => entry.endsWith(".md") && entry !== "README.md")
    .sort()
    .reverse();
  return [
    "# Install proofs",
    "",
    "Each row is one run of `pnpm proof:install`. A run clones the repository, installs the plugin into each client, and writes down every command, its exit code, and each claim with its evidence. The last cell links that receipt.",
    "",
    "- **proven**: every claim held.",
    "- **failed**: the run saw something that contradicts a claim.",
    "- **inconclusive**: nothing contradicts a claim, but at least one could not be observed.",
    "- **not installed**: the client was not on the machine, so the run says nothing about it.",
    "",
    "The numbers are the claims that held, out of those that were observed. Claims that were not observed are counted beside them.",
    "",
    "The run of 2026-12-27 09:35 says failed for Codex: the client left during the handshake, before it asked for the tools.",
    "",
    "From the run of 2026-12-27 10:08 on, Codex was told to wait up to 60 seconds for the bridge. That is longer than it waits by itself, so proven does not say that the bridge is fast enough for Codex without that setting.",
    "",
    "Receipts from 2026-12-24 on also show three things: the client holds the same files as the recorded commit, it ran in a home folder of its own, and it started `atoi mcp serve`. Unless the row says that the run was signed in, a stand-in for `atoi` answered the client. Older receipts compared the version, not the files.",
    "",
    "A proven run does not say that the head of a `SKILL.md` is well formed. On 2026-12-24 Claude Code 2.1.358 and Codex 0.180.0 both loaded a skill whose head was not valid YAML. `pnpm verify` is the check for that.",
    "",
    "Before a receipt is written, `tooling/scrub.ts` takes out credentials, and the run takes out email addresses, session ids and the paths of the machine. Words such as `<redacted>`, `<email>`, `<id>`, `<home>` and `<run>` stand where they were.",
    "",
    row(["Run (UTC)", "Version", "Commit", "Source", "Claude Code", "Codex", "Cursor", "Signed in", "Receipt"]),
    row(Array(9).fill("---")),
    ...readReceipts(root, "install").map(({ file, receipt }) =>
      row([
        minute(receipt.timestamp),
        receipt.plugin.version,
        `\`${short(receipt.commit).slice(0, 7)}\``,
        receipt.ref ? `${receipt.source}@${receipt.ref}` : receipt.source,
        ...["claude-code", "codex", "cursor"].map((client) => clientCell(receipt, client)),
        receipt.operator.connected ? "yes" : "no",
        `[json](${file})`,
      ]),
    ),
    ...(notes.length > 0 ? ["", "## Notes", "", ...notes.map((note) => `- [${note.replace(/\.md$/, "")}](${note})`)] : []),
    "",
    "Not shown by these runs: an agent that uses an Atoi tool in a session, and any hosted client (ChatGPT, Claude.ai).",
    "",
  ].join("\n");
}

function doorIndex(root: string) {
  const receipts = readReceipts(root, "door");
  const newest = receipts[0]?.receipt;
  return [
    "# Hosted connection proofs",
    "",
    "A hosted client, such as Claude.ai or ChatGPT, would reach Atoi's tools at a web address, without the `atoi` program. Each row is one run of `pnpm proof:door` against that address. A run asks for what a client reads before anyone signs in, and checks each answer. It uses no credential.",
    "",
    ...(newest ? [`The newest run, on ${newest.timestamp.slice(0, 10)}, is ${newest.status}. It covers discovery only: a real client signing in has not been shown here.`, ""] : []),
    "A proven row does not move the plugin to this address. The plugin stays on the local bridge until the owner decides to switch, and `pnpm verify` then also asks for a proven receipt.",
    "",
    "Each claim names the public document it rests on, or one of the dated decisions in [DECISIONS.md](DECISIONS.md). Receipts from before 2026-12-24 name a page that was not public. They stay as they were recorded, and DECISIONS.md states the decisions those claims rest on.",
    "",
    "Before a receipt is written, `tooling/scrub.ts` takes out credentials. The checks read the answer as it came.",
    "",
    row(["Run (UTC)", "Address", "Status", "Held", "Receipt"]),
    row(Array(5).fill("---")),
    ...receipts.map(({ file, receipt }) =>
      row([minute(receipt.timestamp), `\`${receipt.resource}\``, receipt.status, `${receipt.held}/${receipt.total}`, `[json](${file})`]),
    ),
    "",
  ].join("\n");
}

/** Finds every receipt that disagrees with its own claims, and every index that disagrees with its receipts. */
export function checkReceipts(root: string): string[] {
  return (Object.keys(folders) as Kind[]).flatMap((kind) => {
    const folder = join(root, folders[kind]);
    if (!existsSync(folder)) return [`${folders[kind]} is not there. Restore it: the receipts are the evidence for what the documents claim.`];
    const unreadable = readdirSync(folder)
      .filter((entry) => entry.endsWith(".json"))
      .filter((entry) => {
        try {
          return typeof JSON.parse(readFileSync(join(folder, entry), "utf8")).timestamp !== "string";
        } catch {
          return true;
        }
      });
    if (unreadable.length > 0) {
      return unreadable.map((entry) => `${folders[kind]}/${entry} is not readable as JSON with a timestamp. Restore the recorded file.`);
    }
    const receipts = readReceipts(root, kind);
    return [
      ...receipts.flatMap(({ file, receipt }) => {
        const path = `${folders[kind]}/${file}`;
        const name = fileName(kind, receipt);
        return [
          ...(file === name ? [] : [`${path} should be named ${name} for the time and commit it holds.`]),
          ...(kind === "install" ? installProblems(path, receipt as InstallReceipt) : doorProblems(path, receipt as DoorReceipt)),
        ];
      }),
      ...indexProblems(root, kind),
    ];
  });
}

function claimProblems(subject: string, status: string, claims: Claim[]) {
  const unseen = claims.some((claim) => claim.held && claim.observed === false);
  const settled = settle(claims);
  return [
    ...(unseen ? [`${subject} holds a claim that held without being observed.`] : []),
    ...(status === settled
      ? []
      : [`${subject} says ${status}, but ${claims.length === 0 ? "it holds no claims" : `its claims say ${settled}`}.`]),
  ];
}

function installProblems(path: string, receipt: InstallReceipt) {
  if (receipt.results.length === 0) return [`${path} holds no client.`];
  return receipt.results.flatMap((result) => {
    const subject = `${result.client} in ${path}`;
    if (result.status === "not installed") {
      return result.assertions.length === 0 ? [] : [`${subject} says not installed, but it holds claims.`];
    }
    return [
      ...claimProblems(subject, result.status, result.assertions),
      ...(result.status === "proven" && result.commit !== receipt.commit
        ? [`${subject} is proven at ${short(result.commit)}, but the receipt is for ${short(receipt.commit)}.`]
        : []),
    ];
  });
}

function doorProblems(path: string, receipt: DoorReceipt) {
  const { held, total } = count(receipt.checks);
  return [
    ...claimProblems(path, receipt.status, receipt.checks),
    ...(receipt.held === held && receipt.total === total
      ? []
      : [`${path} says ${receipt.held}/${receipt.total}, but its claims say ${held}/${total}.`]),
  ];
}

function indexProblems(root: string, kind: Kind) {
  const path = `${folders[kind]}/README.md`;
  const written = existsSync(join(root, path)) ? readFileSync(join(root, path), "utf8") : "";
  const lost = [...written.matchAll(/\[json\]\(([^)]+)\)/g)]
    .map(([, file]) => file)
    .filter((file) => !existsSync(join(root, folders[kind], file)));
  if (lost.length > 0) return lost.map((file) => `${path} links ${file}, which is not there. Restore the receipt.`);
  const rendered = renderIndex(root, kind);
  if (written === rendered) return [];
  const [lines, expected] = [written.split("\n"), rendered.split("\n")];
  const line = expected.findIndex((text, index) => text !== lines[index]);
  return [
    `${path}, line ${(line < 0 ? expected.length : line) + 1}, does not say what the receipts say. Run \`node tooling/receipts.ts\` to write the index again.`,
  ];
}

/** Says whether the newest install receipt is about the files in this checkout. `null` means that it cannot be told. */
export function coverage(root: string): { covered: boolean | null; line: string } {
  const { version } = JSON.parse(readFileSync(join(root, atoiConfig.plugin.dir, "plugin.json"), "utf8"));
  const uncovered = `Version ${version} is not covered by an install receipt.`;
  const newest = readReceipts(root, "install")[0];
  if (!newest) return { covered: false, line: `${uncovered} There is none yet.` };
  const { file, receipt } = newest;
  if (receipt.plugin.version !== version) {
    return { covered: false, line: `${uncovered} The newest one, ${file}, is for ${receipt.plugin.version}.` };
  }
  const recorded = receipt.packageSha256 ? null : packageAtCommit(root, receipt.commit);
  if (!receipt.packageSha256 && !recorded) {
    return {
      covered: null,
      line: `It is unknown whether version ${version} is covered by an install receipt. The newest one, ${file}, has no package digest, and git does not have its commit ${short(receipt.commit)}.`,
    };
  }
  const difference = recorded
    ? firstDifference(recorded, readPackage(root))
    : receipt.packageSha256 !== packageDigest(root) && "the package digest differs";
  if (difference) {
    return { covered: false, line: `${uncovered} The newest one, ${file}, was recorded for other files of the same version: ${difference}.` };
  }
  const results = receipt.results.map((result) => `${result.client} ${result.status}`).join(", ");
  return { covered: true, line: `Version ${version} is covered by the install receipt ${file}: ${results}.` };
}

/** Reads the files that shipped at a commit, or returns null when git does not have it. */
function packageAtCommit(root: string, commit: string): Files | null {
  const git = (...args: string[]) => spawnSync("git", ["-C", root, ...args], { maxBuffer: 64 * 1024 * 1024 });
  const listed = git("ls-tree", "-r", "-z", "--name-only", commit, "--", ...packagePaths);
  if (listed.status !== 0) return null;
  const paths = listed.stdout.toString("utf8").split("\0").filter(Boolean);
  return new Map(paths.map((path) => [path, git("show", `${commit}:${path}`).stdout]));
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const root = join(dirname(fileURLToPath(import.meta.url)), "..");
  for (const kind of Object.keys(folders) as Kind[]) writeIndex(root, kind);
  console.log("Wrote both proof indexes again.");
}
