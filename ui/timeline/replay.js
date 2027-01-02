// Rebuilds who was doing what from the event history, for the timeline, replay and the demo office.
// The rules here mirror Store.record() in src/store.ts. No DOM, so tests can import it.
import { kindOfTool } from "../lib/labels.js";

const STATUS_AFTER = { agent_stop: "done", stop: "idle", permission: "waiting" };
const statusAfter = (ev) => (ev.type === "loop" && ev.decision !== "deny" ? "waiting" : STATUS_AFTER[ev.type] ?? "running");
/** A result can arrive after its agent has finished. That's not new work. */
const isLate = (ev, finished) => finished && (ev.type === "tool_result" || ev.type === "tool_error");

/** `quietAfter` is served by the server (src/store.ts exports the single value) and passed in, so replay and the store never drift. */
const statusAt = (a, now, quietAfter) => (a.status === "running" && a.agent_id !== "main" && now - a.last_seen > quietAfter ? "quiet" : a.status);

/** An empty office: session id -> { session, agents: Map }. */
export const emptyState = () => new Map();

/** Add one event to a state built so far. Events must come in order. */
export function applyEvent(state, ev) {
  let entry = state.get(ev.session_id);
  if (!entry) {
    entry = { session: { session_id: ev.session_id, source: ev.source, project: ev.project, started: ev.ts, last_seen: ev.ts, ended: null, stop_requested: 0, cost_usd: 0, budget_usd: null, task: null }, agents: new Map() };
    state.set(ev.session_id, entry);
  }
  const s = entry.session;
  s.last_seen = ev.ts;
  s.ended = ev.type === "session_end" ? ev.ts : null;
  if (ev.type === "prompt" && ev.summary && !s.task) s.task = ev.summary;
  if (ev.type === "session_end" || ev.type === "budget") return state;

  let a = entry.agents.get(ev.agent_id);
  if (!a) {
    a = { session_id: ev.session_id, agent_id: ev.agent_id, agent_type: null, status: "running", started: ev.ts, last_seen: ev.ts, tool_calls: 0, last_tool: null, last_summary: null, last_type: null, stop_requested: 0, model: null, cost_usd: 0, input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0 };
    entry.agents.set(ev.agent_id, a);
  }
  a.agent_type = ev.agent_type ?? a.agent_type;
  a.last_seen = ev.ts;
  a.last_type = ev.type;
  // "stopped" sticks until a new prompt or a new start of that agent
  if (a.status !== "stopped" || ev.type === "prompt" || ev.type === "agent_start") a.status = isLate(ev, a.status === "done") ? "done" : statusAfter(ev);
  if ((ev.type === "tool_call" || ev.type === "permission" || ev.type === "loop") && ev.decision !== "stop" && ev.decision !== "deny") {
    a.last_tool = ev.tool ?? null;
    a.last_summary = ev.summary ?? null;
    if (ev.type !== "permission") a.tool_calls++;
  }
  if (ev.decision === "stop") a.status = "stopped";
  return state;
}

/** The state as the page's API returns it: newest team first. */
export function toDetail(state, now, events = [], quietAfter) {
  return {
    now, approvals: [], events,
    sessions: [...state.values()].map(({ session, agents }) => ({ ...session, agents: [...agents.values()].map((a) => ({ ...a, status: statusAt(a, now, quietAfter) })) })).sort((a, b) => b.last_seen - a.last_seen),
  };
}

/** The office as it was at time `t`. `events` are oldest first. */
/** Append `fresh` (ascending) to `existing` (ascending), skipping any id already present. Returns `existing`. */
export function appendEvents(existing, fresh) {
  const seen = new Set(existing.map((e) => e.id));
  for (const e of fresh) if (!seen.has(e.id)) { existing.push(e); seen.add(e.id); }
  return existing;
}

export function officeAt(events, t, quietAfter) {
  const state = emptyState(), seen = [];
  for (const ev of events) {
    if (ev.ts > t) break;
    applyEvent(state, ev);
    seen.push(ev);
  }
  return toDetail(state, t, seen.reverse(), quietAfter);
}

const GROUP = { terminal: "run", read: "read", search: "read", web: "read", write: "edit" };
/** The timeline's few colors: run, read, edit, other work, thinking, waiting. */
export const groupOfTool = (tool) => GROUP[kindOfTool(tool)] ?? "other";

/** An open-ended step is cut off here, so an agent that vanished doesn't look busy for hours. */
const MAX_OPEN = 15 * 60;

/**
 * One lane per agent, each with segments { from, to, group, ev } and marks { ts, kind }.
 * `events` are oldest first. `now` closes the step an agent is still in.
 */
export function lanesOf(events, now, quietAfter) {
  const lanes = new Map(), ended = new Map();
  const close = (lane, ts, max = MAX_OPEN) => {
    if (!lane.open) return;
    const to = Math.min(ts, lane.open.from + max);
    if (to > lane.open.from) lane.segments.push({ ...lane.open, to });
    lane.open = null;
  };
  for (const ev of events) {
    if (ev.type === "session_end") { ended.set(ev.session_id, ev.ts); for (const l of lanes.values()) if (l.session_id === ev.session_id) close(l, ev.ts); continue; }
    if (ev.type === "budget") continue;
    const key = ev.session_id + ":" + ev.agent_id;
    let lane = lanes.get(key);
    if (!lane) lanes.set(key, lane = { key, session_id: ev.session_id, agent_id: ev.agent_id, agent_type: null, segments: [], marks: [], open: null, from: ev.ts, to: ev.ts });
    lane.agent_type = ev.agent_type ?? lane.agent_type;
    lane.to = ev.ts;
    close(lane, ev.ts);
    if (ev.decision === "stop") { lane.marks.push({ ts: ev.ts, kind: "stop" }); continue; }
    if (ev.type === "tool_error") lane.marks.push({ ts: ev.ts, kind: "error" });
    if (ev.type === "loop" || (ev.type === "tool_call" && ev.reason)) lane.marks.push({ ts: ev.ts, kind: "warn", ev });
    if (isLate(ev, lane.finished)) continue;
    lane.finished = ev.type === "agent_stop";
    if (ev.type === "agent_stop" || ev.type === "stop") continue;
    const group = statusAfter(ev) === "waiting" ? "wait"
      : (ev.type === "tool_call" && ev.decision !== "deny") || (ev.type === "approval" && ev.decision === "allow") ? groupOfTool(ev.tool) : "think";
    lane.open = { from: ev.ts, group, ev };
  }
  for (const lane of lanes.values()) {
    const max = lane.agent_id === "main" || lane.open?.group === "wait" ? MAX_OPEN : quietAfter;
    if (lane.open) lane.live = now - lane.open.from < max;
    close(lane, now, max);
    delete lane.open;
    delete lane.finished;
    if (lane.segments.length) lane.to = Math.max(lane.to, lane.segments.at(-1).to);
  }
  // teams in the order they started; the lead first, then sub-agents as they joined
  const first = new Map();
  for (const l of lanes.values()) first.set(l.session_id, Math.min(first.get(l.session_id) ?? Infinity, l.from));
  return [...lanes.values()].sort((a, b) => first.get(a.session_id) - first.get(b.session_id) || (a.session_id < b.session_id ? -1 : a.session_id > b.session_id ? 1 : 0)
    || Number(b.agent_id === "main") - Number(a.agent_id === "main") || a.from - b.from);
}
