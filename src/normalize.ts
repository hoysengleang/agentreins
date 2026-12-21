import { basename } from "node:path";

/** Event format v0: one shape for every connector. */
export type AgentEvent = {
  v: 0;
  id?: number;
  ts: number;
  source: "claude-code" | "agentreins";
  project: string;
  session_id: string;
  agent_id: string;
  agent_type?: string;
  type: EventType;
  hook?: string;
  tool?: string;
  summary?: string;
  decision?: "allow" | "deny" | "block" | "stop" | null;
  reason?: string;
};

export type EventType =
  | "prompt"
  | "agent_start"
  | "agent_stop"
  | "tool_call"
  | "tool_result"
  | "tool_error"
  | "permission"
  | "stop"
  | "session_end"
  | "budget"
  | "approval"
  | "other";

const TYPE_BY_HOOK: Record<string, EventType> = {
  UserPromptSubmit: "prompt",
  SubagentStart: "agent_start",
  SubagentStop: "agent_stop",
  PreToolUse: "tool_call",
  PostToolUse: "tool_result",
  PostToolUseFailure: "tool_error",
  PermissionRequest: "permission",
  Stop: "stop",
  SessionEnd: "session_end",
};

/** The Claude Code hook events agentreins listens to. */
export const CLAUDE_HOOK_EVENTS = Object.keys(TYPE_BY_HOOK);

const MAX_SUMMARY = 200;

export function normalizeClaude(raw: any, projectOverride?: string): AgentEvent {
  const hook = typeof raw?.hook_event_name === "string" ? raw.hook_event_name : undefined;
  return {
    v: 0,
    ts: Date.now() / 1000,
    source: "claude-code",
    project: cleanProject(projectOverride) ?? cleanProject(raw?.cwd ? basename(raw.cwd) : undefined) ?? "unknown",
    session_id: str(raw?.session_id) ?? "unknown",
    agent_id: str(raw?.agent_id) ?? "main",
    agent_type: str(raw?.agent_type),
    type: (hook && TYPE_BY_HOOK[hook]) || "other",
    hook,
    tool: str(raw?.tool_name),
    summary: relativize(summarize(raw), str(raw?.cwd)),
  };
}

/** One short line describing what the tool call does, e.g. the Bash command or the file path. */
export function summarize(raw: any): string | undefined {
  if (raw?.hook_event_name === "UserPromptSubmit") return clip(str(raw.prompt));
  if (raw?.hook_event_name === "SessionEnd") return clip(str(raw.reason));
  const input = raw?.tool_input;
  if (!input || typeof input !== "object") return undefined;
  for (const key of ["command", "file_path", "notebook_path", "pattern", "url", "query", "description", "subagent_type", "path"]) {
    const v = str(input[key]);
    if (v) return clip(v);
  }
  const first = Object.values(input).find((v) => typeof v === "string") as string | undefined;
  return clip(first);
}

/** Show paths inside the project as relative paths, so the interesting part fits on one line. */
function relativize(summary: string | undefined, cwd: string | undefined): string | undefined {
  if (!summary || !cwd) return summary;
  const base = cwd.endsWith("/") ? cwd : cwd + "/";
  return summary.split(base).join("");
}

function clip(s: string | undefined): string | undefined {
  if (!s) return undefined;
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > MAX_SUMMARY ? one.slice(0, MAX_SUMMARY - 1) + "…" : one;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
}

function cleanProject(p: string | undefined): string | undefined {
  if (!p) return undefined;
  const c = p.trim().slice(0, 100);
  return c.length > 0 ? c : undefined;
}

export type CostRecord = {
  session_id: string;
  agent_id: string;
  model?: string;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
};

/**
 * Pull per-request cost out of an OTLP/JSON logs export from Claude Code.
 * Only `api_request` events are used, and only the fields below are kept:
 * account ids, emails and everything else in the export are dropped here.
 */
export function costsFromOtlp(body: any): CostRecord[] {
  const out: CostRecord[] = [];
  for (const rl of arr(body?.resourceLogs)) {
    for (const sl of arr(rl?.scopeLogs)) {
      for (const lr of arr(sl?.logRecords)) {
        const a: Record<string, unknown> = {};
        for (const kv of arr(lr?.attributes)) {
          const v = kv?.value ?? {};
          a[kv?.key] = v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue;
        }
        if (a["event.name"] !== "api_request") continue;
        const session_id = str(a["session.id"]);
        if (!session_id) continue;
        out.push({
          session_id,
          agent_id: str(a["agent_id"]) ?? "main",
          model: str(a["model"]),
          cost_usd: num(a["cost_usd"]),
          input_tokens: num(a["input_tokens"]),
          output_tokens: num(a["output_tokens"]),
          cache_read_tokens: num(a["cache_read_tokens"]),
          cache_creation_tokens: num(a["cache_creation_tokens"]),
        });
      }
    }
  }
  return out;
}

function arr(v: unknown): any[] {
  return Array.isArray(v) ? v : [];
}

function num(v: unknown): number {
  const n = typeof v === "number" ? v : typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= 0 ? n : 0;
}
