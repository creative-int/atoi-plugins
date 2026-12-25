import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type ReferenceArgument = {
  name: string;
  type: string;
  required?: boolean;
  enum?: string[];
  description: string;
  /** The fields of an object argument. */
  fields?: ReferenceArgument[];
  /** What a list argument holds. */
  items?: ReferenceArgument;
};

export type ReferenceTool = {
  name: string;
  summary: string;
  arguments: ReferenceArgument[];
  notes?: string[];
  example?: { call?: { arguments?: Record<string, unknown> } };
  result?: string;
};

export type Reference = { tools: ReferenceTool[] };

export type ReferenceSource = {
  /** The commit of the Atoi product the reference was read at. */
  productCommit: string;
  /** The day it was read. */
  readAt: string;
  tools: number;
  sha256: string;
};

export const REFERENCE_PATH = "tooling/reference/mcp-reference.json";
export const SOURCE_PATH = "tooling/reference/SOURCE.json";

export const digest = (text: string) => createHash("sha256").update(text).digest("hex");

/** Keeps what the reference says about the tools and drops how the product built it. */
export function portableReference(text: string): string {
  const { tools } = JSON.parse(text) as Reference;
  if (!Array.isArray(tools) || tools.length === 0 || tools.some((tool) => !tool.name || !Array.isArray(tool.arguments))) {
    throw new Error("This is not an Atoi MCP reference: it needs a list of tools, each with a name and arguments.");
  }
  return `${JSON.stringify({ tools }, null, 2)}\n`;
}

/** Reads the vendored reference and refuses one that differs from its record. */
export function readReference(root: string): { reference: Reference; source: ReferenceSource } {
  const text = readFileSync(join(root, REFERENCE_PATH), "utf8");
  const source = JSON.parse(readFileSync(join(root, SOURCE_PATH), "utf8")) as ReferenceSource;
  const reference = JSON.parse(text) as Reference;
  if (digest(text) !== source.sha256 || reference.tools.length !== source.tools) {
    throw new Error(
      `${REFERENCE_PATH} differs from its record in ${SOURCE_PATH}. Never edit it by hand: run \`pnpm refresh:reference <file> --commit <sha>\` with the product's own file.`,
    );
  }
  return { reference, source };
}

export const actionsOf = (tool: ReferenceTool): string[] =>
  tool.arguments.find((argument) => argument.name === "action")?.enum ?? [];

/** What this repository adds to the reference: a plain sentence for the README and rules the reference leaves out. */
export type ToolNotes = {
  plain: string;
  /** Actions that only read, and those that send, spend or change something. Every action is in one of them. */
  reads: string[];
  writes: string[];
  /** Actions kept from an earlier version. The permission rules ask before them too. */
  keptFromEarlierVersion?: string[];
  rules: string[];
};

export const NOTES_PATH = "tooling/reference/notes.json";

/** Reads the hand-written notes and refuses a missing tool, an unknown one, or a rule about an argument that is gone. */
export function readNotes(root: string, reference: Reference): Record<string, ToolNotes> {
  const notes = JSON.parse(readFileSync(join(root, NOTES_PATH), "utf8")) as Record<string, ToolNotes>;
  const names = reference.tools.map((tool) => tool.name);
  for (const name of new Set([...names, ...Object.keys(notes)])) {
    if (!notes[name]) throw new Error(`${NOTES_PATH} says nothing about ${name}. Add its entry.`);
    if (!names.includes(name)) throw new Error(`${NOTES_PATH} describes ${name}, which the reference does not have. Remove its entry.`);
    const actions = actionsOf(reference.tools.find((tool) => tool.name === name)!);
    const marked = [...notes[name].reads, ...notes[name].writes];
    const odd = [...actions, ...marked].find((action) => !actions.includes(action) || marked.filter((mark) => mark === action).length !== 1);
    if (odd) throw new Error(`${NOTES_PATH} must have ${odd} of ${name} once, under reads or under writes, and only actions that the reference has.`);
    const present = notes[name].keptFromEarlierVersion?.find((action) => actions.includes(action));
    if (present) throw new Error(`${NOTES_PATH} has ${present} of ${name} as kept from an earlier version, but this version has it. Move it to reads or writes.`);
  }
  return notes;
}
