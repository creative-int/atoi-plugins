import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { checkPrivate } from "./checks/private.ts";
import { withCopy, type Copy } from "./plant.ts";
import { record, type DoorReceipt } from "./receipts.ts";
import { containsCredentials, scrubCredentials, serializeProof } from "./scrub.ts";

const marker = "fixture-visible";
type Fixture = { label: string; text: string; secrets: string[] };

const fixtures: Fixture[] = [
  ...["service", "host", "oauth", "refresh", "code"].map((prefix) => {
    const secret = ["atoi", prefix, "a1".repeat(32)].join("_");
    return { label: `${prefix} prefix`, text: `${marker} ${secret}`, secrets: [secret] };
  }),
  ...["Authorization", "Cookie", "Set-Cookie", "code", "code_verifier", "refresh_token", "access_token"].flatMap((field) => {
    const secret = `synthetic-${field.toLowerCase()}-credential`;
    const value = field === "Authorization" ? `Bearer ${secret}` : field.includes("Cookie") ? `session=${secret}; other=${secret}` : secret;
    return [
      { label: `JSON ${field}`, text: JSON.stringify({ [field]: value, trace: marker }), secrets: [secret] },
      { label: `escaped JSON ${field}`, text: `response ${JSON.stringify({ body: JSON.stringify({ [field.toUpperCase()]: value }), trace: marker })}`, secrets: [secret] },
    ];
  }),
  ...["code", "code_verifier", "refresh_token", "access_token"].map((field) => {
    const secret = `synthetic-${field}-form`;
    return { label: `form ${field}`, text: new URLSearchParams({ [field]: secret, trace: marker }).toString(), secrets: [secret] };
  }),
  ...["Authorization", "Cookie", "Set-Cookie"].map((field) => {
    const secret = `synthetic-${field.toLowerCase()}-header`;
    return { label: `header ${field}`, text: `${field}: ${field === "Authorization" ? "Bearer " : "session="}${secret}\r\nTrace: ${marker}`, secrets: [secret] };
  }),
  { label: "callback code", text: `https://client.invalid/callback?code=synthetic-callback&state=${marker}`, secrets: ["synthetic-callback"] },
  { label: "encoded form key", text: `co%64e=synthetic%2Bencoded%2Fvalue&trace=${marker}`, secrets: ["synthetic%2Bencoded%2Fvalue", "synthetic+encoded/value"] },
  { label: "escaped JSON key", text: `response {"co\\u0064e":"synthetic-escaped-key","trace":"${marker}"}`, secrets: ["synthetic-escaped-key"] },
  { label: "quoted form", text: `code_verifier='synthetic quoted verifier' trace=${marker}`, secrets: ["synthetic quoted verifier"] },
  { label: "nested JSON log", text: `response ${JSON.stringify({ headers: { Authorization: "Bearer synthetic-nested-header" }, trace: marker })}`, secrets: ["synthetic-nested-header"] },
  { label: "nested sensitive object", text: `response ${JSON.stringify({ code: { value: "synthetic-nested-code" }, trace: marker })}`, secrets: ["synthetic-nested-code"] },
  { label: "header tuples", text: JSON.stringify({ headers: [["Authorization", "Bearer synthetic-header-tuple"], ["Cookie", "session=synthetic-cookie-tuple"]], trace: marker }), secrets: ["synthetic-header-tuple", "synthetic-cookie-tuple"] },
  { label: "split command arguments", text: JSON.stringify({ argv: ["client", "--code", "synthetic-argument-code", "--code-verifier", "synthetic-argument-verifier"], trace: marker }), secrets: ["synthetic-argument-code", "synthetic-argument-verifier"] },
  { label: "truncated JSON", text: `${marker} {"code_verifier":"synthetic-truncated-verifier`, secrets: ["synthetic-truncated-verifier"] },
  { label: "malformed encoded form", text: `co%64e=synthetic-malformed%2&trace=${marker}`, secrets: ["synthetic-malformed"] },
  { label: "encoded callback", text: new URLSearchParams({ redirect_uri: `https://client.invalid/callback?code=synthetic-nested-callback&state=${marker}` }).toString(), secrets: ["synthetic-nested-callback"] },
  { label: "long verifier", text: JSON.stringify({ code_verifier: `synthetic-long-verifier-${"v".repeat(5_000)}`, trace: marker }), secrets: ["synthetic-long-verifier"] },
];

for (const fixture of fixtures) {
  test(`a receipt keeps the evidence beside ${fixture.label} and not the credential`, () => {
    const folder = mkdtempSync(join(tmpdir(), "atoi-receipt-"));
    try {
      const receipt = { timestamp: "2026-01-01T00:00:00.000Z", resource: "https://door.invalid", status: "failed", held: 0, total: 1, checks: [{ claim: "a", held: false, observed: true, evidence: fixture.text }] };
      const written = readFileSync(join(folder, record(folder, "door", receipt as DoorReceipt)), "utf8");
      const index = readFileSync(join(folder, "docs/proofs/door/README.md"), "utf8");
      for (const text of [written, index, serializeProof({ body: fixture.text })]) {
        for (const secret of fixture.secrets) assert.equal(text.includes(secret), false, "the credential is gone");
      }
      assert.equal(written.includes(marker), true, "non-secret evidence survives");
    } finally {
      rmSync(folder, { recursive: true });
    }
  });
}

