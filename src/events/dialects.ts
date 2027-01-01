// Every agent tool has its own words for the same few things. This turns them into Claude Code's, which the rest of
// agentreins speaks. The answers go the other way in hooks/replies.ts.
import { basename } from "node:path";
import { TOOLS, toolAt, toolOf } from "../tools.js";
import { CLAUDE_HOOK_EVENTS, type CostRecord } from "./normalize.js";

type Raw = Record<string, any>;
/** What the address says besides the event: /hooks/any?agent=…&project=…&session=… */
export type Asked = { agent?: string; project?: string; session?: string };

/** Something is wrong with an event sent to /hooks/any. Whoever writes a connector gets to read what. */
export class BadEvent extends Error {}

/** Whose words an event is in. Cursor and Copilot also run the hooks they find in Claude Code's settings. */
export function voiceOf(door: string, raw: Raw): string {
  const tool = toolAt(door);
  if (tool?.id !== "claude-code") return tool?.id ?? "any";
  if (raw?.cursor_version) return "cursor";
  return typeof raw?.timestamp === "string" && !raw.transcript_path && !raw.permission_mode ? "copilot" : "claude-code";
}

/** The same event in Claude Code's words. Null if there's nothing in it for agentreins. */
export function translate(voice: string, raw: Raw, asked: Asked = {}): Raw | null {
  if (voice === "claude-code") return raw;
  return voice === "codex" ? fromCodex(raw) : voice === "any" ? fromAnyone(raw, asked) : fromTool(voice, raw);
}

/** Codex speaks Claude Code's words, but glues a group's name in front of the tools for its sub-agents: multi_agent_v1wait_agent. */
const GLUED = /^(?!mcp__)\w+?(spawn_agent|wait_agent|close_agent|resume_agent|interrupt_agent|list_agents|send_input|send_message|followup_task)$/;
function fromCodex(raw: Raw): Raw {
  const tool = GLUED.exec(str(raw?.tool_name) ?? "")?.[1];
  return tool ? { ...raw, tool_name: tool } : raw;
}

const lower = (names: Record<string, string>) => Object.fromEntries(Object.entries(names).map(([k, v]) => [k.toLowerCase(), v]));
const CLAUDE_EVENTS = lower(Object.fromEntries(CLAUDE_HOOK_EVENTS.map((e) => [e, e])));
/** Upper and lower case don't matter: Cursor says preToolUse, but PreToolUse in a hook it found in Claude Code's settings. */
const EVENTS = Object.fromEntries(TOOLS.map((t) => [t.id, { ...CLAUDE_EVENTS, ...lower(t.events) }]));

function fromTool(voice: string, raw: Raw): Raw | null {
  let event = EVENTS[voice]?.[String(raw?.hook_event_name ?? raw?.event).toLowerCase()];
  if (!event) return null;
  const me = raw.conversation_id ?? raw.session_id, lead = raw.calling_session_id ?? raw.parent_conversation_id;
  const isAgents = event === "SubagentStart" || event === "SubagentStop";
  if (voice === "droid" && event === "SubagentStart" && !lead) return null; // a lead's own session: we hear of it with its first prompt
  if (event === "PostToolUse" && raw.tool_response?.error) event = "PostToolUseFailure"; // Gemini has one event for both
  return {
    ...raw,
    hook_event_name: event,
    session_id: idOf(isAgents && lead ? lead : me),
    agent_id: idOf(raw.agent_id ?? raw.subagent_id ?? (isAgents && raw.calling_session_id ? me : undefined)),
    agent_type: raw.agent_type ?? raw.subagent_type ?? raw.agent_name,
    task: raw.task ?? raw.description,
    cwd: raw.cwd || raw.working_dir || raw.workspace_roots?.[0],
    prompt: raw.prompt ?? raw.message,
    tool_use_id: raw.tool_use_id ?? raw.tool_call_id,
    ...toolCall(raw.tool_name, raw.tool_input),
  };
}

// ---------- any other agent ----------

