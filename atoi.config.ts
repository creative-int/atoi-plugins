export type AtoiPluginsConfig = {
  marketplace: {
    name: string;
    displayName: string;
    description: string;
    owner: { name: string; email: string; url: string };
  };
  plugin: {
    name: string;
    dir: string;
    version: string;
    displayName: string;
    description: string;
    homepage: string;
    repository: string;
    license: string;
    keywords: string[];
    logo: string;
  };
  claudeCode: {
    category: string;
  };
  codex: {
    category: string;
    installation: "AVAILABLE" | "INSTALLED_BY_DEFAULT" | "NOT_AVAILABLE";
    authentication: "ON_INSTALL" | "ON_USE";
    shortDescription: string;
    longDescription: string;
    capabilities: string[];
    defaultPrompt: string[];
  };
  mcp: {
    /**
     * `local` starts the Atoi CLI's bridge on the person's computer. `hosted` connects to
     * `door.resource`, and verify refuses it without a recent proof of that address.
     */
    transport: "local" | "hosted";
    server: string;
    command: string;
    args: string[];
  };
  cli: {
    /** The one install route that works for everyone. The CLI is not on public npm. */
    install: string;
  };
  registry: {
    /** At most 100 characters, a limit of the MCP registry schema. */
    description: string;
  };
  /** The hosted address of Atoi's tools. */
  door: {
    resource: string;
    scope: string;
  };
};

export const atoiConfig: AtoiPluginsConfig = {
  marketplace: {
    name: "atoi",
    displayName: "Atoi",
    description: "Atoi's first-party agent plugins.",
    owner: {
      name: "creative-int",
      email: "support@creative-int.com",
      url: "https://atoi.app",
    },
  },
  plugin: {
    name: "atoi",
    dir: "plugins/atoi",
    version: "0.4.0",
    displayName: "Atoi",
    description:
      "Work in Atoi from your coding agent: read and write in your Workspaces' Threads, run Tasks and review their changes and proof, search, and answer what waits in your Inbox.",
    homepage: "https://atoi.app",
    repository: "https://github.com/creative-int/atoi-plugins",
    license: "MIT",
    keywords: [
      "atoi",
      "mcp",
      "agent-skills",
      "projects",
      "workspaces",
      "tasks",
      "threads",
    ],
    logo: "./assets/logo.png",
  },
  claudeCode: {
    category: "productivity",
  },
  codex: {
    category: "Developer Tools",
    installation: "AVAILABLE",
    authentication: "ON_USE",
    shortDescription: "Work in Atoi from the agent you are already in",
    longDescription:
      "Your Atoi account in Codex: Workspaces and Projects, the Thread each Workspace keeps with Atoi's agent, Tasks with change sets and proof, search, Inbox decisions, Ideas, plans, automations, channels, skills, settings and usage. Codex works with your Atoi login and acts as you, so keep tool approval on for calls that change something. Atoi lets only you approve what it marks as high risk, and only in Atoi. Your agent can approve other requests after your yes. Needs the Atoi CLI.",
    capabilities: ["Read", "Write"],
    defaultPrompt: [
      "What is waiting for me in my Atoi Inbox?",
      "Start an Atoi Task that audits this project without changing it.",
      "Show me the changes from my latest Atoi Task.",
    ],
  },
  mcp: {
    transport: "local",
    server: "atoi",
    command: "atoi",
    args: ["mcp", "serve"],
  },
  cli: {
    install: "curl -fsSL https://atoi.app/install.sh | bash",
  },
  registry: {
    description: "Work in your Atoi Workspaces, Projects, Threads and Tasks from your coding agent.",
  },
  door: {
    resource: "https://atoi.app/api/mcp",
    scope: "operator",
  },
};

export default atoiConfig;
