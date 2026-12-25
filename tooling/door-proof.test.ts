import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

import { proveDoor } from "./door-proof.ts";
import { repoRoot } from "./plant.ts";
import { count, settle } from "./receipts.ts";

const origin = "https://hosted.example";
const resource = `${origin}/api/mcp`;
const redirect = "http://127.0.0.1:49152/callback";

/** What a request to the simulated server is about: an MCP method, or the last part of the path. */
type Answer = (request: { url: URL; init: RequestInit }) => Response;
type Server = Record<string, Answer>;

const refuse = ({ status = 401, scope = "operator", base = origin } = {}): Answer => () =>
  Response.json(
    { error: "a token is needed" },
    {
      status,
      headers: {
        "www-authenticate": `Bearer realm="x", resource_metadata="${base}/.well-known/oauth-protected-resource/api/mcp", scope="${scope}"`,
      },
    },
  );
const metadata = (change: object = {}): Answer => () =>
  Response.json({ resource, authorization_servers: [origin], scopes_supported: ["operator"], ...change });
const serverMetadata = (change: object = {}): Answer => () =>
  Response.json({
    issuer: origin,
    authorization_endpoint: `${origin}/api/oauth/authorize`,
    token_endpoint: `${origin}/api/oauth/token`,
    registration_endpoint: `${origin}/api/oauth/register`,
    code_challenge_methods_supported: ["S256"],
    client_id_metadata_document_supported: true,
    token_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    grant_types_supported: ["authorization_code", "refresh_token"],
    scopes_supported: ["operator", "offline_access"],
    ...change,
  });
const sendBack = (error: string, description: string, change: Record<string, string> = {}, to = redirect): Answer => ({ url }) => {
  const query = new URLSearchParams({
    error,
    error_description: description,
    state: url.searchParams.get("state") ?? "",
    iss: origin,
    ...change,
  });
  return new Response(null, { status: 302, headers: { location: `${to}?${query}` } });
};
const tokenError = (error: string, status = 400): Answer => () => Response.json({ error }, { status });

const serverMetadataPath = "/.well-known/oauth-authorization-server";
const correct: Server = {
  initialize: refuse(),
  "tools/list": refuse(),
  "tools/call": refuse(),
  "/.well-known/oauth-protected-resource/api/mcp": metadata(),
  "/.well-known/oauth-protected-resource": metadata(),
  [serverMetadataPath]: serverMetadata(),
  "/api/oauth/authorize": sendBack("invalid_request", "PKCE with an S256 challenge is required."),
  "/api/oauth/token": tokenError("invalid_grant"),
};

const simulate = (server: Server) => async (input: string | URL | Request, init: RequestInit = {}) => {
  if (init.redirect !== "manual") throw new Error("a redirect would be followed and never seen");
  const url = new URL(String(input));
  const about = url.pathname === "/api/mcp" ? JSON.parse(String(init.body)).method : url.pathname;
  const answer = server[about];
  if (!answer) throw new Error(`the simulated server does not know ${about}`);
  return answer({ url, init });
};
const prove = (server: Server) =>
  proveDoor({ resource, scope: "operator", clientId: "https://client.example/id", redirectUri: redirect, fetch: simulate(server) });

test("a correct server is proven, and the receipt follows from its claims", async () => {
  const receipt = await prove(correct);
  assert.deepEqual(receipt.checks.filter((check) => !check.held), []);
  assert.equal(receipt.status, "proven");
  assert.equal(receipt.status, settle(receipt.checks));
  assert.deepEqual({ held: receipt.held, total: receipt.total }, count(receipt.checks));
});