/** The events anyone can send. docs/CONNECT.md lists them; the other spellings are for people who guess. */
const OPEN: Record<string, string> = {
  prompt: "UserPromptSubmit", tool_call: "PreToolUse", tool_result: "PostToolUse", tool_error: "PostToolUseFailure", permission: "PermissionRequest",
  subagent_start: "SubagentStart", subagent_end: "SubagentStop", turn_end: "Stop", session_end: "SessionEnd", usage: "usage", alive: "alive",
};
const ALSO: Record<string, string> = { agent_start: "subagent_start", agent_end: "subagent_end", agent_stop: "subagent_end", subagent_stop: "subagent_end", stop: "turn_end", done: "turn_end" };

function fromAnyone(raw: Raw, asked: Asked): Raw {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new BadEvent(`Send one JSON object, for example {"event":"prompt","text":"Fix the login"}`);
  const said = String(raw.event ?? "").trim().toLowerCase().replace(/[\s-]+/g, "_"), event = ALSO[said] ?? said;
  if (!Object.hasOwn(OPEN, event)) throw new BadEvent(`${raw.event ? `Unknown event "${String(raw.event).slice(0, 40)}"` : `"event" is missing`}. Use one of: ${Object.keys(OPEN).join(", ")}`);
  const name = nameOf(raw.agent ?? asked.agent) ?? "agent", tool = toolOf(name.toLowerCase());
  // "codex" as a source means: came in through Codex's own hooks. Who else goes by that name is written "Codex".
  const agent = tool ? (tool.door === "any" ? tool.id : tool.name) : name, cwd = str(raw.cwd), project = str(raw.project) ?? str(asked.project) ?? (cwd && basename(cwd)) ?? agent, one = idOf(raw.subagent);
  if (/^(tool|permission)/.test(event) && !str(raw.tool)) throw new BadEvent(`"${event}" needs "tool", the name of the tool, for example "bash"`);
  if (event.startsWith("subagent") && !one) throw new BadEvent(`"${event}" needs "subagent", an id of your own for that sub-agent`);
  return {
    hook_event_name: one && event.endsWith("_end") ? "SubagentStop" : OPEN[event], agent, project, cwd,
    // Without a session of its own, an agent has one team per project.
    session_id: idOf(raw.session ?? asked.session) ?? idOf(`${agent} ${project}`),
    agent_id: one, agent_type: nameOf(raw.role), task: str(raw.task),
    prompt: str(raw.text), reason: str(raw.text), tool_use_id: idOf(raw.call),
    wait: num(raw.wait), always: str(raw.always), usage: usageOf(raw),
    ...toolCall(raw.tool, raw.input),
  };
}

export type Usage = Omit<CostRecord, "session_id" | "agent_id"> & { total: boolean };

/** What an agent says it used: for one request, or in total so far. */
function usageOf(raw: Raw): Usage | undefined {
  const n = (v: unknown) => Math.max(0, num(v) ?? 0);
  const [cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens] = [raw.cost_usd, raw.input_tokens, raw.output_tokens, raw.cache_read_tokens, raw.cache_write_tokens].map(n);
  if (!cost_usd && !input_tokens && !output_tokens && !cache_read_tokens && !cache_creation_tokens) return undefined;
  return { model: str(raw.model), cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens, total: raw.total === true };
}

/** A name to show. No control or invisible characters, or one agent could pass for another. */
const nameOf = (v: unknown) => (typeof v === "string" ? v : "").replace(/[\s\p{C}]+/gu, " ").trim().slice(0, 40).trim() || undefined;

/** The page writes "session:agent", so an id can't hold a colon. */
function idOf(v: unknown): string | undefined {
  const id = typeof v === "string" || typeof v === "number" ? String(v).trim().replace(/[\s:]+/g, "-").slice(0, 200) : "";
  return id || undefined;
}
const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : typeof v === "string" && v.trim() && Number.isFinite(Number(v)) ? Number(v) : undefined);

// ---------- tools ----------

