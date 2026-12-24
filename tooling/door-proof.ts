import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { atoiConfig } from "../atoi.config.ts";
import { count, record, settle, type Claim, type DoorReceipt } from "./receipts.ts";
import { scrubCredentials, serializeProof } from "./scrub.ts";

type Check = Required<Claim>;
type Exchange = { request: string; status: number | null; headers: Record<string, string>; body: string; error?: string };
type Json = Record<string, any>;
export type DoorOptions = {
  resource: string;
  scope: string;
  clientId: string;
  redirectUri: string;
  fetch: typeof globalThis.fetch;
};

const thisFile = fileURLToPath(import.meta.url);
const repoRoot = join(dirname(thisFile), "..");
const SPEC = "https://modelcontextprotocol.io/specification/2026-07-28/basic/authorization";
const CLAUDE = "https://claude.com/docs/connectors/building/authentication";
const OPENAI = "https://developers.openai.com/plugins/build/auth";
const decision = (number: number) => `docs/proofs/door/DECISIONS.md, decision ${number}`;
const KEPT_HEADERS = ["location", "www-authenticate", "content-type", "cache-control", "access-control-allow-origin"];

/** The requests a client makes of an MCP server. The tool call only reads, in case a faulty server answers it. */
const MCP_REQUESTS = [
  {
    method: "initialize",
    params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "proof-door", version: "1" } },
  },
  { method: "tools/list", params: {} },
  { method: "tools/call", params: { name: "atoi_projects", arguments: { action: "list" } } },
];

const isHttps = (value: unknown) => URL.canParse(String(value)) && new URL(String(value)).protocol === "https:";
const includes = (list: unknown, ...wanted: string[]) => Array.isArray(list) && wanted.every((item) => list.includes(item));