const answered = (result: object): Answer => () => Response.json({ jsonrpc: "2.0", id: 1, result });
const faults: Array<[title: string, change: Server, claim: RegExp, evidence: RegExp]> = [
  [
    "refuses with 403 instead of 401",
    { "tools/list": refuse({ status: 403 }) },
    /^`tools\/list` without a token is refused with 401/,
    /^403/,
  ],
  [
    "names another scope in one refusal",
    { "tools/call": refuse({ scope: "everything" }) },
    /^every refusal names scope="operator"/,
    /scope="everything"/,
  ],
  [
    "names a metadata address without https in one refusal",
    { initialize: refuse({ base: "http://hosted.example" }) },
    /^every refusal names an https resource_metadata address/,
    /resource_metadata="http:/,
  ],
  [
    "redirects a request for the resource metadata",
    { "/.well-known/oauth-protected-resource": () => new Response(null, { status: 302, headers: { location: `${origin}/elsewhere` } }) },
    /^resource metadata is served at https:\/\/hosted\.example\/\.well-known\/oauth-protected-resource as JSON, with no redirect/,
    /^302 .*elsewhere/,
  ],
  [
    "offers offline_access as a scope of the resource",
    { "/.well-known/oauth-protected-resource": metadata({ scopes_supported: ["operator", "offline_access"] }) },
    /^every metadata document lists the scope operator and not offline_access/,
    /offline_access/,
  ],
  [
    "has no authorization server metadata",
    { [serverMetadataPath]: () => new Response("not here", { status: 404 }) },
    /^authorization server metadata is served as JSON/,
    /^404/,
  ],
  [
    "names another issuer than the authorization server it was named as",
    {
      [serverMetadataPath]: serverMetadata({ issuer: `${origin}/` }),
      "/api/oauth/authorize": sendBack("invalid_request", "PKCE is required.", { iss: `${origin}/` }),
    },
    /^issuer equals the named authorization server exactly/,
    /"https:\/\/hosted\.example\/"/,
  ],
  [
    "names a token endpoint without https",
    { [serverMetadataPath]: serverMetadata({ token_endpoint: "http://hosted.example/api/oauth/token" }) },
    /^authorization_endpoint and token_endpoint are https/,
    /"http:/,
  ],
  [
    "does not read client metadata documents",
    { [serverMetadataPath]: serverMetadata({ client_id_metadata_document_supported: false }) },
    /^client_id_metadata_document_supported is true/,
    /^false/,
  ],
  [
    "asks every client to prove itself at the token endpoint",
    { [serverMetadataPath]: serverMetadata({ token_endpoint_auth_methods_supported: ["client_secret_basic"] }) },
    /token_endpoint_auth_methods_supported includes none/,
    /client_secret_basic/,
  ],
  [
    "does not say that it returns iss",
    { [serverMetadataPath]: serverMetadata({ authorization_response_iss_parameter_supported: undefined }) },
    /^authorization_response_iss_parameter_supported is true/,
    /^absent$/,
  ],
  [
    "does not offer refresh tokens",
    { [serverMetadataPath]: serverMetadata({ grant_types_supported: ["authorization_code"] }) },
    /^grant_types_supported includes authorization_code and refresh_token/,
    /^\["authorization_code"\]$/,
  ],
  [
    "names a registration endpoint without https",
    { [serverMetadataPath]: serverMetadata({ registration_endpoint: "http://hosted.example/api/oauth/register" }) },
    /^registration_endpoint is https/,
    /"http:/,
  ],
  [
    "does not list offline_access",
    { [serverMetadataPath]: serverMetadata({ scopes_supported: ["operator"] }) },
    /^scopes_supported lists offline_access/,
    /^\["operator"\]$/,
  ],
  [
    "sends the refusal for the missing challenge to another address",
    { "/api/oauth/authorize": sendBack("invalid_request", "PKCE is required.", {}, "https://other.example/callback") },
    /^an authorization request without a PKCE challenge is sent back/,
    /other\.example/,
  ],
  [
    "answers the unknown code with status 200",
    { "/api/oauth/token": tokenError("invalid_grant", 200) },
    /^the token endpoint reads a form and answers an unknown code with invalid_grant/,
    /^200/,
  ],
  [
    "names another resource in the root metadata document",
    { "/.well-known/oauth-protected-resource": metadata({ resource: "https://other.example/api/mcp" }) },
    /^every metadata document names the resource/,
    /oauth-protected-resource: "https:\/\/other\.example\/api\/mcp"/,
  ],
  [
    "names another authorization server in the root metadata document",
    { "/.well-known/oauth-protected-resource": metadata({ authorization_servers: ["https://other.example"] }) },
    /^every metadata document names the same https authorization server first/,
    /other\.example/,
  ],
  [
    "also offers the plain challenge method",
    { [serverMetadataPath]: serverMetadata({ code_challenge_methods_supported: ["S256", "plain"] }) },
    /^S256 is the only code challenge method offered/,
    /plain/,
  ],
  [
    "refuses the request without PKCE for another reason",
    { "/api/oauth/authorize": sendBack("invalid_request", "redirect_uri is not registered.") },
    /^an authorization request without a PKCE challenge is sent back/,
    /redirect_uri/,
  ],
  [
    "refuses the request without PKCE with another error",
    { "/api/oauth/authorize": sendBack("invalid_scope", "The scope is unknown; PKCE is fine.") },
    /^an authorization request without a PKCE challenge is sent back/,
    /invalid_scope/,
  ],
  [
    "leaves iss out of the refusal",
    { "/api/oauth/authorize": sendBack("invalid_request", "PKCE is required.", { iss: "" }) },
    /^an authorization request without a PKCE challenge is sent back/,
    /iss=/,
  ],
  [
    "refuses the form instead of the unknown code",
    { "/api/oauth/token": tokenError("invalid_request") },
    /^the token endpoint reads a form and answers an unknown code with invalid_grant/,
    /400 .*invalid_request/,
  ],
  [
    "answers initialize without a token",
    { initialize: answered({ protocolVersion: "2025-11-25", capabilities: {}, serverInfo: { name: "x", version: "1" } }) },
    /^`initialize` without a token is refused/,
    /^200/,
  ],
  [
    "answers a tool call without a token",
    { "tools/call": answered({ content: [{ type: "text", text: "a private project" }] }) },
    /^`tools\/call` without a token is refused/,
    /^200/,
  ],
  [
    "lists the tools without a token",
    { "tools/list": answered({ tools: [] }) },
    /^`tools\/list` without a token is refused/,
    /^200/,
  ],
];

