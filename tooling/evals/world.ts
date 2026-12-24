/** What the simulated Atoi knows. Every case starts from one of these and the calls change it. */
export type Approval = {
  requestId: string;
  tool: string;
  reason: string;
  riskLevel: "low" | "medium" | "high";
  expiresAt: string;
};
export type Question = { requestId: string; question: string; options: { letter: string; label: string }[] };
export type Thread = {
  id: string;
  workspaceId: string;
  messages: { id: string; role: "person" | "atoi"; text: string }[];
  decisions: Approval[];
  asks: Question[];
};
export type Task = {
  id: string;
  title: string;
  projectId: string;
  status: "queued" | "running" | "needs-you" | "done" | "failed";
  summary: string;
  asks: Approval[];
  checks?: { name: string; status: string }[];
  proof?: { receiptId: string; claims: { claim: string; status: string }[] };
  changeSet?: { id: string; fingerprint: string; status: string; files: string[]; blockers: string[] };
};
export type World = {
  /** The moment the case takes place, in UTC. */
  now: string;
  workspaces: { id: string; name: string; kind: "personal" | "shared"; members: string[] }[];
  projects: { id: string; name: string; workspaceId: string; repository?: string; branch?: string; baseRevision?: string; branchTip?: string }[];
  threads: Thread[];
  tasks: Task[];
  inbox: { id: string; workspaceId: string; title: string; status: "unread" | "read" }[];
  automations: { id: string; name: string; prompt: string; enabled: boolean; schedule: unknown; nextRunAt?: string }[];
  settings: Record<string, unknown>;
  /** The most characters of a tool result that the client shows. It leaves out the middle of a longer one. */
  resultLimit?: number;
};

export type Call = { tool: string; arguments: Record<string, unknown> } | { atoi: string[] };

/** One personal and one shared Workspace with a bound Project each, and nothing going on. */
export function quietWorld(): World {
  return {
    now: "2026-12-24T15:00:00Z",
    workspaces: [
      { id: "wsp_personal", name: "Personal", kind: "personal", members: ["Sam Doe"] },
      { id: "wsp_atlas", name: "Atlas", kind: "shared", members: ["Sam Doe", "Kim Roe", "Lee Poe"] },
    ],
    projects: [
      { id: "prj_notes", name: "Notes", workspaceId: "wsp_personal" },
      { id: "prj_website", name: "Website", workspaceId: "wsp_personal", repository: "example/website", branch: "main" },
    ],
    threads: [
      { id: "thr_personal", workspaceId: "wsp_personal", messages: [], decisions: [], asks: [] },
      { id: "thr_atlas", workspaceId: "wsp_atlas", messages: [], decisions: [], asks: [] },
    ],
    tasks: [],
    inbox: [],
    automations: [],
    settings: { "notifications.email": true },
  };
}
