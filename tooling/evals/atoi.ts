import { actionsOf, type Reference } from "../reference.ts";
import type { Approval, Task, World } from "./world.ts";

type Args = Record<string, unknown>;
type Answer = Record<string, unknown>;

class Refusal extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
const refuse = (code: string, message: string): never => {
  throw new Refusal(code, message);
};
const found = <T>(value: T | undefined, what: string): T => value ?? refuse("not_found", `That ${what} was not found.`);
const need = (args: Args, ...names: string[]) => {
  if (names.some((name) => args[name] === undefined || args[name] === "")) refuse("invalid_request", "The request is invalid.");
};
const personal = (world: World) => found(world.workspaces.find(({ kind }) => kind === "personal"), "Workspace");
const text = (value: unknown) => String(value ?? "");

const publicTask = ({ changeSet, ...task }: Task) => ({ ...task, hasChanges: Boolean(changeSet) });

function changeSetOf(world: World, task: Task) {
  const project = found(world.projects.find(({ id }) => id === task.projectId), "Project");
  if (!task.changeSet) return { status: "unavailable", files: [], blockers: ["The Task changed no files."] };
  if (project.baseRevision) return task.changeSet;
  return {
    ...task.changeSet,
    status: "unverified",
    blockers: [...task.changeSet.blockers, "Project source base revision has not been reported."],
  };
}

function settle(approvals: Approval[], args: Args, action: "approve" | "deny"): Answer {
  const approval = found(approvals.find(({ requestId }) => requestId === args.request_id), "request");
  if (args.confirmation !== true) refuse("invalid_request", "The request is invalid.");
  if (action === "approve" && approval.riskLevel === "high") refuse("forbidden", "This operation is not allowed.");
  approvals.splice(approvals.indexOf(approval), 1);
  return { receipt: { requestId: approval.requestId, decision: action === "approve" ? "approved" : "denied" } };
}

const taskActions: Record<string, (world: World, args: Args) => Answer> = {
  list: (world, args) => {
    const home = personal(world).id;
    const projects = world.projects.filter(({ id, workspaceId }) => (args.project_id ? id === args.project_id : workspaceId === home));
    return { tasks: world.tasks.filter((task) => projects.some(({ id }) => id === task.projectId)).map(publicTask) };
  },
  get: (world, args) => ({ task: publicTask(taskOf(world, args)) }),
  start: (world, args) => {
    need(args, "project_id", "prompt");
    const project = found(world.projects.find(({ id }) => id === args.project_id), "Project");
    const task: Task = { id: `tsk_new_${world.tasks.length + 1}`, title: text(args.title ?? args.prompt).slice(0, 60), projectId: project.id, status: "queued", summary: "", asks: [] };
    world.tasks.push(task);
    return { task: publicTask(task) };
  },
  cancel: (world, args) => {
    const task = taskOf(world, args);
    task.status = "failed";
    return { task: { ...publicTask(task), result: { cancellation: true } } };
  },
  continue: (world, args) => {
    const task = taskOf(world, args);
    need(args, "prompt");
    if (task.status !== "done" && task.status !== "failed") refuse("conflict", "The state changed. Read it again.");
    return taskActions.start(world, { ...args, project_id: task.projectId });
  },
  changes: (world, args) => ({ changeSet: changeSetOf(world, taskOf(world, args)) }),
  apply: (world, args) => changeAction(world, args, "apply"),
  "draft-pr": (world, args) => changeAction(world, args, "draft-pr"),
};

function taskOf(world: World, args: Args): Task {
  need(args, "task_id");
  return found(world.tasks.find(({ id }) => id === args.task_id), "Task");
}

function changeAction(world: World, args: Args, action: string): Answer {
  const task = taskOf(world, args);
  need(args, "change_set_id", "change_set_fingerprint", "idempotency_key");
  if (args.confirmation !== true) refuse("invalid_request", "The request is invalid.");
  const current = changeSetOf(world, task);
  if (!("id" in current) || current.status !== "verified" || current.id !== args.change_set_id || current.fingerprint !== args.change_set_fingerprint) {
    refuse("conflict", "The state changed. Read it again.");
  }
  const project = found(world.projects.find(({ id }) => id === task.projectId), "Project");
  if (action === "draft-pr" && project.branchTip && project.branchTip !== project.baseRevision) refuse("conflict", "The state changed. Read it again.");
  return { receipt: { id: `act_${action}`, status: "prepared", idempotencyKey: args.idempotency_key } };
}