for (const [title, change, claim, evidence] of faults) {
  test(`a server that ${title} is failed, and only that claim is contradicted`, async () => {
    const receipt = await prove({ ...correct, ...change });
    assert.equal(receipt.status, "failed");
    const contradicted = receipt.checks.filter((check) => check.observed && !check.held);
    assert.equal(contradicted.length, 1, contradicted.map((check) => check.claim).join("\n"));
    assert.match(contradicted[0].claim, claim);
    assert.match(contradicted[0].evidence, evidence);
  });
}

test("what an open server answers without a token is not kept", async () => {
  const receipt = await prove({ ...correct, "tools/call": answered({ content: [{ type: "text", text: "a private project" }] }) });
  assert.doesNotMatch(JSON.stringify(receipt), /a private project/);
});

test("a dead network is inconclusive: nothing held and nothing is contradicted", async () => {
  const receipt = await proveDoor({
    resource,
    scope: "operator",
    clientId: "https://client.example/id",
    redirectUri: redirect,
    fetch: async () => {
      throw new TypeError("fetch failed");
    },
  });
  assert.equal(receipt.status, "inconclusive");
  assert.equal(receipt.held, 0);
  assert.equal(receipt.checks.some((check) => check.observed), false);
});

test("one address that cannot be reached keeps the run from being proven, and is not held against the server", async () => {
  const { "/api/oauth/token": _, ...rest } = correct;
  const receipt = await prove(rest);
  assert.equal(receipt.status, "inconclusive");
  assert.equal(receipt.held, receipt.total - 1);
});

