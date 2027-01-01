// Which task each sub-agent was given. Hooks say what a lead handed off and, separately, who started; this joins the two.
import type { AgentEvent } from "../events/normalize.js";

type Handoff = { id: string | undefined; type: string; task: string };

const HANDS_OFF = /^(Agent|Task)$/;
/** More than any team has at once. The oldest are forgotten first. */
const MAX_KNOWN = 1000;

export class Handoffs {
  private open = new Map<string, Handoff[]>(); // session -> handed off, nobody seen starting on it yet
  private known = new Map<string, string>(); // agent -> its task, in case we hear that before the agent starts

  /**
   * Take in one event. Returns the task of `agent_id` once it's certain, or null. Never a guess: two agents that start
   * together may be the other way round. `type` is what kind of agent the lead asked for, when the start itself doesn't say.
   */
  seen(ev: AgentEvent, raw: any): { agent_id: string; task: string; type?: string } | null {
    const { session_id } = ev, open = this.open.get(session_id) ?? [];
    if (ev.type === "session_end" || (ev.type === "prompt" && ev.agent_id === "main")) { this.open.delete(session_id); return null; }
    // Codex gives a sub-agent its work as a prompt of its own
    if (ev.type === "prompt") return ev.summary ? { agent_id: ev.agent_id, task: ev.summary } : null;

    if (ev.type === "agent_start") {
      const who = session_id + ":" + ev.agent_id, told = this.known.get(who);
      if (told) { this.known.delete(who); return { agent_id: ev.agent_id, task: told }; }
      const fits = open.filter((x) => !ev.agent_type || x.type === ev.agent_type);
      if (fits.length !== 1) return null;
      this.close(session_id, (x) => x === fits[0]);
      return { agent_id: ev.agent_id, task: fits[0].task, ...(ev.agent_type ? {} : { type: fits[0].type }) };
    }

    if (!HANDS_OFF.test(ev.tool ?? "") || !ev.summary) return null;
    const id = typeof raw?.tool_use_id === "string" ? raw.tool_use_id : undefined;
    if (ev.type === "tool_call") {
      if (ev.decision !== "deny" && ev.decision !== "stop") this.open.set(session_id, [...open, { id, type: raw?.tool_input?.subagent_type ?? "general-purpose", task: ev.summary }].slice(-50));
      return null;
    }
    if (ev.type !== "tool_result" && ev.type !== "tool_error") return null;
    if (id) this.close(session_id, (x) => x.id === id);
    // the result names the agent: at once for one in the background, at the end for one its lead waits for
    const agent_id = raw?.tool_response?.agentId;
    if (typeof agent_id !== "string") return null;
    this.known.set(session_id + ":" + agent_id, ev.summary);
    if (this.known.size > MAX_KNOWN) this.known.delete(this.known.keys().next().value!);
    return { agent_id, task: ev.summary };
  }

  private close(session_id: string, done: (x: Handoff) => boolean): void {
    const left = (this.open.get(session_id) ?? []).filter((x) => !done(x));
    if (left.length) this.open.set(session_id, left); else this.open.delete(session_id);
  }
}
