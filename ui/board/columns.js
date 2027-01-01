// Which column of the board an agent belongs in, and in what order. No DOM in here, so tests can import it.
import { kindOfTool, limitShare } from "../lib/labels.js";

/** @typedef {Record<string, { key: string, s: any, a: any, why: string | null }[]>} Cards */

export const COLUMNS = [
  { id: "working", title: "Working", empty: "Nobody is working right now." },
  { id: "look", title: "Worth a look", empty: "All good. Agents that repeat themselves, get close to a limit or go silent show up here." },
  { id: "needs", title: "Needs you", empty: "No questions for you." },
  { id: "done", title: "Done", empty: "Finished work lands here." },
];

/** An agent has moved on from a repeated call after this many other calls in a row. */
const MOVED_ON = 2;

/**
 * Agents that are repeating themselves: "session:agent" -> "Same call 4 times". `events` are newest first. The brake
 * speaks up only now and then, so its word holds until the agent edits something, does other things, or you wave it on.
 */
export function repeating(events) {
  const out = new Map();
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i], key = ev.session_id + ":" + ev.agent_id, call = ev.tool + " " + ev.summary, was = out.get(key);
    if (ev.reason?.startsWith("Same call")) out.set(key, { text: ev.reason, call, others: 0 });
    else if (!was) continue;
    else if (ev.type === "agent_start" || ev.type === "prompt" || (ev.type === "approval" && ev.decision === "allow")) out.delete(key);
    else if (ev.type === "tool_call") {
      if (call === was.call) was.others = 0;
      else if (kindOfTool(ev.tool) === "write" || ++was.others >= MOVED_ON) out.delete(key);
    }
  }
  return new Map([...out].map(([key, { text }]) => [key, text]));
}

/** What's worth a look about an agent, in a few words. Null when all is well. */
export function worry(a, repeats, now) {
  if (a.status === "quiet") return `No news for ${Math.floor((now - a.last_seen) / 60)} min`;
  if (a.status !== "running") return null;
  const share = limitShare(a);
  return repeats ?? (share != null && share >= 0.8 ? `${Math.floor(share * 100)}% of its limit used` : null);
}

const columnOf = (a, why) => (a.status === "waiting" ? "needs" : why ? "look" : a.status === "running" ? "working" : "done");

/**
 * Every agent of these teams as a card, by column.
 * @returns {Cards}
 */
export function cardsOf(sessions, events, now) {
  const repeats = repeating(events);
  /** @type {Cards} */
  const out = { working: [], look: [], needs: [], done: [] };
  const teams = [...sessions].sort((x, y) => x.started - y.started);
  for (const s of teams) {
    const agents = [...s.agents].sort((x, y) => Number(y.agent_id === "main") - Number(x.agent_id === "main") || x.started - y.started);
    for (const a of agents) {
      const key = s.session_id + ":" + a.agent_id, why = worry(a, repeats.get(key), now);
      out[columnOf(a, why)].push({ key, s, a, why });
    }
  }
  out.needs.sort((x, y) => x.a.last_seen - y.a.last_seen); // the longest wait first
  out.done.sort((x, y) => y.a.last_seen - x.a.last_seen); // the latest first
  return out;
}

/**
 * Who sits where when a column is wide enough for `across` desks side by side. `stacks` is who sat where a moment ago, as
 * lists of keys. Everyone keeps their place: when someone leaves, only those below move up, and whoever is new goes to the
 * end of the shortest stack.
 * @param {string[][]} stacks @param {string[]} keys @param {number} across
 */
export function seatsFor(stacks, keys, across) {
  const here = new Set(keys), out = Array.from({ length: across }, (_, i) => (stacks[i] ?? []).filter((k) => here.has(k))), seated = new Set(out.flat());
  const short = () => out.reduce((a, b) => (b.length < a.length ? b : a)), long = () => out.reduce((a, b) => (b.length > a.length ? b : a));
  for (const k of keys) if (!seated.has(k)) short().push(k);
  while (long().length - short().length > 1) short().push(/** @type {string} */ (long().pop()));
  return out;
}
