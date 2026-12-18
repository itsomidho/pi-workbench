import { workbenchPaths } from "../scripts/workbench-paths.mjs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { searchMemoryForCwd, readMemoryRecordForCwd } from "../scripts/memory-service.mjs";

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

export default function (pi: ExtensionAPI) {
  pi.registerTool({
    name: "memory_search",
    label: "Memory search",
    description: "Read-only, project-scoped search of local task memory using the session working directory. Inactive until explicitly activated for the session.",
    parameters: searchSchema as any,
    defaultActive: false,
    async execute(_id: any, params: any, signal: any, _update: any, ctx: any) {
      if (signal?.aborted) throw new Error("Memory request cancelled.");
      try {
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
    description: "Read-only inspection of one stored local memory record and its source status using the session working directory. Inactive until explicitly activated for the session.",
    parameters: readSchema as any,
    defaultActive: false,
    execute(_id: any, params: any, signal: any, _update: any, ctx: any) {
      if (signal?.aborted) throw new Error("Memory request cancelled.");
      try {
        const recordId = requireParam(params, "recordId");
        if (recordId.length > 128) throw new Error("Invalid record identifier");
        const paths = workbenchPaths();
        return toolResult(readMemoryRecordForCwd(paths.memory, paths.tasks, requireCwd(ctx), recordId));
      } catch (error) { throw safeError(error); }
    },
  });
}
