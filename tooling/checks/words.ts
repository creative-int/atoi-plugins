import { CLI_PATH, type CliCommands } from "../cli.ts";
import { actionsOf, NOTES_PATH, readNotes, readReference, type ReferenceArgument, type ReferenceTool } from "../reference.ts";
import { filesUnder, lineOf, readJson, readText, refuse } from "./files.ts";

/** The states a Task can have. */
const TASK_STATES = ["queued", "running", "needs-you", "done", "failed"];

/**
 * Words the skill may put in code marks although the reference has no such tool, action,
 * argument or value. Each was seen in an answer from Atoi or its CLI. Add one only with that.
 */
const RESULT_WORDS = new Set([
  ...TASK_STATES,
  // in an answer from a tool
  "asks", "blockers", "conflict", "decisions", "nextRunAt", "placementRequired", "precondition", "result.cancellation", "riskLevel",
  // states of a change set, an action and a send
  "completed", "prepared", "stopped", "unavailable", "unverified", "verified",
  // error codes
  "forbidden", "in_progress", "internal_error", "invalid_request", "not_enabled", "not_found", "payment_required", "rate_limited", "unauthenticated",
  // in an answer from the CLI
  "atoi: command not found", "connected", "data", "data.identity", "data.status", "disconnected", "invalid", "localApply", "unreachable",
  // values and forms that an argument's description names
  "account", "apply:<fingerprint>", "atoi/", "attachments", "chats", "draft-pr:<fingerprint>", "links", "messages", "outputs", "projects", "tasks", "true", "workspace:<id>", "workspace:project:",
  // names
  "atoi", "atoi_*",
]);

/** npm packages that a command here may install or run. Each was checked on the public registry. */
const PUBLIC_PACKAGES = new Set(["skills"]);

/** The one command that installs the Atoi CLI from a script. Atoi's own site has to serve it. */
const INSTALLER = "curl -fsSL https://atoi.app/install.sh | bash";

/** Sentences that promised more than Atoi does, and were taken out. This knows those sentences and no other way to say them. */
const RETIRED_PROMISES = [
  /same approval card/i,
  /every ?(thing|action)?[^.]{0,20} leaves (a|an|its)? ?receipt/i,
  /receipts? for every/i,
  /nothing (you do|it does) is hidden/i,
  /never without your/i,
  /exactly the authority/i,
  /(always|every time) asks? (you )?(first|before)/i,
];

const NUMBERS = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty".split(" ");

type Page = { path: string; text: string };
type Known = { tools: Map<string, ReferenceTool>; names: Set<string>; cli: CliCommands };

const fieldsOf = (argument: ReferenceArgument) => [...(argument.fields ?? []), ...(argument.items?.fields ?? [])];
const flatten = (argument: ReferenceArgument): ReferenceArgument[] => [argument, ...fieldsOf(argument).flatMap(flatten)];
const argumentsOf = (tool: ReferenceTool) => tool.arguments.flatMap(flatten);

/** Reads the arguments of an example call and says what Atoi would refuse. */
function problemsInCall(tool: ReferenceTool, call: Record<string, unknown>): string[] {
  const check = (declared: ReferenceArgument[], given: Record<string, unknown>, at: string): string[] => [
    ...declared.filter(({ name, required }) => required && !(name in given)).map(({ name }) => `leaves out ${at}${name}`),
    ...Object.entries(given).flatMap(([name, value]) => {
      const argument = declared.find((candidate) => candidate.name === name);
      if (!argument) return [`gives ${at}${name}, an argument the tool does not declare`];
      if (argument.enum && !argument.enum.includes(value as string)) return [`gives ${at}${name} the value ${JSON.stringify(value)}`];
      const inner = Array.isArray(value) ? value : [value];
      return fieldsOf(argument).length > 0 ? inner.flatMap((item) => check(fieldsOf(argument), item as Record<string, unknown>, `${at}${name}.`)) : [];
    }),
  ];
  return check(tool.arguments, call, "");
}

