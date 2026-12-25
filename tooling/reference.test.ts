import assert from "node:assert/strict";
import { test } from "node:test";

import { withCopy } from "./plant.ts";
import { actionsOf, NOTES_PATH, REFERENCE_PATH, SOURCE_PATH, type Reference, type ReferenceArgument, type ToolNotes } from "./reference.ts";

const SKILL_PAGE = "plugins/atoi/skills/atoi/SKILL.md";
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

test("every action is marked as a read or a write, each write has a rule that asks, and the skill asks before the ones that are easy to miss", () => {
  withCopy((copy) => {
    const notes = JSON.parse(copy.read(NOTES_PATH)) as Record<string, ToolNotes>;
    const [, json] = /```json\n([\s\S]*?)\n```/.exec(copy.read("docs/permissions.md"))!;
    const { allow, ask } = JSON.parse(json).permissions as Record<string, string[]>;
    const { tools } = JSON.parse(copy.read(REFERENCE_PATH)) as Reference;
    const writes = tools.flatMap((tool) => [...actionsOf(tool).filter((action) => !notes[tool.name].reads.includes(action)), ...(notes[tool.name].keptFromEarlierVersion ?? [])].map((action) => `mcp__plugin_atoi_atoi__${tool.name}(action:${action})`));
    assert.deepEqual(ask, writes);
    assert(ask.includes("mcp__plugin_atoi_atoi__atoi_threads(action:stop)"), "stop, a word kept from an earlier version, asks too");
    assert.deepEqual(allow, ["mcp__plugin_atoi_atoi__*"]);
    assert(ask.includes("mcp__plugin_atoi_atoi__atoi_tasks(action:apply)") && !ask.some((rule) => /action:(list|get)\)/.test(rule)), "apply asks and reads do not");

    const skill = copy.read(SKILL_PAGE).replace(/\s+/g, " ");
    const [, askFirst] = / ## Ask first (.*?) ## /.exec(skill)!;
    // The sentence for `stop`, a word kept from an earlier version, stands beside `steer`.
    for (const [action, page, words] of [
      ["atoi_tasks(action:cancel)", askFirst, "cancelling a Task"],
      ["atoi_threads(action:resolve)", askFirst, "`resolve` of a Thread"],
      ["atoi_ideas(action:refresh)", askFirst, "refreshing Ideas"],
      ["atoi_channels(action:test)", askFirst, "testing or connecting a channel"],
      ["atoi_channels(action:authorize)", askFirst, "testing or connecting a channel"],
      ["atoi_settings(action:authorize)", askFirst, "connecting a service"],
      ["atoi_plugins(action:install)", askFirst, "installing a plugin"],
      ["atoi_threads(action:stop)", skill, "End a reply only when the person asks for it."],
    ] as const) {
      assert(ask.includes(`mcp__plugin_atoi_atoi__${action}`), `the permission rules ask before ${action}`);
      assert(page.includes(words), `the skill asks before ${action}: "${words}"`);
    }
    assert(askFirst.includes("any other call that is not a read"), "the skill asks before every call that is not a read");

    const { atoi_inbox } = notes;
    for (const [marks, action] of [
      [{ reads: atoi_inbox.reads, writes: atoi_inbox.writes.slice(1) }, atoi_inbox.writes[0]],
      [{ reads: [...atoi_inbox.reads, atoi_inbox.writes[0]], writes: atoi_inbox.writes }, atoi_inbox.writes[0]],
      [{ reads: [...atoi_inbox.reads, "peek"], writes: atoi_inbox.writes }, "peek"],
    ] as const) {
      copy.write(NOTES_PATH, JSON.stringify({ ...notes, atoi_inbox: { ...atoi_inbox, ...marks } }));
      assert.match(copy.run("tooling/generate.ts").output, new RegExp(`must have ${action} of atoi_inbox once`));
    }
    copy.write(NOTES_PATH, JSON.stringify({ ...notes, atoi_inbox: { ...atoi_inbox, keptFromEarlierVersion: ["keep"] } }));
    assert.match(copy.run("tooling/generate.ts").output, /has keep of atoi_inbox as kept from an earlier version/);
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