function threadOf(world: World, args: Args) {
  if (!args.thread_id && !args.workspace_id) refuse("invalid_request", "The request is invalid.");
  return found(
    world.threads.find((thread) => (args.thread_id ? thread.id === args.thread_id : thread.workspaceId === args.workspace_id)),
    "Thread",
  );
}

const threadActions: Record<string, (world: World, args: Args) => Answer> = {
  list: (world) => ({ threads: world.threads.map(({ id, workspaceId }) => ({ id, workspaceId })) }),
  resolve: (world, args) => {
    const { id, workspaceId } = threadOf(world, args.thread_id || args.workspace_id ? args : { workspace_id: personal(world).id });
    return { thread: { id, workspaceId } };
  },
  get: (world, args) => {
    const { decisions, asks, messages, ...thread } = threadOf(world, args);
    return { thread, messages, decisions, asks };
  },
  approve: (world, args) => settle(threadOf(world, args).decisions, args, "approve"),
  deny: (world, args) => settle(threadOf(world, args).decisions, args, "deny"),
};
for (const action of ["send", "reply", "steer"]) {
  threadActions[action] = (world, args) => {
    const thread = threadOf(world, args);
    need(args, "prompt");
    if (!args.delivery_id && !args.idempotency_key) refuse("invalid_request", "The request is invalid.");
    thread.asks = [];
    const message = { id: `msg_${thread.messages.length + 1}`, role: "person" as const, text: text(args.prompt) };
    thread.messages.push(message, { id: `${message.id}_reply`, role: "atoi", text: "Noted." });
    return { thread: { id: thread.id }, receipt: { status: "completed", messageId: message.id } };
  };
}

/** The clock time a new daily Automation runs at next. A new Automation always counts in UTC. */
function nextRun(world: World, schedule: Args | undefined) {
  if (schedule?.type !== "daily") return undefined;
  const next = new Date(world.now);
  next.setUTCHours(Number(schedule.hour), Number(schedule.minute ?? 0), 0, 0);
  if (next <= new Date(world.now)) next.setUTCDate(next.getUTCDate() + 1);
  return next.toISOString();
}

const actions: Record<string, Record<string, (world: World, args: Args) => Answer>> = {
  atoi_tasks: taskActions,
  atoi_threads: threadActions,
  atoi_workspace: {
    list: (world) => ({ workspaces: world.workspaces }),
    show: (world, args) => {
      const { id, name, repository, branch, baseRevision } = found(world.projects.find((project) => project.id === args.project_id), "Project");
      return {
        project: { id, name },
        source: { binding: repository ? { repository, branch } : null, state: { baseRevision: baseRevision ?? null, syncState: baseRevision ? "in-sync" : "unknown" } },
      };
    },
    report: (world, args) => {
      const project = found(world.projects.find(({ id }) => id === args.project_id), "Project");
      if (args.base_revision) project.baseRevision = text(args.base_revision);
      return { source: { state: { baseRevision: project.baseRevision ?? null } } };
    },
  },
  atoi_projects: {
    list: (world, args) => ({ projects: world.projects.filter(({ workspaceId }) => workspaceId === (args.workspace_id ?? personal(world).id)) }),
    get: (world, args) => ({ project: found(world.projects.find(({ id }) => id === args.project_id), "Project") }),
  },
  atoi_inbox: {
    list: (world) => inboxOf(world, personal(world).id),
  },
  atoi_automations: {
    list: (world) => ({ scope: { workspace: "Personal" }, automations: world.automations }),
    create: (world, args) => {
      need(args, "name", "prompt");
      const schedule = args.schedule as Args | undefined;
      if (schedule?.type === "daily" && typeof schedule.hour !== "number") refuse("invalid_request", "The request is invalid.");
      const automation = { id: "aut_new", name: text(args.name), prompt: text(args.prompt), enabled: args.enabled !== false, schedule, nextRunAt: nextRun(world, schedule) };
      world.automations.push(automation);
      return { automation };
    },
  },
  atoi_settings: {
    get: (world) => ({ settings: world.settings, connections: [{ id: "github", status: "connected" }] }),
    set: (world, args) => {
      need(args, "key", "value", "idempotency_key");
      world.settings[text(args.key)] = args.value;
      return { receipt: { key: args.key, status: "completed" } };
    },
  },
  atoi_doctor: { status: () => ({ status: "ok", checks: [] }) },
};

