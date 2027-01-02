// What the page knows, and small ways to look things up in it. No drawing here.

import "./key.js"; // first: it takes the key out of the address, where a project's name also stands

// What you chose, kept in this browser. A word is kept as it is, since theme.js reads one before anything else is there.
const load = (key, fallback) => { try { const kept = localStorage.getItem("agentreins." + key); return (typeof fallback === "string" ? kept : JSON.parse(kept)) ?? fallback; } catch { return fallback; } };
export const save = (key, value) => { try { localStorage.setItem("agentreins." + key, typeof value === "string" ? value : JSON.stringify(value)); } catch { /* private mode: keep it for this visit */ } };

/** The floor an address leads to. Null if there's none in it, or nobody can read it. */
export const floorIn = (hash) => { try { return decodeURIComponent(hash.slice(1)) || null; } catch { return null; } };

/** Panels only read this; page.js and actions.js change it, then draw again. */
export const state = {
  projects: [],
  project: floorIn(location.hash),
  detail: null, // this floor as it is now
  approvals: [], // requests waiting for an answer, on every floor
  history: [], // this floor's events, oldest first
  shown: null, // the floor as the page shows it: `detail`, or a moment in the past
  names: new Map(), // "session:agent" -> first name
  selected: null, // "session:agent"
  replay: null, // { at, playing, t0, t1 }
  speed: 8,
  range: 900,
  view: "timeline",
  mode: new URLSearchParams(globalThis.location?.search).get("mode") ?? load("mode", "office"), // "office" or "board"
  team: null, // on the board: show only this team
  habits: new Map(), // on the board: "session:agent" -> what each one is seen doing, and their team's color
  allDone: false, // on the board: every finished card, not just the latest
  teamsPanel: false, // on the board: the left panel too
  folded: load("folded", { office: false, board: true }), // the timeline, per mode
  brakes: 200, // how many brakes to list; "Show older" asks for more
  budgetFor: null, // the team whose budget is being edited
  limitsFor: null, // whose limits are being edited: "project", or an agent's key
  staff: null, // custom sub-agents, for the Staff tab
  staffFor: undefined, // the project `staff` belongs to
  tools: null, // the agent tools, and which are connected: for the first screen and the "Connect an agent" window
  snippet: "run", // there: which way of connecting any other agent is shown
  connectedAt: {}, // tool -> when you connected it from this page; null: disconnected
  connectTrouble: {}, // tool -> why connecting it didn't work
  hiring: false,
  hired: null,
  liveOffset: 0, // server clock minus this computer's
  wardrobe: load("wardrobe", {}), // looks chosen per role, kept in this browser only
  notify: load("notify", false) && globalThis.Notification?.permission === "granted",
};

export const serverNow = () => Date.now() / 1000 + (state.detail ? state.liveOffset : 0);

export function find(d, key) {
  if (!d || !key) return null;
  const i = key.indexOf(":"), s = d.sessions.find((x) => x.session_id === key.slice(0, i)), a = s?.agents.find((x) => x.agent_id === key.slice(i + 1));
  return a ? { s, a, key } : null;
}

export const keyOf = (s, a) => s.session_id + ":" + a.agent_id;
export const nameOf = (s, a) => state.names.get(keyOf(s, a)) ?? null;