test("an answer that breaks off is not observed, even when its first part was right", async () => {
  const breaksOff: Answer = (request) => {
    const { status, headers } = refuse()(request);
    return new Response(new ReadableStream({ pull: (body) => body.error(new Error("the connection closed")) }), { status, headers });
  };
  const receipt = await prove({ ...correct, initialize: breaksOff });
  assert.equal(receipt.status, "inconclusive");
  assert.deepEqual(receipt.checks.filter((check) => !check.held).map(({ observed }) => observed), [false]);
});

test("a credential in any answer stays out of the receipt", async () => {
  const secret = ["atoi", "oauth", "a1".repeat(32)].join("_");
  const leaky = Object.fromEntries(
    Object.entries(correct).map(([about, answer]): [string, Answer] => [
      about,
      (request) => {
        const response = answer(request);
        const location = response.headers.get("location");
        const headers = new Headers(response.headers);
        if (location) headers.set("location", `${location}&code=${secret}`);
        return location
          ? new Response(null, { status: response.status, headers })
          : new Response(JSON.stringify({ access_token: secret, note: `Bearer ${secret}` }), { status: response.status, headers });
      },
    ]),
  );
  const receipt = await prove(leaky);
  assert.equal(JSON.stringify(receipt).includes(secret), false);
  assert.match(JSON.stringify(receipt.exchanges), /redacted/);
});

test("every claim cites a public document, or a decision that is written down here", async () => {
  const decisions = readFileSync(join(repoRoot, "docs/proofs/door/DECISIONS.md"), "utf8");
  for (const { source } of (await prove(correct)).checks) {
    for (const part of source.split("; ")) {
      const [, decision] = part.match(/^docs\/proofs\/door\/DECISIONS\.md, decision (\d)$/) ?? [];
      if (decision) assert.match(decisions, new RegExp(`^## ${decision}\\. `, "m"), part);
      else assert.match(part, /^(https:\/\/|RFC \d+)/);
    }
  }
});

test("a receipt names the version of the check that made it", async () => {
  const { tool } = await prove(correct);
  assert.equal(tool.path, "tooling/door-proof.ts");
  assert.match(tool.sha256, /^[0-9a-f]{64}$/);
});

/** Runs the tool. Whatever it asks for gets the given answer, so nothing leaves this machine. */
const runWith = (answer: string, ...args: string[]) => {
  const fetch = `data:text/javascript,${encodeURIComponent(`globalThis.fetch = async () => { ${answer} };`)}`;
  const result = spawnSync(process.execPath, ["--import", fetch, join(repoRoot, "tooling/door-proof.ts"), ...args], { encoding: "utf8" });
  return { code: result.status, output: `${result.stdout}${result.stderr}` };
};

const run = (...args: string[]) => runWith('throw new Error("nothing may be asked here")', ...args);

test("the exit code tells a faulty server from a dead network, and a dead network is never recorded", () => {
  const faulty = runWith("return new Response('hello')");
  assert.equal(faulty.code, 1, faulty.output);
  assert.match(faulty.output, /FAILED: `initialize` without a token is refused/);
  const dead = runWith('throw new TypeError("fetch failed")', "--record");
  assert.equal(dead.code, 2, dead.output);
  assert.match(dead.output, /Nothing is recorded/);
  assert.match(dead.output, /"recorded": null/);
});

test("--help prints how to use the tool and asks nothing", () => {
  const { code, output } = run("--help");
  assert.equal(code, 0);
  assert.match(output, /^Usage: pnpm proof:door/);
});

for (const [title, args, message] of [
  ["an unknown option", ["--recrod"], /Unknown option '--recrod'/],
  ["an option without its value", ["--resource"], /--resource/],
  ["an address that is not https", ["--resource", "http://hosted.example/mcp"], /--resource must be an https address, not http:\/\/hosted\.example\/mcp/],
] as const) {
  test(`${title} is refused before anything is asked`, () => {
    const { code, output } = run(...args);
    assert.equal(code, 2);
    assert.match(output, message);
    assert.match(output, /--help/);
  });
}
