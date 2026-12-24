import { parse } from "yaml";

import { lineOf, readText, refuse, repoFiles } from "./files.ts";

/** Machines that GitHub provides and throws away after each job. */
const HOSTED = /^(ubuntu|macos|windows)-(latest|\d+(\.\d+)?)$/;

type Step = { uses?: string; with?: Record<string, unknown> };
type Job = { "runs-on"?: unknown; uses?: string; "timeout-minutes"?: number; permissions?: unknown; steps?: Step[] };
type Workflow = { on?: string | string[] | Record<string, unknown>; permissions?: unknown; jobs?: Record<string, Job> };

/**
 * Anyone can open a pull request against a public repository, and its code runs in these
 * jobs. So they run on GitHub's own machines, can only read, and use actions that cannot change.
 */
export function checkWorkflows(root: string): string {
  const files = repoFiles(root).filter((path) => /^\.github\/.*\.ya?ml$/.test(path) && !/dependabot\.ya?ml$/.test(path));
  if (files.length === 0) refuse(".github/workflows holds no workflow, so nothing checks a pull request");
  for (const path of files) {
    const text = readText(root, path);
    const workflow = parse(text) as Workflow & { runs?: { steps?: Step[] } };
    const fail = (message: string) => refuse(`${path}: ${message}`);
    const triggers = typeof workflow.on === "string" ? [workflow.on] : Array.isArray(workflow.on) ? workflow.on : Object.keys(workflow.on ?? {});
    if (triggers.includes("pull_request_target")) fail("pull_request_target would run a stranger's code with this repository's rights");
    if (workflow.jobs && JSON.stringify(workflow.permissions) !== '{"contents":"read"}') fail("the workflow must set `permissions` to `contents: read` and nothing more");
    for (const [name, job] of Object.entries(workflow.jobs ?? {})) {
      if (job.permissions !== undefined) fail(`the job ${name} sets its own permissions`);
      if (job.uses) fail(`the job ${name} calls another workflow, whose runner nobody here can check`);
      if (typeof job["runs-on"] !== "string" || !HOSTED.test(job["runs-on"])) {
        fail(`the job ${name} runs on ${JSON.stringify(job["runs-on"])}, which is not the name of a GitHub-hosted runner such as ubuntu-latest`);
      }
      if (!(Number(job["timeout-minutes"]) <= 30)) fail(`the job ${name} needs a \`timeout-minutes\` of at most 30`);
    }
    const steps = [...Object.values(workflow.jobs ?? {}).flatMap((job) => job.steps ?? []), ...(workflow.runs?.steps ?? [])];
    for (const { uses, with: options } of steps) {
      if (!uses || uses.startsWith("./")) continue;
      if (!/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(uses)) fail(`${uses} is a moving action tag. Name the full commit, with the version in a comment`);
      if (uses.startsWith("actions/checkout@") && options?.["persist-credentials"] !== false) fail("actions/checkout must set `persist-credentials: false`");
    }
    for (const match of text.matchAll(/^.*\buses: *([^\s#]+@[0-9a-f]{40})(?! +# v\d)/gm)) refuse(`${path}:${lineOf(text, match.index)} needs the version of ${match[1]} in a comment`);
  }
  return `${files.length} workflow(s) run on GitHub's own machines, with read access and pinned actions`;
}
