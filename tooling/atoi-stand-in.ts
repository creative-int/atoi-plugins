import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

/**
 * Takes the place of `atoi` while a client is proven. It writes down what it was asked, and what became of each request
 * until the client left. By itself it answers just enough MCP for a client to connect. With an installed `atoi` it passes
 * every message on instead, and also writes down which tools came back, and when `atoi` ended before the client left.
 *
 * node atoi-stand-in.ts <settings file> <arguments of atoi>
 */
export type StandInSettings = { log: string; answerLimitMs: number; installed: { command: string; home: string } | null };
/** One line of the log. What became of a request comes on a later line, under the same name. */
export type StandInEntry = {
  asked?: string;
  request?: string;
  /** `overdue` is written while the request is still open. An answer can come after it. */
  became?: "answered" | "refused" | "overdue" | "left open";
  seconds?: number;
  code?: number;
  tools?: string[];
  /** Comes with the answer to `initialize`: null when it carries none. */
  protocolVersion?: string | null;
  /** How `atoi` ended while the client was still there. */
  ended?: string;
};
type Message = { id?: unknown; method?: string; params?: any; result?: any; error?: { code?: number } };

const [settingsFile, ...args] = process.argv.slice(2);
const { log, answerLimitMs, installed }: StandInSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
const note = (entry: StandInEntry) => appendFileSync(log, `${JSON.stringify(entry)}\n`);
const lines = (stream: NodeJS.ReadableStream) => createInterface({ input: stream });

function read(line: string): Message {
  try {
    return JSON.parse(line) ?? {};
  } catch {
    return {};
  }
}

const open = new Map<unknown, { method: string; request: string; since: number; limit: NodeJS.Timeout }>();
const secondsSince = (since: number) => Math.round((performance.now() - since) / 100) / 10;
let requests = 0;
let left = false;

function ask({ id, method }: Message) {
  if (!method) return;
  if (id === undefined) return note({ asked: method });
  // A client can start the bridge again, and both write into one log.
  const request = `${process.pid}-${(requests += 1)}`;
  const since = performance.now();
  const limit = setTimeout(() => note({ request, became: "overdue", seconds: secondsSince(since) }), answerLimitMs);
  open.set(id, { method, request, since, limit });
  note({ asked: method, request });
}

function answer({ id, method, result, error }: Message) {
  const asked = open.get(id);
  if (!asked || method || left) return;
  open.delete(id);
  clearTimeout(asked.limit);
  const listed = Array.isArray(result?.tools) ? result.tools : [];
  const tools = asked.method === "tools/list" && !error ? listed.map((tool: { name: string }) => tool.name) : undefined;
  const version = typeof result?.protocolVersion === "string" ? result.protocolVersion : null;
  const protocolVersion = asked.method === "initialize" && !error ? version : undefined;
  note({ request: asked.request, became: error ? "refused" : "answered", seconds: secondsSince(asked.since), code: error?.code, tools, protocolVersion });
}

/** The client is gone. What happens from here on says nothing about the bridge. */
function leave() {
  if (left) return;
  left = true;
  for (const { request, since, limit } of open.values()) {
    clearTimeout(limit);
    note({ request, became: "left open", seconds: secondsSince(since) });
  }
}

for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
  process.on(signal, () => {
    leave();
    process.exit(1);
  });
}

if (args.join(" ") !== "mcp serve") {
  console.error(`This stand-in for atoi only answers \`atoi mcp serve\`, not \`atoi ${args.join(" ")}\`.`);
  process.exitCode = 1;
} else if (installed) {
  const atoi = spawn(installed.command, args, {
    env: { ...process.env, HOME: installed.home },
    stdio: ["pipe", "pipe", "inherit"],
  });
  const end = (how: string, code: number) => {
    // Codex sends the signal with which it leaves to atoi as well. So the client gets a moment to show that it left.
    setTimeout(() => {
      if (!left) note({ ended: how });
      process.exit(code);
    }, 300);
  };
  atoi.on("error", (error: NodeJS.ErrnoException) => end(`before it started (${error.code})`, 1));
  atoi.on("close", (code, signal) => end(signal ? `by ${signal}` : `with exit code ${code}`, code ?? 1));
  // A message to an atoi that is gone is lost. How it ended is noted above.
  atoi.stdin.on("error", () => {});
  lines(process.stdin)
    .on("line", (line) => {
      ask(read(line));
      atoi.stdin.write(`${line}\n`);
    })
    .on("close", () => {
      leave();
      atoi.stdin.end();
    });
  lines(atoi.stdout).on("line", (line) => {
    answer(read(line));
    process.stdout.write(`${line}\n`);
  });
} else {
  const answers: Record<string, (params: any) => object> = {
    initialize: (params) => ({
      protocolVersion: params.protocolVersion,
      capabilities: { tools: {} },
      serverInfo: { name: "atoi-stand-in", version: "1" },
    }),
    "tools/list": () => ({ tools: [{ name: "stand_in", description: "Does nothing.", inputSchema: { type: "object" } }] }),
    ping: () => ({}),
  };
  lines(process.stdin)
    .on("line", (line) => {
      const message = read(line);
      ask(message);
      const { id, method, params } = message;
      if (id === undefined || !method) return;
      const result = answers[method]?.(params);
      const body = result ? { result } : { error: { code: -32601, message: `Method not found: ${method}` } };
      answer({ id, ...body });
      process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
    })
    .on("close", leave);
}