/** The brakes, the warnings and the page know Claude Code's tool names. In lower case: every tool spells them its own way. */
const TOOL_NAMES: Record<string, string> = {
  bash: "Bash", shell: "Bash", sh: "Bash", terminal: "Bash", execute: "Bash", exec: "Bash", run_shell_command: "Bash", run_command: "Bash", run_terminal_cmd: "Bash", execute_command: "Bash",
  powershell: "PowerShell",
  read: "Read", read_file: "Read", view: "Read",
  write: "Write", write_file: "Write", create: "Write", create_file: "Write",
  edit: "Edit", edit_file: "Edit", replace: "Edit", replace_in_file: "Edit", str_replace: "Edit", str_replace_editor: "Edit", patch: "Edit", multiedit: "MultiEdit",
  apply_patch: "apply_patch", applypatch: "apply_patch",
  grep: "Grep", rg: "Grep", grep_search: "Grep", search_files: "Grep", glob: "Glob", ls: "LS", list: "LS", list_directory: "LS", list_files: "LS", tree: "LS",
  webfetch: "WebFetch", web_fetch: "WebFetch", fetchurl: "WebFetch", web_extract: "WebFetch", websearch: "WebSearch", web_search: "WebSearch", google_web_search: "WebSearch",
  task: "Task", agent: "Agent", delegate_task: "Task",
  todowrite: "TodoWrite", todo_write: "TodoWrite", update_todo: "TodoWrite", todo: "TodoWrite", ask_user: "AskUserQuestion", question: "AskUserQuestion",
};
/** The one input each of them can't do without. Also what it is when a tool's input is just a string. */
const MAIN: Record<string, string> = {
  Bash: "command", PowerShell: "command", apply_patch: "command", Read: "file_path", Write: "file_path", Edit: "file_path", MultiEdit: "file_path",
  Grep: "pattern", Glob: "pattern", LS: "path", WebFetch: "url", WebSearch: "query", Task: "description", Agent: "description",
};
/** Other names for the same input. The first one that's there counts. */
const INPUTS: Record<string, Record<string, string[]>> = {
  file: {
    file_path: ["filePath", "absolute_path", "path", "filename"], old_string: ["oldString", "old_str", "before"], new_string: ["newString", "new_str", "after"], content: ["file_text", "contents"],
  },
  patch: { command: ["patchText", "patch", "input"] },
  folder: { path: ["dir_path", "directory_path", "directory", "dir"] },
  task: { description: ["goal", "title"] },
};
const KIND: Record<string, string> = { Read: "file", Write: "file", Edit: "file", MultiEdit: "file", apply_patch: "patch", LS: "folder", Task: "task", Agent: "task" };

/** A tool call in Claude Code's words. A tool that isn't one of Claude Code's keeps its own name and input: a "create" that makes a ticket writes no file. */
function toolCall(name: unknown, input: unknown): { tool_name?: string; tool_input?: Raw } {
  if (typeof name !== "string" || !name.trim()) return {};
  const own = name.trim().slice(0, 100);
  let tool = TOOL_NAMES[own.toLowerCase().replace(/^developer__/, "")] ?? own, given = parsed(input); // older Goose: developer__shell
  if (given == null) return { tool_name: tool };
  if (typeof given !== "object") given = { [MAIN[tool] ?? "input"]: String(given) };
  if (Array.isArray(given)) return { tool_name: own, tool_input: { input: given } };
  const args: Raw = { ...(given as Raw) };
  if (tool === "Edit" && typeof args.patch === "string") tool = "apply_patch"; // Hermes has one tool for both
  for (const [want, others] of Object.entries(INPUTS[KIND[tool]] ?? {})) {
    const found = others.find((o) => args[o] != null);
    if (!found) continue;
    args[want] ??= args[found];
    delete args[found];
  }
  if (Array.isArray(args.tasks)) args.description ??= args.tasks.map((t: any) => t?.goal).filter(Boolean).join("; "); // Hermes hands off several at once
  if (Array.isArray(args.urls)) args.url ??= args.urls.join(" ");
  if (Array.isArray(args.command)) args.command = args.command.join(" ");
  const fits = !MAIN[tool] || args[MAIN[tool]] || (tool === "LS" && !Object.keys(args).length);
  return fits ? { tool_name: tool, tool_input: args } : { tool_name: own, tool_input: given as Raw };
}

/** Some send a tool's input as JSON text. */
function parsed(input: unknown): unknown {
  if (typeof input !== "string" || !/^\s*\{/.test(input)) return input;
  try { return JSON.parse(input); } catch { return input; }
}