/** Puts a text into one file of a copy and returns what the scan of the repository says about it. */
function scanWith(copy: Copy, path: string, text: string): string {
  const before = existsSync(join(copy.root, path)) ? copy.read(path) : undefined;
  try {
    if (path.endsWith(".json")) copy.write(path, JSON.stringify({ ...JSON.parse(copy.read(path)), diagnostic: text }));
    else copy.write(path, `${before ?? ""}\n${text}\n`);
    return checkPrivate(copy.root);
  } catch (error) {
    return (error as Error).message;
  } finally {
    if (before === undefined) copy.remove(path);
    else copy.write(path, before);
  }
}

test("the scan of the repository", (t) => withCopy(async (copy) => {
for (const fixture of fixtures) {
  await t.test(`shipped-file scan rejects ${fixture.label}`, () => {
    const verdict = scanWith(copy, "plugins/atoi/assets/synthetic-proof.txt", fixture.text);
    assert.match(verdict, /^plugins\/atoi\/assets\/synthetic-proof\.txt contains a credential/m, "the injected file triggers the refusal");
    for (const secret of fixture.secrets) assert.equal(verdict.includes(secret), false, "failure diagnostics withhold the credential");
  });
}

for (const path of [
  "atoi.config.ts",
  ".claude-plugin/marketplace.json",
  ".agents/plugins/marketplace.json",
  ".cursor-plugin/marketplace.json",
  "server.json",
  "docs/proofs/install/2026-09-16T18-43-26-451Z-0ccfa4a99bbe.json",
  "docs/proofs/door/2026-09-16T20-55-58-518Z.json",
  "AGENTS.md",
  "tooling/generate.ts",
  ".github/workflows/verify.yml",
]) {
  await t.test(`credential scan covers ${path}`, () => {
    const fixture = fixtures.find((entry) => entry.label === "JSON access_token")!;
    assert.match(scanWith(copy, path, fixture.text), new RegExp(`^${path.replaceAll(".", "\\.")} contains a credential`, "m"), "the injected file triggers the refusal");
  });
}

await t.test("the shipped-file scan accepts the unmodified repository", () => {
  assert.match(checkPrivate(copy.root), /files hold no private path/);
});
}));

const long = "aB3".repeat(12);
const shapes: Record<string, string> = {
  "an Atoi token of a kind nobody listed": `atoi_widget_${long}`,
  "a GitHub token": `ghp_${long}`,
  "a fine-grained GitHub token": `github_pat_${long}`,
  "a model provider's key": `sk-proj-${long}`,
  "a payment key": `sk_live_${long}`,
  "a Slack token": `xoxb-1234567890-${long}`,
  "a cloud access key": `AKIA${"A1B2".repeat(4)}`,
  "a Google key": `AIza${long}`,
  "an npm token": `npm_${long}`,
  "a JSON Web Token": `eyJhbGciOiJI.eyJzdWIiOiIx.${long}`,
  "a private key": `-----BEGIN PRIVATE KEY-----\n${long}\n-----END PRIVATE KEY-----`,
  "a password in an address": `postgres://reader:${long}@db.invalid/x`,
  "a bearer token in a sentence": `it sent Bearer ${long}`,
};
for (const field of ["clientSecret", "client_assertion", "id_token", "deviceCode", "apiKey", "password", "token", "private_key"]) {
  shapes[`the JSON field ${field}`] = JSON.stringify({ [field]: long });
}
for (const [label, text] of Object.entries(shapes)) {
  test(`${label} is removed, and what is left is safe to record`, () => {
    const safe = scrubCredentials(`${marker} ${text}`);
    assert.equal(safe.includes(long.slice(0, 20)) || safe.includes("A1B2A1B2"), false);
    assert.equal(safe.includes(marker), true);
    assert.equal(containsCredentials(safe), false);
  });
}

test("evidence that is no credential survives", () => {
  for (const text of [
    '{"error":{"code":-32000,"message":"Atoi operator login required"}}',
    '{"error":"invalid_grant","code":"invalid_request"}',
    'Bearer resource_metadata="https://door.invalid/.well-known/oauth-protected-resource/api/mcp1", scope="operator"',
    "atoi_projects atoi_workspace atoi_automations",
    "token_endpoint https://door.invalid/api/oauth/token",
    "sha256 628e7cc6f7eba8730fadba67409404add13f42bbd97509c3172376724e6d3f45",
    "the process ended with exit code=1",
  ]) assert.equal(scrubCredentials(text), text);
});
