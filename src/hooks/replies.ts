// How to say "stop", "no" or "careful" to each coding tool. This is the only file that knows their reply formats.
// Claude Code: https://code.claude.com/docs/en/hooks   Codex: https://learn.chatgpt.com/docs/hooks
import type { AgentTool, EventType } from "../events/normalize.js";

/** What agentreins decided about one hook event. No verdict means: carry on. */
export type Verdict =
  /** Goes ahead, and the agent reads `text`. */
  | { do: "advise"; text: string }
  /** This call doesn't run, and the agent reads why. */
  | { do: "deny"; text: string }
  /** This call doesn't run, and the agent's turn ends. */
  | { do: "stop"; text: string }
  /** Permission requests only. `always` is the tool's own "always allow" suggestion. */
  | { do: "allow"; always?: object };

const DONT_RETRY = "Do not retry or work around this: end your turn and report what you have.";

const preTool = (fields: object) => ({ hookSpecificOutput: { hookEventName: "PreToolUse", ...fields } });
const permission = (decision: object) => ({ hookSpecificOutput: { hookEventName: "PermissionRequest", decision } });

/** Codex can refuse a call but not end the turn, so there a stop has to stay in force for the calls that follow. */
export const stopStaysOn = (source: AgentTool) => source === "codex";

export function reply(source: AgentTool, type: EventType, v: Verdict): object | null {
  return source === "codex" ? codex(type, v) : claude(type, v);
}

function claude(type: EventType, v: Verdict): object | null {
  if (type === "tool_call") {
    if (v.do === "advise") return preTool({ additionalContext: v.text });
    if (v.do === "deny") return preTool({ permissionDecision: "deny", permissionDecisionReason: v.text });
    if (v.do === "stop") return { continue: false, stopReason: v.text, ...preTool({ permissionDecision: "deny", permissionDecisionReason: `${v.text}. ${DONT_RETRY}` }) };
  }
  if (type === "permission") {
    if (v.do === "allow") return permission({ behavior: "allow", ...(v.always ? { updatedPermissions: [v.always] } : {}) });
    if (v.do === "deny") return permission({ behavior: "deny", message: v.text });
    if (v.do === "stop") return { continue: false, stopReason: v.text, ...permission({ behavior: "deny", message: `${v.text}.`, interrupt: true }) };
  }
  return v.do === "stop" ? { continue: false, stopReason: v.text } : null;
}

/** Codex reports an error and runs the call anyway if it gets a field it doesn't know, so send exactly what it takes. */
function codex(type: EventType, v: Verdict): object | null {
  if (type === "tool_call") {
    if (v.do === "advise") return preTool({ additionalContext: v.text });
    if (v.do === "deny") return preTool({ permissionDecision: "deny", permissionDecisionReason: v.text });
    if (v.do === "stop") return preTool({ permissionDecision: "deny", permissionDecisionReason: `${v.text}. ${DONT_RETRY} Every further call will be refused.` });
  }
  if (type === "permission") {
    if (v.do === "allow") return permission({ behavior: "allow" });
    if (v.do === "deny" || v.do === "stop") return permission({ behavior: "deny", message: v.text });
  }
  return type === "tool_result" && v.do === "stop" ? { continue: false, stopReason: `${v.text}. ${DONT_RETRY}` } : null;
}