function parseJson(body: string): Json | null {
  try {
    const value = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

function parseChallenge(header: string | undefined): Record<string, string> | null {
  if (!header || !/^\s*Bearer\b/i.test(header)) return null;
  return Object.fromEntries([...header.matchAll(/([a-z_]+)="([^"]*)"/gi)].map(([, name, value]) => [name.toLowerCase(), value]));
}

function describe(response: Exchange) {
  if (response.error) return `request failed: ${response.error}`;
  const { location, "content-type": type } = response.headers;
  return [response.status, location && `→ ${scrubCredentials(location)}`, type, scrubCredentials(response.body).slice(0, 160)]
    .filter(Boolean)
    .join(" ");
}

/** Asks the address what a client asks before anyone signs in, and checks each answer. */
export async function proveDoor({ resource, scope, clientId, redirectUri, fetch }: DoorOptions) {
  const checks: Check[] = [];
  const exchanges: Exchange[] = [];

  function check(claim: string, source: string, held: boolean, evidence: string, observed = true) {
    checks.push({ claim, source, held: observed && held, observed, evidence: scrubCredentials(evidence).slice(0, 600) });
  }
  const notObserved = (claim: string, source: string, because: string) => check(claim, source, false, `not observed: ${because}`, false);

  async function ask(label: string, url: string, init: RequestInit = {}): Promise<Exchange> {
    const exchange: Exchange = { request: `${label}: ${init.method ?? "GET"} ${url}`, status: null, headers: {}, body: "" };
    try {
      const response = await fetch(url, { ...init, redirect: "manual", signal: AbortSignal.timeout(15_000) });
      exchange.status = response.status;
      for (const name of KEPT_HEADERS) {
        const value = response.headers.get(name);
        if (value !== null) exchange.headers[name] = value;
      }
      exchange.body = await response.text();
    } catch (error) {
      exchange.error = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
    }
    exchanges.push(exchange);
    return exchange;
  }

  const refusals: Array<{ header: string; challenge: Record<string, string> }> = [];
  for (const { method, params } of MCP_REQUESTS) {
    const response = await ask(`\`${method}\` without a token`, resource, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json, text/event-stream",
        "mcp-protocol-version": "2026-07-28",
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
    });
    // An address that answers anyone may answer with someone's data, which must not reach a public receipt.
    if (response.status !== null && response.status !== 401) response.body = `<withheld: ${response.body.length} characters>`;
    const header = response.headers["www-authenticate"];
    const challenge = parseChallenge(header);
    if (response.status === 401 && challenge) refusals.push({ header, challenge });
    check(
      `\`${method}\` without a token is refused with 401 and a Bearer challenge`,
      `${SPEC} §Error Handling; RFC 6750 §3`,
      response.status === 401 && challenge !== null,
      `${describe(response)} | WWW-Authenticate: ${header ?? "absent"}`,
      !response.error,
    );
  }
  const refusalClaims: Array<[claim: string, source: string, test: (challenge: Record<string, string>) => boolean]> = [
    [
      "every refusal names an https resource_metadata address",
      `${CLAUDE} §DCR and CIMD details ("Always return a 401 with a WWW-Authenticate header")`,
      (challenge) => isHttps(challenge.resource_metadata),
    ],
    [`every refusal names scope="${scope}"`, `${SPEC} §Scope Selection Strategy; ${decision(2)}`, (challenge) => challenge.scope === scope],
  ];
  for (const [claim, source, test] of refusalClaims) {
    const wrong = refusals.find(({ challenge }) => !test(challenge));
    if (refusals.length === 0) notObserved(claim, source, "no request was refused with a challenge");
    else check(claim, source, !wrong, (wrong ?? refusals[0]).header);
  }

  const { origin, pathname } = new URL(resource);
  const rootMetadata = `${origin}/.well-known/oauth-protected-resource`;
  const wellKnown = [...new Set([`${rootMetadata}${pathname === "/" ? "" : pathname}`, rootMetadata])];
  const named = refusals.map(({ challenge }) => challenge.resource_metadata).filter(isHttps);
  const documents: Array<{ url: string; content: Json }> = [];
  for (const url of new Set([...wellKnown, ...named])) {
    const response = await ask("protected resource metadata", url);
    const content = response.status === 200 ? parseJson(response.body) : null;
    if (content) documents.push({ url, content });
    check(
      `resource metadata is served at ${url} as JSON, with no redirect`,
      `${SPEC}/authorization-server-discovery §Protected Resource Metadata Discovery Requirements`,
      content !== null,
      describe(response),
      !response.error,
    );
  }
  const issuer: unknown = documents[0]?.content.authorization_servers?.[0];
  const documentClaims: Array<[claim: string, source: string, field: string, test: (value: any) => boolean]> = [
    [
      `every metadata document names the resource ${resource} exactly`,
      `${CLAUDE} ("must match your MCP server URL exactly as the user enters it"); ${decision(1)}`,
      "resource",
      (value) => value === resource,
    ],
    [
      "every metadata document names the same https authorization server first",
      `${SPEC}/authorization-server-discovery §Authorization Server Location`,
      "authorization_servers",
      (value) => Array.isArray(value) && isHttps(value[0]) && value[0] === issuer,
    ],
    [
      `every metadata document lists the scope ${scope} and not offline_access`,
      `${SPEC} §Refresh Tokens; ${decision(2)}`,
      "scopes_supported",
      (value) => includes(value, scope) && !includes(value, "offline_access"),
    ],
  ];
  for (const [claim, source, field, test] of documentClaims) {
    if (documents.length === 0) notObserved(claim, source, "no resource metadata was served");
    else {
      const evidence = documents.map(({ url, content }) => `${url}: ${JSON.stringify(content[field])}`).join("; ");
      check(claim, source, documents.every(({ content }) => test(content[field])), evidence);
    }
  }

  const served = "authorization server metadata is served as JSON, with no redirect";
  const servedSource = `${SPEC}/authorization-server-discovery §Authorization Server Metadata Discovery`;
  let server: Json | null = null;
  if (isHttps(issuer)) {
    const address = new URL(String(issuer));
    const suffix = address.pathname === "/" ? "" : address.pathname;
    const response = await ask("authorization server metadata", `${address.origin}/.well-known/oauth-authorization-server${suffix}`);
    server = response.status === 200 ? parseJson(response.body) : null;
    check(served, servedSource, server !== null, describe(response), !response.error);
  } else {
    notObserved(served, servedSource, "no https authorization server was named");
  }

  const serverClaims: Array<[claim: string, source: string, fields: string[], test: (metadata: Json) => boolean]> = [
    [
      "issuer equals the named authorization server exactly",
      `${SPEC}/authorization-server-discovery ("MUST be identical")`,
      ["issuer"],
      (metadata) => metadata.issuer === issuer,
    ],
    [
      "authorization_endpoint and token_endpoint are https",
      `${SPEC} §Authorization Flow Steps`,
      ["authorization_endpoint", "token_endpoint"],
      (metadata) => isHttps(metadata.authorization_endpoint) && isHttps(metadata.token_endpoint),
    ],
    [
      "S256 is the only code challenge method offered",
      `${SPEC}/security-considerations §Authorization Code Protection; RFC 9700 §2.1.1`,
      ["code_challenge_methods_supported"],
      (metadata) => JSON.stringify(metadata.code_challenge_methods_supported) === '["S256"]',
    ],
    [
      "client_id_metadata_document_supported is true and token_endpoint_auth_methods_supported includes none",
      `${CLAUDE} §DCR and CIMD details`,
      ["client_id_metadata_document_supported", "token_endpoint_auth_methods_supported"],
      (metadata) =>
        metadata.client_id_metadata_document_supported === true && includes(metadata.token_endpoint_auth_methods_supported, "none"),
    ],
    [
      "authorization_response_iss_parameter_supported is true",
      `${OPENAI} §Protect callbacks with issuer identification`,
      ["authorization_response_iss_parameter_supported"],
      (metadata) => metadata.authorization_response_iss_parameter_supported === true,
    ],
    [
      "grant_types_supported includes authorization_code and refresh_token",
      decision(3),
      ["grant_types_supported"],
      (metadata) => includes(metadata.grant_types_supported, "authorization_code", "refresh_token"),
    ],
    [
      "registration_endpoint is https",
      `https://cursor.com/docs/mcp; ${decision(4)}`,
      ["registration_endpoint"],
      (metadata) => isHttps(metadata.registration_endpoint),
    ],
    [
      "scopes_supported lists offline_access, so hosted clients ask for refresh",
      `${CLAUDE} §DCR and CIMD details`,
      ["scopes_supported"],
      (metadata) => includes(metadata.scopes_supported, "offline_access"),
    ],
  ];
  for (const [claim, source, fields, test] of serverClaims) {
    if (server) check(claim, source, test(server), fields.map((field) => JSON.stringify(server[field])).join(" "));
    else notObserved(claim, source, "no authorization server metadata was served");
  }

  const pkceClaim =
    "an authorization request without a PKCE challenge is sent back to the client with invalid_request, a description of the missing challenge, and iss";
  const pkceSource = `RFC 7636 §4.4.1; ${SPEC} §Authorization Response Validation; ${OPENAI} ("Return iss in every successful and error authorization response")`;
  if (server && isHttps(server.authorization_endpoint)) {
    const address = new URL(server.authorization_endpoint);
    address.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirectUri,
      state: `door-proof-${randomUUID()}`,
      resource,
      scope,
    }).toString();
    const response = await ask("authorization request without a PKCE challenge", address.toString());
    const location = response.headers.location ?? "";
    const answer = URL.canParse(location) ? new URL(location) : null;
    check(
      pkceClaim,
      pkceSource,
      answer !== null &&
        `${answer.origin}${answer.pathname}` === redirectUri &&
        answer.searchParams.get("error") === "invalid_request" &&
        /\bPKCE\b|code[ _]challenge/i.test(answer.searchParams.get("error_description") ?? "") &&
        answer.searchParams.get("iss") === server.issuer,
      describe(response),
      !response.error,
    );
  } else {
    notObserved(pkceClaim, pkceSource, "no authorization endpoint was named");
  }

  const tokenClaim = "the token endpoint reads a form and answers an unknown code with invalid_grant";
  const tokenSource = `${CLAUDE} §Token refresh ("must accept Content-Type: application/x-www-form-urlencoded"); RFC 6749 §5.2`;
  if (server && isHttps(server.token_endpoint)) {
    const response = await ask("token request with an unknown code", server.token_endpoint, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: `door-proof-${randomUUID()}`,
        redirect_uri: redirectUri,
        client_id: clientId,
        code_verifier: randomUUID() + randomUUID(),
        resource,
      }).toString(),
    });
    const error = parseJson(response.body)?.error;
    check(tokenClaim, tokenSource, response.status === 400 && error === "invalid_grant", describe(response), !response.error);
  } else {
    notObserved(tokenClaim, tokenSource, "no token endpoint was named");
  }

  return {
    timestamp: new Date().toISOString(),
    tool: { path: relative(repoRoot, thisFile), sha256: createHash("sha256").update(readFileSync(thisFile)).digest("hex") },
    resource,
    scope,
    status: settle(checks),
    ...count(checks),
    checks,
    exchanges: exchanges.map((exchange) => ({
      ...exchange,
      request: scrubCredentials(exchange.request),
      headers: Object.fromEntries(Object.entries(exchange.headers).map(([name, value]) => [name, scrubCredentials(value)])),
      body: scrubCredentials(exchange.body).slice(0, 1_500),
    })),
    proofClass:
      "What a hosted client reads before anyone signs in: the refusals, the metadata of the address and of the authorization server, an authorization request refused for its missing PKCE challenge, and a token request with an unknown code. No credential is used. Not shown here: consent, a token being issued, checked, refreshed or revoked, or any real client signing in.",
  } satisfies DoorReceipt & Record<string, unknown>;
}

