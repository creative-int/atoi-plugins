import { spawn } from "node:child_process";
import { appendFileSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

/**
 * Takes the place of `atoi` while a client is proven. It writes down what it was asked. By itself it answers just
 * enough MCP for a client to connect. With an installed `atoi` it passes every message on instead, and writes down which
 * tools came back, or that `atoi` broke off.
 *
 * node atoi-stand-in.ts <settings file> <arguments of atoi>
 */
export type StandInSettings = { log: string; installed: { command: string; home: string } | null };
/** One line of the log. */
export type StandInEntry = { asked?: string; tools?: string[]; broke?: number };

const [settingsFile, ...args] = process.argv.slice(2);
const { log, installed }: StandInSettings = JSON.parse(readFileSync(settingsFile, "utf8"));
const note = (entry: StandInEntry) => appendFileSync(log, `${JSON.stringify(entry)}\n`);
const lines = (stream: NodeJS.ReadableStream) => createInterface({ input: stream });

if (args.join(" ") !== "mcp serve") {
  console.error(`This stand-in for atoi only answers \`atoi mcp serve\`, not \`atoi ${args.join(" ")}\`.`);
  process.exitCode = 1;
} else if (installed) {
  const atoi = spawn(installed.command, args, {
    env: { ...process.env, HOME: installed.home },
    stdio: ["pipe", "pipe", "inherit"],
  });
  // A message to an atoi that is gone is lost. What matters is how it ended, and that is noted below.
  atoi.stdin.on("error", () => {});
  const listings = new Set<unknown>();
  lines(process.stdin)
    .on("line", (line) => {
      const { id, method } = JSON.parse(line);
      note({ asked: method });
      if (method === "tools/list") listings.add(id);
      atoi.stdin.write(`${line}\n`);
    })
    .on("close", () => atoi.stdin.end());
  lines(atoi.stdout).on("line", (line) => {
    const { id, result } = JSON.parse(line);
    if (listings.has(id)) note({ tools: (result?.tools ?? []).map((tool: { name: string }) => tool.name) });
    process.stdout.write(`${line}\n`);
  });
  atoi.on("close", (code) => {
    if (code) note({ broke: code });
    process.exit(code ?? 1);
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
  lines(process.stdin).on("line", (line) => {
    const { id, method, params } = JSON.parse(line);
    note({ asked: method });
    if (id === undefined) return;
    const answer = answers[method];
    const body = answer ? { result: answer(params) } : { error: { code: -32601, message: `Method not found: ${method}` } };
    process.stdout.write(`${JSON.stringify({ jsonrpc: "2.0", id, ...body })}\n`);
  });
}
