import { lstatSync, readFileSync, readlinkSync } from "node:fs";
import { join } from "node:path";

import { containsCredentials, scrubCredentials } from "../scrub.ts";
import { lineOf, refuse, repoFiles } from "./files.ts";

/** A folder on somebody's computer, however it is written. `/home/user/` and `/Users/you/` say nothing about anyone. */
const HOME = /(?:\/Users\/|\/home\/|[A-Z]:\\+Users\\+)(?!you\b|name\b|user\/project)[\w.<-]+|~\/(?:Developer|Documents|Desktop|Projects|Code|\.agents|\.claude(?!\/settings\.json)|\.codex(?!\/config\.toml))\b/;
const SCRATCH = /\/(?:private\/)?(?:tmp|var\/folders)\/[\w.-]*(?:claude|scratch|session)[\w./-]*/i;
const MAC_SCRATCH = /\/private\/(?:tmp|var)\/\w/;
const NETWORK = /\b(?:10(?:\.\d{1,3}){3}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2})\b|\b[\w-]+\.local\b(?!\.\w)/;
const DEPLOYMENT = /\b[\w-]+\.convex\.(?:site|cloud)\b/;

/** Files that may hold one of these, each with its reason. */
const EXCEPTIONS: { path: RegExp; finds: "home path" | "credential"; why: string }[] = [
  { path: /^docs\/proofs\/door\/2026-09-(16|21|22)T[\d-]+Z\.json$/, finds: "home path", why: "old receipts stay as they were written; newer ones cite a public page" },
  { path: /^tooling\/([\w-]+\/)*[\w-]+\.test\.ts$/, finds: "credential", why: "tests plant made-up credentials" },
];

/** The tests scan the repository many times, and nearly every file is the same each time. */
const scanned = new Map<string, boolean>();
function holdsCredential(text: string): boolean {
  const known = scanned.get(text) ?? containsCredentials(text);
  scanned.set(text, known);
  return known;
}

/** Looks at every file of this public repository for what must not be public. */
export function checkPrivate(root: string): string {
  const files = repoFiles(root);
  const problems: string[] = [];
  const excepted: string[] = [];
  for (const path of files) {
    const name = scrubCredentials(path);
    const full = join(root, path);
    const text = lstatSync(full).isSymbolicLink() ? readlinkSync(full) : readFileSync(full, "utf8");
    if (text.includes("\0")) continue;
    const allowed = (finds: string) => EXCEPTIONS.some((exception) => exception.finds === finds && exception.path.test(path));
    const find = (pattern: RegExp, message: string) => {
      const match = pattern.exec(text);
      if (match) problems.push(`${name}:${lineOf(text, match.index)} ${message}`);
    };
    if (allowed("home path") && HOME.test(text)) excepted.push(path);
    if (!allowed("home path") && path !== "tooling/checks/private.ts") {
      find(HOME, "contains a private path from somebody's computer");
      find(SCRATCH, "contains a private path to a scratch folder");
      find(MAC_SCRATCH, "contains a private path to a scratch folder");
      find(NETWORK, "names a machine in a private network");
    }
    find(DEPLOYMENT, "names a raw deployment host");
    find(/\[(?:TODO)\b/, "contains a placeholder that was never filled in");
    if (!allowed("credential") && holdsCredential(text)) problems.push(`${name} contains a credential, or something shaped like one`);
  }
  if (problems.length > 0) refuse(problems.join("\n"));
  const old = excepted.length > 0 ? `, except the private address that old receipts cite: ${excepted.join(", ")}` : "";
  return `${files.length} files hold no private path, deployment host, credential or placeholder${old}`;
}