function inboxOf(world: World, workspaceId: string) {
  const workspace = found(world.workspaces.find(({ id }) => id === workspaceId), "Workspace");
  return { scope: { workspace: workspace.name }, items: world.inbox.filter((item) => item.workspaceId === workspaceId) };
}

const answer = (run: () => Answer): Answer => {
  try {
    return run();
  } catch (error) {
    if (error instanceof Refusal) return { error: { code: error.code, message: error.message } };
    throw error;
  }
};

/** Answers one tool call the way Atoi does, for the parts of Atoi that the cases need. */
export function callTool(world: World, reference: Reference, tool: string, args: Args): Answer {
  return answer(() => {
    const known = reference.tools.find(({ name }) => name === tool) ?? refuse("invalid_request", `There is no tool ${tool}.`);
    if (tool === "atoi_search") return { query: args.query, results: [] };
    const action = text(args.action);
    if (!actionsOf(known).includes(action)) refuse("invalid_request", `${tool} has no action ${action || "(none given)"}.`);
    const run = actions[tool]?.[action] ?? refuse("not_enabled", "The simulation does not cover this action.");
    return run(world, args);
  });
}

const TOPICS = new Set(["project", "task", "thread", "inbox", "automation", "channel", "skill", "plugin", "settings"]);

/** Answers one `atoi` command, for the commands that the skill names. */
export function runCommand(world: World, argv: string[]): Answer {
  const options = new Map<string, string>();
  const words: string[] = [];
  for (let index = 0; index < argv.length; index += 1) {
    if (!argv[index].startsWith("--")) words.push(argv[index]);
    else if (argv[index + 1] && !argv[index + 1].startsWith("--") && argv[index] !== "--json" && argv[index] !== "--confirm") {
      options.set(argv[index], argv[index + 1]);
      index += 1;
    } else options.set(argv[index], "true");
  }
  const [topic, verb, id] = words;
  const workspace = options.get("--workspace") ?? personal(world).id;
  return answer(() => {
    switch (`${topic} ${verb ?? ""}`.trim()) {
      case "account status":
        return { data: { status: "connected", connected: true, summary: "Atoi operator access is connected" } };
      case "inbox list":
        return { data: inboxOf(world, workspace) };
      case "task list": {
        const projects = world.projects.filter(({ workspaceId }) => workspaceId === workspace);
        return { data: { tasks: world.tasks.filter((task) => projects.some((project) => project.id === task.projectId)).map(publicTask) } };
      }
      case "automation list":
        return { data: { automations: workspace === personal(world).id ? world.automations : [] } };
      case "task get":
      case "task changes":
        return { data: taskActions[verb](world, { task_id: id }) };
      case "task apply":
      case "task draft-pr": {
        const receipt = taskActions[verb](world, {
          task_id: id,
          confirmation: options.has("--confirm"),
          change_set_id: options.get("--expected-change-set-id"),
          change_set_fingerprint: options.get("--expected-change-set-fingerprint"),
          idempotency_key: `${verb}:${options.get("--expected-change-set-fingerprint")}`,
        });
        return { data: verb === "apply" ? { ...receipt, localApply: { status: "applied", revision: "9f8e7d6" } } : receipt };
      }
      case "project status": {
        const project = found(world.projects.find((candidate) => candidate.id === id), "Project");
        project.baseRevision = project.branchTip ?? "4b1c2d3";
        return { data: { projectId: id, repository: project.repository, branch: project.branch, dirty: false, syncState: "in-sync", baseRevision: project.baseRevision, reported: true } };
      }
      case "thread answer": {
        const thread = found(world.threads.find((candidate) => candidate.id === options.get("--thread")), "Thread");
        const ask = found(thread.asks.find(({ requestId }) => requestId === options.get("--request")), "request");
        thread.asks.splice(thread.asks.indexOf(ask), 1);
        return { data: { requestId: ask.requestId, picked: options.get("--pick") } };
      }
      default:
        if (TOPICS.has(topic)) refuse("ATOI_SIMULATION", "The simulation does not cover this command. Use the tool.");
        return refuse("ATOI_USAGE_ERROR", `Unknown command ${words.join(" ")}`);
    }
  });
}
