import assert from "node:assert/strict";
import { test } from "node:test";

import { withCopy } from "./plant.ts";
import { NOTES_PATH, REFERENCE_PATH, SOURCE_PATH, type Reference, type ReferenceArgument } from "./reference.ts";

const TOOLS_PAGE = "plugins/atoi/skills/atoi/references/tools.md";
const commit = "a".repeat(40);

const namesOf = (argument: ReferenceArgument): string[] => [
  argument.name,
  ...(argument.fields ?? []).flatMap(namesOf),
  ...(argument.items?.fields ?? []).flatMap(namesOf),
];

test("every nested argument in the reference is on the tools page", () => {
  withCopy((copy) => {
    const page = copy.read(TOOLS_PAGE);
    const { tools } = JSON.parse(copy.read(REFERENCE_PATH)) as Reference;
    const names = tools.flatMap((tool) => tool.arguments.filter(({ name }) => name !== "action").flatMap(namesOf));
    assert(names.includes("storage_key") && names.includes("daysOfWeek"), "the reference has nested arguments to look for");
    for (const name of names) assert.match(page, new RegExp(`\\| \`(?:[\\w\\[\\]]+\\.)*${name}\``), `tools.md leaves out ${name}`);
  });
});

test("a hand-edited reference does not match its reference digest", () => {
  withCopy((copy) => {
    copy.replace(REFERENCE_PATH, '"name": "atoi_doctor"', '"name": "atoi_doctors"');
    const result = copy.run("tooling/generate.ts");
    assert.notEqual(result.code, 0);
    assert.match(result.output, /differs from its record/);
  });
});

test("a tool without notes, or notes without a tool, stops the generator", () => {
  withCopy((copy) => {
    const notes = JSON.parse(copy.read(NOTES_PATH));
    const { atoi_doctor, ...rest } = notes;
    copy.write(NOTES_PATH, JSON.stringify(rest));
    assert.match(copy.run("tooling/generate.ts").output, /says nothing about atoi_doctor/);
    copy.write(NOTES_PATH, JSON.stringify({ ...notes, atoi_teleport: atoi_doctor }));
    assert.match(copy.run("tooling/generate.ts").output, /describes atoi_teleport/);
  });
});

test("refreshing takes the tools only, records them, and changes nothing the second time", () => {
  withCopy((copy) => {
    const { tools } = JSON.parse(copy.read(REFERENCE_PATH)) as Reference;
    const changed = tools.map((tool) => (tool.name === "atoi_doctor" ? { ...tool, summary: "Say whether Atoi is ready." } : tool));
    copy.write("product.json", JSON.stringify({ generatedFrom: ["internal/file.ts"], tools: changed, verifiedAt: "2026-01-01" }));

    const check = copy.run("tooling/refresh-reference.ts", "product.json", "--check");
    assert.deepEqual([check.code, check.output], [1, "Tools that differ: atoi_doctor.\n"]);

    assert.equal(copy.run("tooling/refresh-reference.ts", "product.json", "--commit", commit).code, 0);
    assert.deepEqual(Object.keys(JSON.parse(copy.read(REFERENCE_PATH))), ["tools"]);
    const recorded = copy.read(SOURCE_PATH);
    assert.equal(JSON.parse(recorded).productCommit, commit);
    assert.equal(copy.run("tooling/generate.ts").code, 0);
    assert.match(copy.read(TOOLS_PAGE), /Say whether Atoi is ready\./);

    assert.equal(copy.run("tooling/refresh-reference.ts", "product.json", "--commit", commit).code, 0);
    assert.equal(copy.read(SOURCE_PATH), recorded);
    assert.equal(copy.run("tooling/refresh-reference.ts", "product.json", "--check").code, 0);
  });
});

test("refreshing refuses a file that is not a reference and a commit that is not complete", () => {
  withCopy((copy) => {
    copy.write("other.json", '{"tools":[]}');
    assert.match(copy.run("tooling/refresh-reference.ts", "other.json", "--check").output, /not an Atoi MCP reference/);
    const short = copy.run("tooling/refresh-reference.ts", REFERENCE_PATH, "--commit", "abc123");
    assert.equal(short.code, 2);
    assert.match(short.output, /40-character/);
    assert.equal(copy.run("tooling/refresh-reference.ts").code, 2);
  });
});
