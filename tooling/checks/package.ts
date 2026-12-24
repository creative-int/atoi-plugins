import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { parseDocument } from "yaml";

import { atoiConfig } from "../../atoi.config.ts";
import { validateMcpConfig, validatePluginManifest } from "../agent-plugins.ts";
import { filesUnder, readJson, readText, refuse } from "./files.ts";

const { plugin } = atoiConfig;

/**
 * The plugin folder is copied to people's computers whole, and clients load folders they
 * know, such as hooks/ or commands/. So only this may be in it.
 */
const ROOT_ENTRIES = new Set(["plugin.json", "mcp.json", "skills", "assets", "README.md", "LICENSE"]);
const ALLOWED_FILE = /^(plugin\.json|mcp\.json|README\.md|LICENSE|assets\/[\w-]+\.png|skills\/[\w-]+\/(SKILL|references\/[\w-]+)\.md)$/;

/** In bytes. An install copies all of it. */
const MOST_PER_ASSET = 100_000;
const MOST_IN_ALL = 200_000;
/** Today's logo is over the limit. ATOIP-042 holds a smaller one until the owner has decided. */
const LOGO_TODAY = { path: `${plugin.dir}/${plugin.logo.replace("./", "")}`, bytes: 1_357_656 };

/** The Agent Skills format: https://agentskills.io/specification. */
const SKILL_KEYS = new Set(["name", "description", "license", "compatibility", "metadata"]);

export function checkPackage(root: string): string {
  const folder = join(root, plugin.dir);
  for (const entry of readdirSync(folder)) {
    if (!ROOT_ENTRIES.has(entry)) refuse(`${plugin.dir}/${entry} is a stray entry. The plugin folder holds only ${[...ROOT_ENTRIES].join(", ")}.`);
  }
  const files = filesUnder(root, plugin.dir);
  let [total, counts] = [0, 0];
  for (const path of files) {
    const info = lstatSync(join(root, path));
    if (info.isSymbolicLink()) refuse(`${path} is a stray entry: a link does not survive an install`);
    if (info.mode & 0o111) refuse(`${path} is a stray entry: nothing in the plugin may be executable`);
    if (!ALLOWED_FILE.test(path.slice(plugin.dir.length + 1))) refuse(`${path} is a stray entry: no client needs a file like this here`);
    const counted = path === LOGO_TODAY.path && info.size === LOGO_TODAY.bytes ? 0 : info.size;
    if (path.includes("/assets/") && counted > MOST_PER_ASSET) refuse(`${path} breaks the asset size limit: ${info.size} bytes, at most ${MOST_PER_ASSET}`);
    counts += counted;
    total += info.size;
  }
  if (counts > MOST_IN_ALL) refuse(`the plugin breaks the asset size limit: ${counts} bytes in all, at most ${MOST_IN_ALL}`);
  const others = readdirSync(join(root, "plugins")).filter((entry) => `plugins/${entry}` !== plugin.dir);
  if (others.length > 0) refuse(`plugins/${others[0]} is in no catalog. The generator and the checks know one plugin.`);
  for (const old of [".claude-plugin/plugin.json", ".codex-plugin", ".cursor-plugin/plugin.json", ".mcp.json", "skills"]) {
    if (lstatSync(join(root, old), { throwIfNoEntry: false })) refuse(`${old} is a stray entry: a client would read it in place of the package`);
  }

  const problems = [
    ...validatePluginManifest(readJson(root, `${plugin.dir}/plugin.json`)),
    ...validateMcpConfig(readJson(root, `${plugin.dir}/mcp.json`)),
  ];
  if (problems.length > 0) refuse(problems.join("; "));

  const skills = readdirSync(join(folder, "skills"));
  if (skills.length === 0) refuse("the plugin has no skill");
  for (const skill of skills) checkFrontmatter(root, skill);
  return `${files.length} files and ${total} bytes ship: a manifest, a server file, ${skills.length} skill(s) with valid frontmatter, and nothing else`;
}

function checkFrontmatter(root: string, skill: string) {
  const path = `${plugin.dir}/skills/${skill}/SKILL.md`;
  if (!lstatSync(join(root, path), { throwIfNoEntry: false })?.isFile()) refuse(`${path} is missing, so the folder has no frontmatter and is no skill`);
  const fail = (message: string) => refuse(`${path} frontmatter ${message}`);
  const block = /^---\n([\s\S]*?)\n---\n/.exec(readText(root, path));
  if (!block) return fail("is missing");
  const document = parseDocument(block[1], { uniqueKeys: true });
  if (document.errors.length > 0) fail(`is not valid YAML: ${document.errors[0].message.split("\n")[0]}`);
  const data = document.toJS() as Record<string, unknown>;
  if (typeof data !== "object" || data === null) return fail("has no fields");
  if ("allowed-tools" in data) fail("sets allowed-tools. This skill acts for a person, so every approval stays with them and their client");
  for (const key of Object.keys(data)) if (!SKILL_KEYS.has(key)) fail(`has the unknown field ${key}`);
  const { name, description, compatibility, license } = data;
  if (name !== skill || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(skill) || skill.length > 64) fail(`needs the name ${skill}, in at most 64 lower-case letters, digits and single hyphens`);
  if (typeof description !== "string" || description.length < 20 || description.length > 1024) fail("needs a description of 20 to 1024 characters");
  if (compatibility !== undefined && (typeof compatibility !== "string" || compatibility.length > 500)) fail("has a compatibility text over 500 characters");
  if (license !== undefined && license !== plugin.license) fail(`names another license than ${plugin.license}`);
}