const USAGE = `Usage: pnpm proof:door [options]

Asks the hosted address for everything a client reads before anyone signs in, and checks each answer.
It uses no credential.

  --record               write the receipt to docs/proofs/door, and its row to the index there
  --resource <address>   the address to ask (default ${atoiConfig.door.resource})
  --scope <name>         the scope it must name (default ${atoiConfig.door.scope})
  --client-id <address>  the client id to ask with
  --redirect-uri <address>
                         where that client is sent back to
  --help                 print this text

Exit code: 0 when proven, 1 when an answer contradicts a claim, 2 when something could not be observed
or an option is wrong. A run that is not settled either way is not recorded.
`;

async function main(argv: string[]): Promise<number> {
  let values;
  try {
    ({ values } = parseArgs({
      args: argv,
      options: {
        record: { type: "boolean", default: false },
        resource: { type: "string", default: atoiConfig.door.resource },
        scope: { type: "string", default: atoiConfig.door.scope },
        "client-id": { type: "string", default: "https://claude.ai/oauth/claude-code-client-metadata" },
        "redirect-uri": { type: "string", default: "http://127.0.0.1:49152/callback" },
        help: { type: "boolean", default: false },
      },
    }));
    if (!isHttps(values.resource)) throw new Error(`--resource must be an https address, not ${values.resource}`);
    if (!URL.canParse(values["redirect-uri"])) throw new Error(`--redirect-uri must be an address, not ${values["redirect-uri"]}`);
  } catch (error) {
    console.error(`${scrubCredentials((error as Error).message)}\nRun \`pnpm proof:door --help\` for the options.`);
    return 2;
  }
  if (values.help) {
    console.log(USAGE);
    return 0;
  }

  const receipt = await proveDoor({
    resource: values.resource,
    scope: values.scope,
    clientId: values["client-id"],
    redirectUri: values["redirect-uri"],
    fetch: globalThis.fetch,
  });
  for (const { claim, held, observed, evidence } of receipt.checks) {
    console.error(held ? `held: ${claim}` : `${observed ? "FAILED" : "not observed"}: ${claim}\n  ${evidence}`);
  }
  const folder = join(repoRoot, ".artifacts/door-proof", randomUUID());
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "receipt.json"), serializeProof(receipt));
  let recorded: string | null = null;
  if (values.record && receipt.status === "inconclusive") console.error("Nothing is recorded: the run is not settled either way.");
  else if (values.record) recorded = record(repoRoot, "door", receipt);

  const { resource, status, held, total } = receipt;
  console.log(serializeProof({ resource, status, held, total, receipt: relative(repoRoot, join(folder, "receipt.json")), recorded }));
  return { proven: 0, failed: 1, inconclusive: 2 }[status];
}

if (process.argv[1] && realpathSync(process.argv[1]) === thisFile) process.exitCode = await main(process.argv.slice(2));
