import { basename } from "node:path";
import { hideSecrets, withoutBlocks } from "./secrets.js";
import { among, folder, idOf, plain, word } from "./words.js";

/** Event format v0: one shape for every connector. */
export type AgentEvent = {
  v: 0;
  id?: number;
  ts: number;
  /** Which agent tool: an id from tools.ts, or the name an own agent gave itself. "agentreins" for what the office did. */
  source: string;
  project: string;
  session_id: string;
  agent_id: string;
  agent_type?: string;
  type: EventType;
  hook?: string;
  tool?: string;
  summary?: string;
  decision?: "allow" | "advise" | "deny" | "stop" | null;
  reason?: string;
  /** Set when a brake steps in. `first`: it hasn't said anything to this agent about this yet. Saved as a brake of its own, see Store.saveBrake(). */
  brake?: { kind: BrakeKind; first: boolean };
};

export type BrakeKind = "loop" | "limit" | "budget";

export type EventType =
  | "prompt"
  | "agent_start"
  | "agent_stop"
  | "tool_call"
  | "tool_result"
  | "tool_error"
  | "permission"
  | "loop" // the same call again and again: held for the user, or refused if decision is "deny"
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
/** Codex uses the same names, but has no separate event for a failed tool. */
export const CODEX_HOOK_EVENTS = CLAUDE_HOOK_EVENTS.filter((e) => e !== "PostToolUseFailure");

const MAX_SUMMARY = 200;

/** Turn a hook's JSON into an event. The fields are Claude Code's; dialects.ts brings what other tools send into that shape. */
export function normalizeHook(raw: any, source: string, projectOverride?: string): AgentEvent {
  const hook = word(raw?.hook_event_name), cwd = folder(raw?.cwd);
  return {
    v: 0,
    ts: Date.now() / 1000,
    source,
    project: word(projectOverride) ?? word(cwd && basename(cwd)) ?? "unknown",
    session_id: idOf(str(raw?.session_id)) ?? "unknown",
    agent_id: idOf(str(raw?.agent_id)) ?? "main",
    agent_type: word(raw?.agent_type),
    type: (!isReport(raw) && among(TYPE_BY_HOOK, hook ?? "")) || "other",
    hook,
    tool: word(raw?.tool_name, 200),
    summary: relativize(summarize(raw), cwd ?? undefined),
  };
}

/** Claude Code also submits a "prompt" when a background agent reports back. That isn't the user speaking. */
const isReport = (raw: any) => raw?.hook_event_name === "UserPromptSubmit" && /^\s*<task-notification>/.test(raw.prompt);

/** One short line describing what the tool call does, e.g. the Bash command or the file path. */
export function summarize(raw: any): string | undefined {
  if (isReport(raw)) return "A background agent reported back";
  if (raw?.hook_event_name === "UserPromptSubmit") return clip(str(raw.prompt));
  if (raw?.hook_event_name === "SessionEnd") return clip(str(raw.reason));
  const input = raw?.tool_input;
  if (!input || typeof input !== "object") return undefined;
  if (raw.tool_name === "apply_patch") return clip(patchedFiles(str(input.command)));
  for (const key of ["command", "file_path", "notebook_path", "pattern", "url", "query", "description", "subagent_type", "path"]) {
    const v = str(input[key]);
    if (v) return clip(key === "command" ? withoutBlocks(v) : v);
  }
  const first = Object.values(input).find((v) => typeof v === "string") as string | undefined;
  return clip(first);
}

/** The files a patch touches, in Codex's way of writing one or else git's. What it changes in them isn't saved. */
function patchedFiles(patch: string | undefined): string | undefined {
  const files = (line: RegExp) => [...(patch ?? "").matchAll(line)].map((m) => m[1].trim()).join(", ");
  return files(/^\*\*\* (?:Add|Update|Delete) File: (.+)$/gm) || files(/^\+\+\+ (?:b\/)?(.+)$/gm) || undefined;
}

/** Show paths inside the project as relative paths, so the interesting part fits on one line. */
function relativize(summary: string | undefined, cwd: string | undefined): string | undefined {
  if (!summary || !cwd) return summary;
  const sep = cwd.includes("\\") ? "\\" : "/";
  const base = cwd.endsWith(sep) ? cwd : cwd + sep;
  return summary.split(base).join("");
}

/** On one line, not too long, and without passwords. */
export function clip(s: unknown): string | undefined {
  if (typeof s !== "string" || !s) return undefined;
  const one = hideSecrets(plain(s).replace(/\s+/g, " ").trim()); // before it's cut, or half a password is left over
  return one.length > MAX_SUMMARY ? one.slice(0, MAX_SUMMARY - 1) + "…" : one;
}

function str(v: unknown): string | undefined {
  return typeof v === "string" && v.length > 0 ? v : undefined;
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
        const session_id = idOf(str(a["session.id"]));
        if (!session_id) continue;
        out.push({
          session_id,
          agent_id: idOf(str(a["agent_id"])) ?? "main",
          model: word(a["model"]),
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
