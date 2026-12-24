import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { lineOf, readJson, readText, refuse } from "./files.ts";

type Json = Record<string, any>;

const DOOR_PROOFS = "docs/proofs/door";
/** A proof of the hosted address says what was true that day. After this many days it has to be run again. */
const DAYS_VALID = 90;
/** How many claims `pnpm proof:door` makes. A receipt with fewer comes from an older or a cut-down proof. */
const CLAIMS = 19;

/**
 * The plugin starts the local bridge, or connects to the hosted address. The second needs a
 * recent receipt that proves the address, because nobody can sign in through a broken one.
 */
export function checkConnection(root: string, address: string, now = new Date()): string {
  const { mcpServers } = readJson(root, "plugins/atoi/mcp.json") as { mcpServers: Json };
  const [[name, server], ...others] = Object.entries(mcpServers) as [string, Json][];
  if (name !== "atoi" || others.length > 0) refuse("mcp.json must declare one server, atoi");

  if (server.type === "stdio") {
    if (server.command !== "atoi" || server.args?.join(" ") !== "mcp serve" || Object.keys(server).length !== 3) {
      refuse("the bridge must be `atoi mcp serve`, the one command the Atoi CLI answers MCP clients with, and nothing else");
    }
    return "the plugin starts the local bridge `atoi mcp serve` and holds no credential";
  }

  const fail = (message: string) => refuse(`mcp.json has a remote entry for ${server.url}, but ${message}`);
  // Claude Code and Codex both take this type. Codex ignores a server of type "http" without a word.
  if (server.type !== "streamable-http") fail('its type must be "streamable-http"');
  if (server.url !== address) fail(`atoi.config.ts names ${address}`);
  if (Object.keys(server).length !== 2) fail("it may hold only a type and an address");

  const folder = join(root, DOOR_PROOFS);
  const receipts = (lstatSync(folder, { throwIfNoEntry: false }) ? readdirSync(folder) : [])
    .filter((file) => file.endsWith(".json"))
    .map((file) => readJson(root, `${DOOR_PROOFS}/${file}`) as Json)
    .filter((receipt) => receipt.resource === server.url)
    .sort((one, other) => Date.parse(other.timestamp) - Date.parse(one.timestamp));
  const newest = receipts[0] ?? fail("no `pnpm proof:door --record` receipt covers that address");
  const claims: Json[] = Array.isArray(newest.checks) ? newest.checks : [];
  const held = claims.filter((claim) => claim.held === true && claim.observed === true);
  if (newest.status !== "proven" || held.length !== claims.length || new Set(claims.map(({ claim }) => claim)).size < CLAIMS || newest.held !== held.length || newest.total !== claims.length) {
    fail(`its newest receipt, of ${newest.timestamp}, does not prove it: ${held.length} of ${Math.max(claims.length, CLAIMS)} claims hold`);
  }
  const days = (now.getTime() - Date.parse(newest.timestamp)) / 86_400_000;
  if (!(days >= 0 && days <= DAYS_VALID)) fail(`its newest receipt, of ${newest.timestamp}, is not from the last ${DAYS_VALID} days`);

  for (const page of ["README.md", "SECURITY.md", "plugins/atoi/skills/atoi/SKILL.md"]) {
    const text = readText(root, page);
    const at = text.indexOf("atoi mcp serve");
    if (at >= 0) fail(`${page}:${lineOf(text, at)} still says that the plugin starts \`atoi mcp serve\``);
  }
  return `the plugin connects to ${address}, proven on ${newest.timestamp.slice(0, 10)}`;
}
