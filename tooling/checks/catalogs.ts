import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { atoiConfig } from "../../atoi.config.ts";
import { readJson, readText, refuse } from "./files.ts";

type Json = Record<string, any>;

const KEBAB = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const VERSION = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z.-]+)?$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** The registry schema that server.json was compared with, on 2026-12-24. */
const REGISTRY_SCHEMA = "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json";

/** What the Atoi CLI reads to recognise this package before it installs it. Changing one breaks that command. */
const CLI_CONTRACT = {
  name: "io.github.creative-int/atoi",
  plugin: "atoi",
  author: "creative-int",
  folder: "plugins/atoi",
  repository: "https://github.com/creative-int/atoi-plugins",
  files: [
    "atoi.config.ts", "server.json", ".claude-plugin/marketplace.json", ".agents/plugins/marketplace.json",
    ".cursor-plugin/marketplace.json", "plugins/atoi/plugin.json", "plugins/atoi/mcp.json",
  ],
};

export function checkCatalogs(root: string): string {
  const { plugin } = atoiConfig;
  const need = (path: string, ok: unknown, message: string) => ok || refuse(`${path}: the catalog value is wrong: ${message}`);
  const text = (value: unknown, most = 1024): value is string => typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= most;
  const https = (value: unknown) => typeof value === "string" && URL.canParse(value) && new URL(value).protocol === "https:";

  // Clients refuse a path without the leading `./`, although it leads to the same place.
  const pluginPath = `./${plugin.dir}`;
  const manifestPath = `${plugin.dir}/plugin.json`;
  const manifest: Json = readJson(root, manifestPath);
  const shared = (path: string, entry: Json) => {
    need(path, KEBAB.test(entry.name) && entry.name === manifest.name, `the plugin's name must be ${manifest.name}`);
    need(path, VERSION.test(entry.version) && entry.version === manifest.version, `the version must be ${manifest.version}, written like 1.2.3`);
    need(path, text(entry.description), "the description must have 1 to 1024 characters");
    need(path, https(entry.homepage) && https(entry.repository), "homepage and repository must be https addresses");
    need(path, text(entry.license) && Array.isArray(entry.keywords) && entry.keywords.every((word: unknown) => text(word, 40)), "license and keywords must be filled in");
    need(path, text(entry.author?.name) && EMAIL.test(entry.author.email), "the author needs a name and an email address");
  };
  const only = (path: string, catalog: Json): Json => {
    need(path, KEBAB.test(catalog.name) && catalog.name === atoiConfig.marketplace.name, "the marketplace needs its name, in lower-case letters, digits and hyphens");
    need(path, Array.isArray(catalog.plugins) && catalog.plugins.length === 1, "it must list the one plugin");
    return catalog.plugins[0];
  };
  shared(manifestPath, manifest);

  const claudePath = ".claude-plugin/marketplace.json";
  const claude: Json = readJson(root, claudePath);
  const claudeEntry = only(claudePath, claude);
  shared(claudePath, claudeEntry);
  need(claudePath, text(claude.owner?.name) && EMAIL.test(claude.owner?.email) && text(claude.description), "it needs an owner with a name and an email address, and a description");
  need(claudePath, claudeEntry.source === pluginPath, `the source must be written ${pluginPath}`);
  need(claudePath, claudeEntry.mcpServers === "./mcp.json", "the server file must be written ./mcp.json");

  const codexPath = ".agents/plugins/marketplace.json";
  const codex: Json = readJson(root, codexPath);
  const codexEntry = only(codexPath, codex);
  need(codexPath, text(codex.interface?.displayName), "it needs a display name");
  need(codexPath, codexEntry.name === manifest.name, `the plugin's name must be ${manifest.name}`);
  need(codexPath, codexEntry.source?.source === "local" && codexEntry.source.path === pluginPath, `the source must be local, with the path written ${pluginPath}`);
  need(codexPath, ["AVAILABLE", "INSTALLED_BY_DEFAULT", "NOT_AVAILABLE"].includes(codexEntry.policy?.installation), "the installation policy is unknown");
  need(codexPath, ["ON_INSTALL", "ON_USE"].includes(codexEntry.policy?.authentication), "the authentication policy is unknown");

  const cursorPath = ".cursor-plugin/marketplace.json";
  const cursor: Json = readJson(root, cursorPath);
  const cursorEntry = only(cursorPath, cursor);
  shared(cursorPath, cursorEntry);
  need(cursorPath, text(cursor.owner?.name) && EMAIL.test(cursor.owner?.email), "it needs an owner with a name and an email address");
  need(cursorPath, cursorEntry.source === pluginPath, `the source must be written ${pluginPath}`);

  // Codex drops a listing field of the wrong type, and a starter prompt over 128 characters,
  // without a word. The lengths for the other texts are our own limits.
  const listing: Json = manifest.extensions?.["com.openai"]?.interface;
  need(manifestPath, typeof listing === "object" && listing !== null && !Array.isArray(listing), "the Codex interface must be an object");
  need(manifestPath, text(listing.displayName, 64) && text(listing.shortDescription, 128) && text(listing.longDescription, 1024) && text(listing.developerName, 64), "a Codex listing text is empty or too long");
  need(manifestPath, text(listing.category) && listing.category === codexEntry.category, "the Codex category must be the catalog's");
  need(manifestPath, Array.isArray(listing.capabilities) && listing.capabilities.every((value: unknown) => ["Interactive", "Read", "Write"].includes(value as string)), "the Codex capabilities must be a list of Interactive, Read and Write");
  need(manifestPath, https(listing.websiteURL), "the website must be an https address");
  need(manifestPath, Array.isArray(listing.defaultPrompt) && listing.defaultPrompt.length <= 3 && listing.defaultPrompt.every((prompt: unknown) => text(prompt, 128)), "Codex shows at most three starter prompts of at most 128 characters");

  // The logo is named in four places. They have to be the same picture.
  const logo = join(plugin.dir, plugin.logo);
  need(manifestPath, [listing.logo, listing.composerIcon].every((path) => typeof path === "string" && path.startsWith("./") && join(plugin.dir, path) === logo), "the logo must be written ./assets/...");
  need(cursorPath, cursorEntry.logo === logo, `the logo must be ${logo}`);
  need("README.md", readText(root, "README.md").includes(`<img src="${logo}"`), `the page must show ${logo}`);
  const image = lstatSync(join(root, logo), { throwIfNoEntry: false })?.isFile() ? readFileSync(join(root, logo)) : refuse(`${logo}: the catalog names a logo that is missing`);
  need(logo, image.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex")), "the logo is no PNG");
  const [width, height] = [image.readUInt32BE(16), image.readUInt32BE(20)];
  need(logo, width === height && width >= 256 && width <= 1024, `the logo must be square, from 256 to 1024 pixels wide, and is ${width} by ${height}`);

  checkServerJson(root, manifest);
  return `three catalogs, the Codex listing, server.json and the logo hold legal values for ${manifest.name} ${manifest.version}`;
}

function checkServerJson(root: string, manifest: Json) {
  const server: Json = readJson(root, "server.json");
  const fail = (message: string) => refuse(`server.json ${message}`);
  if (typeof server.description !== "string" || server.description.length < 1 || server.description.length > 100) fail("needs a description of 1 to 100 characters, a limit of the registry's schema");
  if (server.version !== manifest.version) fail(`needs the version ${manifest.version}`);
  if (server.$schema !== REGISTRY_SCHEMA) fail(`needs the $schema ${REGISTRY_SCHEMA}`);
  const contract = "breaks the CLI contract: `atoi plugin install` recognises this package by it. Talk to the Atoi product team first";
  if (server.name !== CLI_CONTRACT.name) fail(`has the name ${server.name}, which ${contract}`);
  if (server.repository?.url !== CLI_CONTRACT.repository) fail(`has the repository ${server.repository?.url}, which ${contract}`);
  if (manifest.name !== CLI_CONTRACT.plugin) refuse(`the plugin has the name ${manifest.name}, which ${contract}`);
  if (manifest.author?.name !== CLI_CONTRACT.author) refuse(`the plugin has the author ${manifest.author?.name}, which ${contract}`);
  if (atoiConfig.plugin.dir !== CLI_CONTRACT.folder) refuse(`the plugin is in ${atoiConfig.plugin.dir}, which ${contract}`);
  for (const path of CLI_CONTRACT.files) {
    if (!lstatSync(join(root, path), { throwIfNoEntry: false })) refuse(`${path} is missing, which ${contract}`);
  }
}
