import assert from "node:assert/strict";
import { test } from "node:test";

import { withCopy, type Copy } from "./plant.ts";

/**
 * Plants one mistake in a copy of the repository and expects a check to fail and name it.
 * A plant in atoi.config.ts is generated first: the drift check would catch it otherwise,
 * and the point is whether anything notices once the files agree with each other.
 */
function refuses(title: string, plant: (copy: Copy) => void, message: RegExp) {
  test(`verify refuses ${title}`, () => {
    withCopy((copy) => {
      plant(copy);
      const generated = copy.run("tooling/generate.ts");
      const smoke = generated.code === 0 ? copy.run("tooling/smoke.ts") : generated;
      assert.notEqual(smoke.code, 0, `nothing noticed ${title}`);
      assert.match(smoke.output, message);
    });
  });
}

test("the unchanged tree passes, so a refusal below comes from the plant", () => {
  withCopy((copy) => {
    assert.deepEqual(copy.run("tooling/generate.ts", "--check"), { code: 0, output: "generated files are current.\n" });
    const smoke = copy.run("tooling/smoke.ts");
    assert.equal(smoke.code, 0, smoke.output);
  });
});

test("the drift check refuses a package version that differs from the config", () => {
  withCopy((copy) => {
    copy.replace("package.json", `"version": "${JSON.parse(copy.read("package.json")).version}"`, '"version": "9.9.9"');
    const drift = copy.run("tooling/generate.ts", "--check");
    assert.equal(drift.code, 1);
    assert.match(drift.output, /stale: package\.json/);
  });
});

refuses(
  "a bridge command that is not `atoi mcp serve`",
  (copy) => copy.replace("atoi.config.ts", 'command: "atoi"', 'command: "atoi-typo"'),
  /the bridge must be `atoi mcp serve`/,
);