/** Says what is wrong with an `atoi ...` command, or nothing. */
function problemInCommand(command: string, { topics, confirmed, avoid }: CliCommands): string | undefined {
  const words = command.trim().split(/\s+/).slice(1);
  if (words[0] === "<topic>" || words[0]?.startsWith("--version")) return;
  const [topic, verb] = words;
  if (!topics[topic]) return `the Atoi CLI has no command ${topic}`;
  const verbs = Object.keys(topics[topic]);
  const named = verb && !/^[-<[]/.test(verb) ? verb : undefined;
  if (verbs.length > 0 && !named) return;
  if (named && verbs.length > 0 && !verbs.includes(named)) return `atoi ${topic} has no ${named}`;
  if (avoid.includes(`${topic} ${named}`)) return "that command does not work in the CLI people can install";
  const known = [...((named && topics[topic][named]) || []), ...(confirmed[`${topic} ${named}`] ?? []), "--json", "--help"];
  const unknown = (command.match(/--[a-z][a-z-]*/g) ?? []).find((option) => !known.includes(option));
  if (unknown) return `nobody has confirmed that atoi ${topic} ${named ?? ""} takes ${unknown}`;
}

/** Checks what holds for every page, whoever reads it. */
function checkPage({ path, text }: Page, { tools, cli }: Known) {
  const fail = (index: number, message: string) => refuse(`${path}:${lineOf(text, index)} ${message}`);
  for (const match of text.matchAll(/\batoi_[a-z]+(?:_[a-z]+)*\b/g)) {
    if (!tools.has(match[0])) fail(match.index, `names ${match[0]}, which Atoi does not ship`);
  }
  for (const match of text.matchAll(/`(atoi_[a-z_]+)`(?:(?:'s|,)?\s+(?:with\s+)?|\s*\|\s*)`([^`]+)`/g)) {
    const tool = tools.get(match[1])!;
    if (match[2].startsWith("{") || tools.has(match[2])) continue;
    if (!actionsOf(tool).includes(match[2]) && !argumentsOf(tool).some(({ name }) => name === match[2])) {
      fail(match.index, `teaches \`${match[1]}\` \`${match[2]}\`, which the tool does not have`);
    }
  }
  for (const match of text.matchAll(/`([a-z-]+)` of `(atoi_[a-z_]+)`/g)) {
    if (!actionsOf(tools.get(match[2])!).includes(match[1])) fail(match.index, `teaches \`${match[1]}\` of \`${match[2]}\`, which the tool does not have`);
  }
  for (const match of text.matchAll(/\b([a-z]+|\d+) (?:Atoi |MCP )?tools\b/gi)) {
    const count = /^\d+$/.test(match[1]) ? Number(match[1]) : NUMBERS.indexOf(match[1].toLowerCase());
    if (count > 1 && count !== tools.size) fail(match.index, `counts ${match[1]} tools; Atoi ships ${tools.size}`);
  }
  // A command in a code span, or on a line of its own in a shell block. A backslash carries it on.
  const joined = text.replace(/ \\\n\s*/g, (gap) => " ".repeat(gap.length));
  for (const match of joined.matchAll(/(?:`|^[ \t]*)(atoi [^`\n#]+)/gm)) {
    if (/^atoi (?:is|and|or)\b/.test(match[1])) continue;
    const problem = problemInCommand(match[1], cli);
    if (problem) fail(match.index, `shows \`${match[1].trim()}\`, but ${problem}`);
  }
  for (const match of joined.matchAll(/\b(?:npm (?:install|i|add)|pnpm add|yarn (?:global )?add|bun add|npx|pnpm dlx|bunx) ((?:-[\w-]+ )*)(@?[\w./-]+)/g)) {
    if (!PUBLIC_PACKAGES.has(match[2])) fail(match.index, `shows an unproven npm route: nobody has checked that ${match[2]} is public`);
  }
  for (const match of joined.matchAll(/\b(?:curl|wget)\b[^\n`|]*\|\s*(?:sudo\s+)?\w*sh\b|\b\w*sh\b[^\n`]*(?:<|\$)\((?:curl|wget)\b[^\n`]*/g)) {
    if (match[0] !== INSTALLER) fail(match.index, `runs a script from the web that is not Atoi's installer: ${match[0]}`);
  }
  for (const promise of RETIRED_PROMISES) {
    const match = promise.exec(text.replace(/\n/g, " "));
    if (match) fail(match.index, `brings back a retired promise: "${match[0]}"`);
  }
}

/** Checks a page that an agent works from, where every word in code marks has to mean something. */
function checkSkillPage({ path, text }: Page, { tools, names }: Known, owner?: ReferenceTool) {
  const fail = (index: number, message: string) => refuse(`${path}:${lineOf(text, index)} ${message}`);
  const prose = text.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, (block) => block.replace(/[^\n]/g, " "));
  for (const match of prose.matchAll(/`([^`]+)`/g)) {
    const span = match[1].replace(/\s+/g, " ");
    const pair = /^([a-z_]+): "?([\w-]+)"?$/.exec(span);
    // Commands are checked for every page, and examples below.
    if (names.has(span) || RESULT_WORDS.has(span) || /^(atoi|git) |^--[a-z-]+$|\.md$|^\{/.test(span)) continue;
    if (pair) {
      const takers = [...tools.values()].flatMap(argumentsOf).filter(({ name }) => name === pair[1]);
      if (takers.some((argument) => (argument.enum ? argument.enum.includes(pair[2]) : argument.type !== "boolean" || /^(true|false)$/.test(pair[2])))) continue;
    }
    fail(match.index, `teaches \`${span}\`, which is no tool, action, argument, value or known result, and no Task state (${TASK_STATES.join(", ")})`);
  }
  // Within one sentence about a tool, an argument has to be the tool's own, unless the sentence denies it.
  for (const sentence of prose.matchAll(/[^.|]+(?:\.(?!\s)[^.|]+)*/g)) {
    if (/`completed`/.test(sentence[0]) && /\bTask|`(?:queued|running|needs-you|done)`/.test(sentence[0])) fail(sentence.index, "teaches `completed`, which is no Task state");
    const about = [...new Set(sentence[0].match(/`atoi_[a-z_]+`/g) ?? [])].map((name) => tools.get(name.slice(1, -1))!);
    if (owner && about.length === 0) about.push(owner);
    if (about.length === 0) continue;
    const own = new Set(about.flatMap((tool) => [...argumentsOf(tool).map(({ name }) => name), ...actionsOf(tool)]));
    for (const match of sentence[0].matchAll(/(\bno )?`([a-z_]+)(?:: [^`]+)?`/g)) {
      const isArgument = [...tools.values()].some((tool) => argumentsOf(tool).some(({ name }) => name === match[2]));
      if (isArgument && !match[1] && !own.has(match[2]) && !RESULT_WORDS.has(match[2])) {
        fail(sentence.index + match.index, `gives ${about.map(({ name }) => name).join(", ")} \`${match[2]}\`, an argument the tool does not declare`);
      }
    }
  }
  // An argument that directly follows one tool belongs to that tool, whatever else the sentence names.
  for (const match of prose.matchAll(/`(atoi_[a-z_]+)`\s+(?:`[a-z-]+`\s+)?with\s+(?:an?\s+|the\s+)?`([a-z_]+)`/g)) {
    if (!argumentsOf(tools.get(match[1])!).some(({ name }) => name === match[2])) fail(match.index, `gives ${match[1]} \`${match[2]}\`, an argument the tool does not declare`);
  }
  // Example calls: a JSON object that follows the name of its tool, in a sentence or in a block.
  let tool: ReferenceTool | undefined = owner;
  for (const match of text.matchAll(/`(atoi_[a-z_]+)`|(\{[^{}`]*(?:\{[^{}`]*\}[^{}`]*)*\})/g)) {
    if (match[1]) tool = tools.get(match[1]);
    else {
      let call: Record<string, unknown>;
      try {
        call = JSON.parse(match[2]);
      } catch {
        fail(match.index, `teaches an example that is not JSON: ${match[2]}`);
        return;
      }
      if (!tool) fail(match.index, "teaches an example that names no tool");
      const [problem] = problemsInCall(tool!, call);
      if (problem) fail(match.index, `teaches a call to ${tool!.name} that ${problem}`);
    }
  }
}

/** Checks everything written by hand against the tool reference and the CLI's recorded commands. */
export function checkWords(root: string): string {
  const { reference } = readReference(root);
  const tools = new Map(reference.tools.map((tool) => [tool.name, tool]));
  const known: Known = { tools, names: new Set(), cli: readJson(root, CLI_PATH) };
  if (tools.size !== reference.tools.length) refuse("the reference names a tool twice");
  for (const tool of reference.tools) {
    known.names.add(tool.name);
    const add = (argument: ReferenceArgument, prefix = "") => {
      known.names.add(argument.name).add(`${prefix}${argument.name}`);
      argument.enum?.forEach((value) => known.names.add(String(value)));
      for (const field of fieldsOf(argument)) add(field, `${argument.name}.`);
    };
    for (const argument of tool.arguments) add(argument);
  }
  for (const topic of Object.keys(known.cli.topics)) known.names.add(topic);

  // The generated tools page comes from the reference itself.
  const skillPages = filesUnder(root, "plugins").filter((path) => path.endsWith(".md") && !path.endsWith("/references/tools.md"));
  const pages = [...skillPages, "README.md", "AGENTS.md", "SECURITY.md", "atoi.config.ts", NOTES_PATH].map((path) => ({ path, text: readText(root, path) }));
  for (const page of pages) checkPage(page, known);
  for (const page of pages) if (skillPages.includes(page.path) && page.path.includes("/skills/")) checkSkillPage(page, known);
  for (const [name, { plain, rules }] of Object.entries(readNotes(root, reference))) {
    for (const text of [plain, ...rules]) checkSkillPage({ path: `${NOTES_PATH} (${name})`, text }, known, tools.get(name));
  }

  const taught = skillPages.map((path) => readText(root, path)).join("\n");
  const missing = reference.tools.find(({ name }) => !taught.includes(`\`${name}\``));
  if (missing) refuse(`the skill never names ${missing.name}`);
  return `${pages.length} pages name only the ${tools.size} tools, their actions and arguments, and commands of Atoi CLI ${known.cli.version}`;
}
