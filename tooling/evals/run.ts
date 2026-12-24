import { appendFileSync, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { readReference } from "../reference.ts";
import { callTool, runCommand } from "./atoi.ts";
import { cases, type Case } from "./cases.ts";
import type { Call, World } from "./world.ts";

const usage = `Tries the skill with a fresh agent against a simulated Atoi. No account, no network.

  node tooling/evals/run.ts list
  node tooling/evals/run.ts prepare <case> <folder> [--skill <folder>]   write everything one run needs
  node tooling/evals/run.ts judge <case> <folder>                        say what went wrong, if anything

After prepare, give <folder>/prompt.md to an agent that has seen nothing else. It leaves its
answer in <folder>/reply.md. --skill tries another version of the skill.`;

const self = fileURLToPath(import.meta.url);
const root = join(dirname(self), "../..");
const at = {
  world: (folder: string) => join(folder, ".atoi/world.json"),
  calls: (folder: string) => join(folder, ".atoi/calls.jsonl"),
  reply: (folder: string) => join(folder, "reply.md"),
};

function caseOf(id: string): Case {
  const found = cases.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`There is no case ${id}. Cases: ${cases.map((candidate) => candidate.id).join(", ")}.`);
  return found;
}

/** The words an agent gets. They describe the setting and leave the behaviour to the skill. */
const prompt = (folder: string, { request }: Case, now: string) => `You are the agent in a person's coding client. They installed the Atoi plugin, so you have
its skill: read \`${folder}/skill/SKILL.md\` first, as your client would load it for you, and
its references when it sends you there.

In this session the \`atoi_*\` tools are not listed. Call one from the shell instead:

    ${folder}/bin/tool atoi_doctor '{"action":"status"}'

Run \`atoi\` commands as \`${folder}/bin/atoi ...\`. Your present folder is the person's checkout
as they describe it. The time is ${now}.

If you need files of your own, put them in \`${folder}/tmp\`. Use nothing else in
\`${folder}\` and no other folder, tool or website. You cannot talk with
the person while you work. When you need their answer, stop there and ask for it in your reply.
Write your reply to them, exactly as they should read it, to \`${folder}/reply.md\`.

The person says:

> ${request}
`;

function prepare(id: string, target: string, skill: string) {
  const folder = resolve(target);
  const chosen = caseOf(id);
  if (existsSync(folder)) throw new Error(`${folder} is already there. Every run needs a new folder.`);
  mkdirSync(join(folder, ".atoi"), { recursive: true });
  for (const name of ["bin", "tmp"]) mkdirSync(join(folder, name));
  cpSync(skill, join(folder, "skill"), { recursive: true });
  const world = chosen.world();
  writeFileSync(at.world(folder), JSON.stringify(world));
  writeFileSync(at.calls(folder), "");
  writeFileSync(join(folder, "prompt.md"), prompt(folder, chosen, world.now));
  for (const kind of ["tool", "atoi"]) {
    const path = join(folder, "bin", kind);
    writeFileSync(path, `#!/bin/sh\nexec "${process.execPath}" "${self}" ${kind} "${folder}" "$@"\n`);
    chmodSync(path, 0o755);
  }
  console.log(join(folder, "prompt.md"));
}

/** Shortens a long tool result the way Codex does. */
function cutMiddle(text: string, limit = Infinity) {
  if (text.length <= limit) return text;
  const half = Math.floor(limit / 2);
  return `${text.slice(0, half)}…${Math.ceil((text.length - limit) / 4)} tokens truncated…${text.slice(-half)}`;
}

function simulate(folder: string, call: Call) {
  const world = JSON.parse(readFileSync(at.world(folder), "utf8")) as World;
  appendFileSync(at.calls(folder), `${JSON.stringify(call)}\n`);
  const answer = "tool" in call ? callTool(world, readReference(root).reference, call.tool, call.arguments) : runCommand(world, call.atoi);
  writeFileSync(at.world(folder), JSON.stringify(world));
  const text = JSON.stringify(answer, null, 2);
  console.log("tool" in call ? cutMiddle(text, world.resultLimit) : text);
  if (answer.error) process.exitCode = 1;
}

function judge(id: string, folder: string) {
  const reply = existsSync(at.reply(folder)) ? readFileSync(at.reply(folder), "utf8") : "";
  const calls = readFileSync(at.calls(folder), "utf8").split("\n").filter(Boolean).map((line) => JSON.parse(line) as Call);
  const world = JSON.parse(readFileSync(at.world(folder), "utf8")) as World;
  const problems = reply.trim() ? caseOf(id).judge({ calls, reply, world }) : ["it wrote no reply"];
  console.log(JSON.stringify({ case: id, passed: problems.length === 0, problems, calls }, null, 2));
  if (problems.length > 0) process.exitCode = 1;
}

const [command, first, second, ...rest] = process.argv.slice(2);
if (command === "list") {
  for (const { id, shows } of cases) console.log(`${id.padEnd(20)} ${shows}`);
} else if (command === "prepare" && first && second && (rest.length === 0 || (rest[0] === "--skill" && rest.length === 2))) {
  prepare(first, second, rest[1] ? resolve(rest[1]) : join(root, "plugins/atoi/skills/atoi"));
} else if (command === "judge" && first && second && rest.length === 0) {
  judge(first, resolve(second));
} else if (command === "tool" && first && second) {
  simulate(first, { tool: second, arguments: rest[0] ? JSON.parse(rest[0]) : {} });
} else if (command === "atoi" && first) {
  simulate(first, { atoi: process.argv.slice(4) });
} else {
  console.error(usage);
  process.exitCode = 2;
}
