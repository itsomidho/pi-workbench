import { workbenchPaths } from "../scripts/workbench-paths.mjs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { resolveMemoryProject, searchMemoryForCwd, readMemoryRecordForCwd } from "../scripts/memory-service.mjs";

const MEMORY_TOOLS = ["memory_search", "memory_read"] as const;
const outputLimit = 16 * 1024;
const errorLimit = 300;

const searchSchema = {
  type: "object",
  properties: { query: { type: "string", minLength: 1, maxLength: 200 } },
  required: ["query"],
  additionalProperties: false,
};
const readSchema = {
  type: "object",
  properties: { recordId: { type: "string", minLength: 1, maxLength: 128 } },
  required: ["recordId"],
  additionalProperties: false,
};

type SessionState = { active: boolean; projectId: string | null };

function requireParam(params: any, key: string): string {
  if (!params || typeof params !== "object" || Array.isArray(params)) throw new Error("Invalid tool parameters");
  const keys = Object.keys(params);
  if (keys.length !== 1 || keys[0] !== key) throw new Error("Invalid tool parameters");
  const value = params[key];
  if (typeof value !== "string" || !value) throw new Error("Invalid tool parameters");
  return value;
}

function requireCwd(ctx: any): string {
  if (!ctx || typeof ctx.cwd !== "string" || !ctx.cwd) throw new Error("Session working directory is unavailable");
  return ctx.cwd;
}

function safeError(error: unknown): Error {
  const raw = error instanceof Error ? error.message : "Memory request failed";
  const text = raw.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, errorLimit);
  return new Error(text || "Memory request failed");
}

function toolResult(value: any) {
  const text = JSON.stringify(value);
  if (Buffer.byteLength(text, "utf8") > outputLimit) throw new Error("Memory tool output exceeds its budget");
  return { content: [{ type: "text" as const, text }], details: value };
}

function notify(ctx: any, text: string, level: "info" | "warning" | "error" = "info") {
  try { ctx?.ui?.notify?.(text, level); } catch {}
}

function providerLabel(ctx: any): string {
  const provider = ctx?.model?.provider, id = ctx?.model?.id;
  return typeof provider === "string" && typeof id === "string" ? `${provider}/${id}` : "the active model provider";
}

function removeActiveMemoryTools(pi: any) {
  if (typeof pi.getActiveTools !== "function" || typeof pi.setActiveTools !== "function") return;
  const current = pi.getActiveTools();
  if (!Array.isArray(current)) return;
  const next = current.filter((name: string) => !MEMORY_TOOLS.includes(name as any));
  if (next.length !== current.length) pi.setActiveTools(next);
}

function deactivate(pi: any, state: SessionState) {
  state.active = false;
  state.projectId = null;
  try { removeActiveMemoryTools(pi); } catch { /* Guard remains false even if tool removal fails. */ }
}

function appendAudit(pi: any, event: string, projectId: string | null) {
  try {
    if (typeof pi.appendEntry !== "function") return;
    pi.appendEntry("workbench-memory-tools", {
      event, projectId, tools: [...MEMORY_TOOLS], at: new Date().toISOString(),
    });
  } catch { /* Audit metadata is best effort and contains no memory content. */ }
}

