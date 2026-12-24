import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";

export const CLI_PATH = "tooling/reference/cli-commands.json";

/** These answer `--help` with a list of verbs. The other topics are recorded by name only: some would start something, such as a login. */
const TOPICS_WITH_HELP = new Set([
  "account", "automation", "channel", "computer", "connector", "ideas", "inbox", "mcp", "plugin", "project", "repo", "search", "settings", "skill", "task", "thread", "workspace",
]);

export type CliCommands = {
  /** The version of the Atoi CLI that people can install, and that this list was read from. */
  version: string;
  /** Topics with their verbs. A verb has its options when the CLI's own help names them, and null when it does not. */
  topics: Record<string, Record<string, string[] | null>>;
  /** Options that the help leaves out and that somebody has tried. Kept by hand; a refresh leaves them alone. */
  confirmed: Record<string, string[]>;
  /** Commands that this version lists and that did not work when somebody tried them. Also kept by hand. */
  avoid: string[];
};

/** Asks an installed Atoi CLI for its commands. It reads help only, in an empty home, and starts nothing. */
export async function readCli(command: string): Promise<Omit<CliCommands, "confirmed" | "avoid">> {
  const home = mkdtempSync(join(tmpdir(), "atoi-cli-"));
  const ask = async (...args: string[]) => {
    const options = { timeout: 30_000, env: { PATH: process.env.PATH, HOME: home } };
    const { stdout, stderr } = await promisify(execFile)(command, args, options).catch((error) => {
      if (typeof error.code !== "number") throw error;
      return error as { stdout: string; stderr: string };
    });
    return stdout || stderr;
  };
  const askJson = async (...args: string[]) => JSON.parse(await ask(...args, "--json"));
  try {
    const [version, unknown] = await Promise.all([ask("--version"), askJson("no-such-command")]);
    // `workspace` has its own help and is missing from the CLI's list of commands.
    const listed = [...(unknown.error.message as string).matchAll(/^ {2}([a-z]+) {3,}\S/gm)].map((match) => match[1]);
    const topics = await Promise.all(
      [...new Set([...listed, "workspace"])].sort().map(async (topic) => {
        if (!TOPICS_WITH_HELP.has(topic)) return [topic, {}] as const;
        const verbs = (await askJson(topic, "--help")).data?.commands as string[] | undefined;
        if (!Array.isArray(verbs)) throw new Error(`atoi ${topic} --help --json gave no list of verbs`);
        const options = await Promise.all(
          verbs.map(async (verb) => {
            const summary: string = (await askJson(topic, verb, "--help")).data?.summary ?? "";
            const own = summary.includes(`atoi ${topic} ${verb}`);
            return [verb, own ? [...new Set(summary.match(/--[a-z][a-z-]*/g) ?? [])].sort() : null] as const;
          }),
        );
        return [topic, Object.fromEntries(options)] as const;
      }),
    );
    return { version: version.trim(), topics: Object.fromEntries(topics) };
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}
