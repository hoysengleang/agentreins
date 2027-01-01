// The words and numbers shown on the page. No DOM in here, so tests can import it.

/** The sub-agents that come with the tools. They spell the same few in many ways: general-purpose, generalPurpose, general. */
const ROLE = { generalpurpose: "General", general: "General", generalist: "General", explore: "Explore", explorer: "Explore", plan: "Planner", worker: "Worker", default: "Helper", statuslinesetup: "Setup", claudecodeguide: "Guide" };

export function roleName(a) {
  if (a.agent_id === "main") return "Lead";
  const role = String(a.agent_type ?? "").toLowerCase().replace(/[-_ ]/g, "");
  return Object.hasOwn(ROLE, role) ? ROLE[role] : a.agent_type || "Helper";
}

const NAMES = [
  "Ada", "Aki", "Ari", "Avi", "Bo", "Cleo", "Dara", "Dev", "Eden", "Emi", "Ezra", "Fynn", "Gia", "Hana", "Idris", "Ines",
  "Ira", "Jun", "Kai", "Kiri", "Lev", "Lina", "Luca", "Mae", "Mika", "Mira", "Nia", "Nico", "Noor", "Ola", "Omar", "Otis",
  "Pia", "Quinn", "Ravi", "Remy", "Rin", "Rosa", "Sami", "Sol", "Suki", "Tao", "Tess", "Uma", "Vera", "Wren", "Yara", "Zane",
];

export function hash(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/**
 * A first name for each sub-agent, so two "General" agents can be told apart.
 * Picked from the agent's id: the same agent keeps its name, and nobody in a team shares one.
 */
export function teamNames(agents) {
  const names = new Map(), used = new Set();
  for (const a of [...agents].sort((x, y) => x.started - y.started || (x.agent_id < y.agent_id ? -1 : 1))) {
    if (a.agent_id === "main") continue;
    let i = hash(a.agent_id) % NAMES.length;
    for (let tries = 0; used.has(i) && tries < NAMES.length; tries++) i = (i + 1) % NAMES.length;
    used.add(i);
    names.set(a.agent_id, NAMES[i]);
  }
  return names;
}

/** What a team is called: the task it was given, or its id until it has one. */
export const teamTitle = (s) => s.task || `Team ${s.session_id.slice(0, 4)}`;

/** Dollars with enough decimals that small amounts don't show as $0.00. */
export const money = (n) => (n ? "$" + n.toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4) : "$0");
/** The same, with a ~ when the dollars are an estimate: worked out from tokens, because the agent doesn't say. */
export const spent = (n, estimated) => (n && estimated ? "~" : "") + money(n);
export const tokens = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n || 0));
export const clock = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour12: false });
export const ago = (sec) => (sec < 60 ? "just now" : sec < 3600 ? `${Math.round(sec / 60)} min ago` : sec < 86400 ? `${Math.round(sec / 3600)} h ago` : `${Math.round(sec / 86400)} d ago`);
export const lasted = (sec) => (sec < 1 ? "under 1s" : sec < 60 ? `${Math.round(sec)}s` : sec < 3600 ? `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s` : `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m`);

/** The three limits a sub-agent can have. `text` is for a limit, `used` for how much of it is gone. */
export const LIMITS = [
  { key: "usd", label: "Dollars", step: "any", example: "0.50", text: (n) => "$" + (n < 0.1 ? n : n.toFixed(2)), used: money },
  { key: "minutes", label: "Minutes", step: "any", example: "10", text: (n) => `${n} min`, used: (n) => String(Math.floor(n)) },
  { key: "calls", label: "Tool calls", step: "1", example: "40", text: (n) => `${n} ${n === 1 ? "call" : "calls"}`, used: String },
];
/** For example "$0.50, 10 min, 40 calls", or null without limits. */
export const limitsText = (l) => LIMITS.filter(({ key }) => l?.[key]).map(({ key, text }) => text(l[key])).join(", ") || null;
/** How much of its nearest limit an agent has used: 0 to 1 and beyond. Null without limits. */
export function limitShare(a) {
  const shares = LIMITS.filter(({ key }) => a?.limits?.[key]).map(({ key }) => a.use[key] / a.limits[key]);
  return shares.length ? Math.max(...shares) : null;
}
/** The limit tone: fine, close (told to wrap up at 80%), or reached. */
export const limitTone = (share) => (share >= 1 ? "over" : share >= 0.8 ? "near" : "ok");
/** Every token an agent used, cached ones included. */
export const allTokens = (a) => (a.input_tokens || 0) + (a.output_tokens || 0) + (a.cache_read_tokens || 0) + (a.cache_creation_tokens || 0);
/**
 * What an agent has spent, for its desk: whole cents, because space is tight. Tokens instead when they have no known
 * price, as with a model on your own computer. Null when nothing is known (cost tracking off, replay).
 */