export default function (pi: ExtensionAPI) {
  const session: SessionState = { active: false, projectId: null };

  pi.registerTool({
    name: "memory_search",
    label: "Memory search",
    description: "Read-only, project-scoped search of local task memory using the session working directory. Inactive until explicitly activated with consent for the session.",
    parameters: searchSchema as any,
    defaultActive: false,
    async execute(_id: any, params: any, signal: any, _update: any, ctx: any) {
      if (signal?.aborted) throw new Error("Memory request cancelled.");
      try {
        if (!session.active) throw new Error("Memory tools are disabled for this session; run /memory-tools on and confirm.");
        const query = requireParam(params, "query");
        if (query.length > 200) throw new Error("Search query must be at most 200 characters");
        const paths = workbenchPaths();
        return toolResult(await searchMemoryForCwd(paths.memory, paths.tasks, requireCwd(ctx), query));
      } catch (error) { throw safeError(error); }
    },
  });

  pi.registerTool({
    name: "memory_read",
    label: "Memory read",
    description: "Read-only inspection of one stored local memory record and its source status using the session working directory. Inactive until explicitly activated with consent for the session.",
    parameters: readSchema as any,
    defaultActive: false,
    execute(_id: any, params: any, signal: any, _update: any, ctx: any) {
      if (signal?.aborted) throw new Error("Memory request cancelled.");
      try {
        if (!session.active) throw new Error("Memory tools are disabled for this session; run /memory-tools on and confirm.");
        const recordId = requireParam(params, "recordId");
        if (recordId.length > 128) throw new Error("Invalid record identifier");
        const paths = workbenchPaths();
        return toolResult(readMemoryRecordForCwd(paths.memory, paths.tasks, requireCwd(ctx), recordId));
      } catch (error) { throw safeError(error); }
    },
  });

  pi.registerCommand("memory-tools", {
    description: "Enable or disable read-only memory tools for this session after visible consent",
    getArgumentCompletions: (prefix: string) => {
      const actions = ["status", "on", "off"].filter(action => action.startsWith(prefix.trim().toLowerCase()));
      return actions.length ? actions.map(value => ({ value, label: value })) : null;
    },
    handler: async (args: string, ctx: any) => {
      const action = args.trim().toLowerCase().split(/\s+/)[0] || "status";
      if (action === "status") {
        notify(ctx, session.active ? `Memory tools active for this session (project ${session.projectId}).` : "Memory tools are inactive for this session.", "info");
        return;
      }
      if (action === "off" || action === "disable") {
        const previousProject = session.projectId, wasActive = session.active;
        deactivate(pi, session);
        if (wasActive) appendAudit(pi, "deactivated", previousProject);
        notify(ctx, "Memory tools disabled for this session.", "info");
        return;
      }
      if (action !== "on" && action !== "enable") {
        notify(ctx, "Usage: /memory-tools [status|on|off]", "warning");
        return;
      }
      if (session.active) {
        notify(ctx, `Memory tools are already active for this session (project ${session.projectId}).`, "info");
        return;
      }
      let project;
      try {
        project = resolveMemoryProject(workbenchPaths().memory, requireCwd(ctx));
      } catch (error) {
        notify(ctx, `Cannot enable memory tools: ${safeError(error).message}`, "error");
        return;
      }
      if (!ctx?.hasUI || typeof ctx?.ui?.confirm !== "function") {
        notify(ctx, "Cannot enable memory tools without a visible confirmation UI.", "error");
        return;
      }
      let confirmed = false;
      try {
        confirmed = await ctx.ui.confirm(
          "Enable read-only memory tools?",
          `Project: ${project.projectId}\nTools: memory_search, memory_read\nProvider: ${providerLabel(ctx)}\n\nRetrieved memory excerpts will be added to this session's model conversation and may be sent to the active model provider, including local providers. Activation is session-only and resets inactive on new, resumed, or restarted sessions. Continue?`
        );
      } catch (error) {
        notify(ctx, `Cannot enable memory tools: ${safeError(error).message}`, "error");
        return;
      }
      if (!confirmed) {
        notify(ctx, "Memory tools remain disabled for this session.", "info");
        return;
      }
      try {
        if (typeof pi.getActiveTools !== "function" || typeof pi.setActiveTools !== "function") {
          throw new Error("Pi tool activation is unavailable");
        }
        const current = pi.getActiveTools();
        if (!Array.isArray(current)) throw new Error("Pi active tool list is unavailable");
        pi.setActiveTools([...new Set([...current, ...MEMORY_TOOLS])]);
        session.active = true;
        session.projectId = project.projectId;
        appendAudit(pi, "activated", project.projectId);
        notify(ctx, `Memory tools enabled for this session (project ${project.projectId}).`, "info");
      } catch (error) {
        deactivate(pi, session);
        notify(ctx, `Cannot enable memory tools: ${safeError(error).message}`, "error");
      }
    },
  });

  // New, resumed, or restarted sessions always begin inactive. This only
  // removes model exposure; tools also refuse execution unless session.active.
  pi.on("session_start", () => { deactivate(pi, session); });
}