export function deskSpend(a) {
  if (!a?.cost_usd) return a && allTokens(a) ? { text: tokens(allTokens(a)) + " tokens", tone: "ok" } : null;
  const limit = a.limits?.usd;
  return { text: a.cost_usd >= 0.01 ? (a.estimated ? "~$" : "$") + a.cost_usd.toFixed(2) : a.estimated ? spent(a.cost_usd, true) : "<$0.01", tone: limit ? limitTone(a.cost_usd / limit) : "ok" };
}

export const STATUS = { running: "Working", quiet: "No news", waiting: "Needs you", idle: "On a break", done: "Finished", stopped: "Stopped" };

/** Codex's other tools for its sub-agents. All they say is an id. */
const ITS_TEAM = {
  wait_agent: "Waiting for its sub-agents", list_agents: "Checking on its sub-agents", close_agent: "Closing a sub-agent",
  resume_agent: "Calling a sub-agent back", interrupt_agent: "Interrupting a sub-agent",
};

/** The kind of work a tool does. */
export function kindOfTool(t) {
  if (!t) return "think";
  if (/^(Bash|BashOutput|KillShell|Monitor|PowerShell|write_stdin)$/.test(t)) return "terminal";
  if (/^(Read|NotebookRead)$/.test(t)) return "read";
  if (/^(Edit|MultiEdit|Write|NotebookEdit|apply_patch)$/.test(t)) return "write";
  if (/^(Grep|Glob|LS|ToolSearch)$/.test(t)) return "search";
  if (/^(WebFetch|WebSearch)$/.test(t)) return "web";
  if (/^(Agent|Task|SendMessage|spawn_agent|send_input|send_message|followup_task)$/.test(t) || Object.hasOwn(ITS_TEAM, t)) return "delegate";
  if (/^(TodoWrite|TaskCreate|TaskUpdate|ExitPlanMode|EnterPlanMode|update_plan)$/.test(t)) return "plan";
  return "tool";
}

/** What an agent is doing, from its last tool and event. */
export function activityOf(agent) {
  if (agent.status === "stopped") return "stop";
  if (agent.status === "waiting") return "wait";
  if (agent.status === "quiet") return "quiet";
  if (agent.last_type === "prompt") return "think";
  return kindOfTool(agent.last_tool);
}

function basename(s) {
  const m = String(s ?? "").match(/([^/\\]+)\/?$/);
  return m ? m[1] : String(s ?? "");
}

/** One short line about what an agent is doing at `now`, in seconds. */
export function doing(a, now) {
  const s = a.last_summary ?? "";
  switch (activityOf(a)) {
    case "terminal": return "$ " + s;
    case "read": return "Reading " + basename(s);
    case "write": return "Editing " + basename(s);
    case "search": return "Searching " + s;
    case "web": return "Browsing " + s.replace(/^https?:\/\//, "");
    case "delegate": return ITS_TEAM[a.last_tool] ?? "Handing off: " + s;
    case "plan": return "Planning";
    case "wait": return (a.last_type === "loop" ? "Going in circles: " : "Needs your OK: ") + [a.last_tool, s].filter(Boolean).join(" ");
    case "stop": return "Stopped";
    case "quiet": { // not "working", not "finished": nobody knows
      const min = Math.floor((now - a.last_seen) / 60);
      return `No news for ${min < 60 ? `${min} min` : `${Math.floor(min / 60)} h`}. Last: ${doing({ ...a, status: "running" })}`;
    }
    case "think": return "Thinking";
    default: return [a.last_tool ?? "Working", s].filter(Boolean).join(" ");
  }
}

/** The same, for someone who may be off work. */
export function doingNow(a, now) {
  if (a.status === "idle") return "Waiting for your next prompt";
  if (a.status === "done") return "Finished";
  return doing(a, now);
}

const WHAT = {
  prompt: "Your prompt", agent_start: "Joined", agent_stop: "Finished", tool_call: "Started", tool_result: "Done", tool_error: "Failed", permission: "Asked you", loop: "In circles",
  stop: "Turn ended", session_end: "Closed", budget: "Budget reached", other: "Event",
};
/** What an event was, in a word or two. */
export const whatOf = (ev) => (ev.decision === "stop" ? "Stopped" : ev.decision === "advise" ? "Warned" : ev.decision === "deny" && ev.type !== "approval" ? "Refused" : ev.type === "approval" ? (ev.decision === "allow" ? "Approved" : "Denied") : WHAT[ev.type] ?? ev.type);
const STEPS = { advise: "Warned", ask: "Asked you", deny: "Refused", stop: "Stopped" };
/** A brake in words: how far it went, and why. A limit isn't about one call, so its call isn't shown. */
export const brakeText = (b) => ({ what: STEPS[b.step] ?? b.step, why: [b.reason, b.kind === "loop" && [b.tool, b.summary].filter(Boolean).join(" ")].filter(Boolean).join(": ") });

/** Its color: "bad", "wait", "good" or none. */
export const toneOf = (ev) => (ev.decision === "stop" || ev.decision === "deny" || ev.type === "tool_error" || ev.type === "budget" ? "bad" : ev.type === "permission" || ev.type === "loop" || ev.decision === "advise" ? "wait" : ev.type === "approval" || ev.type === "prompt" || ev.type === "agent_start" ? "good" : "");
