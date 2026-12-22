import { Office, floorNames } from "./office.js";
import { View, drawPerson, baseLook, SKINS, HAIRS, SHIRTS, STYLES } from "./scene.js";
import { h, icon, render } from "./dom.js";
import { Timeline } from "./timeline.js";
import { officeAt, lanesOf } from "./replay.js";
import { cautions } from "./cautions.js";
import { DemoOffice } from "./demo.js";
import { LIMITS, STATUS, ago, clock, doing, doingNow, lasted, limitShare, limitTone, limitsText, money, roleName, teamTitle, tokens } from "./labels.js";

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const wide = matchMedia("(min-width: 1000px)");

const demo = params.has("demo") ? new DemoOffice(() => refreshSoon()) : null;
let projects = [], project = decodeURIComponent(location.hash.slice(1)) || null;
let detail = null; // this floor as it is now
let approvals = []; // requests waiting for an answer, on every floor
let history = []; // this floor's events, oldest first
let shown = null; // the floor as the page shows it: `detail`, or a moment in the past
let names = new Map();
let selected = null; // "session:agent"
let replay = null; // { at, playing, t0, t1 }
let speed = 8, range = 900;
let tab = "teams", view = "timeline";
let budgetFor = null; // the team whose budget is being edited
let limitsFor = null; // whose limits are being edited: "project", or an agent's key

const load = (key, fallback) => { try { return JSON.parse(localStorage.getItem("agentreins." + key)) ?? fallback; } catch { return fallback; } };
const save = (key, value) => { try { localStorage.setItem("agentreins." + key, typeof value === "string" ? value : JSON.stringify(value)); } catch { /* private mode: keep it for this visit */ } };
let wardrobe = load("wardrobe", {}); // looks chosen per role, kept in this browser only
let notify = load("notify", false) && globalThis.Notification?.permission === "granted";

const office = new Office($("office"), { onSelect: (k) => select(k), onHover: (k) => markHover(k) });
window.__agentreins = { office }; // handy for debugging in the console
office.setWardrobe(wardrobe);
const timeline = new Timeline(
  { plot: $("plot"), plotBox: $("plotBox"), labels: $("laneLabels"), axis: $("axis"), range: $("scrub"), head: $("head"), tip: $("tip"), empty: $("tlEmpty") },
  { onSeek: seek, onPick: (k) => select(k, false), onHover: (k) => office.setHover(k) },
);

// ---------- data ----------

async function api(path, body) {
  if (demo) return demo.request(path, body);
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

async function loadAll() {
  const [ps, asks] = await Promise.all([api("/api/projects"), api("/api/approvals")]);
  projects = ps;
  if (!project && ps.length) project = ps[0].project;
  const floor = project;
  // ask only for the events this page doesn't have yet
  const d = floor ? await api(`/api/project?events=1000&after=${history.at(-1)?.id ?? 0}&name=${encodeURIComponent(floor)}`) : null;
  if (floor !== project) return; // moved to another floor meanwhile
  setApprovals(asks);
  const last = history.at(-1)?.id ?? 0;
  history.push(...(d?.events ?? []).filter((e) => e.id > last).reverse());
  if (history.length > 4000) history.splice(0, history.length - 4000);
  if (d) d.events = history.slice(-300).reverse(); // newest first
  detail = d;
  names = floorNames(d?.sessions ?? []);
  office.setNames(names);
  if (staffFor !== project) loadStaff().catch(fail);
  renderAll();
}
const serverNow = () => Date.now() / 1000 + (detail ? liveOffset : 0);
let liveOffset = 0;

/** Work out what to show (now, or a moment in the past) and hand it to the office. */
function present({ teleport = false } = {}) {
  if (detail?.now && !replay) liveOffset = detail.now - Date.now() / 1000;
  if (replay) {
    shown = officeAt(history, replay.at);
    for (const s of shown.sessions) s.task = detail?.sessions.find((x) => x.session_id === s.session_id)?.task ?? s.task;
  } else shown = detail;
  office.rate = replay?.playing ? Math.min(speed, 8) : 1;
  office.setData(shown, project, { teleport });
}

function renderAll({ teleport } = {}) {
  document.body.classList.toggle("bare", !project); // nothing connected yet: just the office and how to start
  present({ teleport });
  renderBar();
  renderBanner();
  renderWelcome();
  renderTeams();
  renderAsks();
  renderCard();
  renderTimeline();
  if (view === "log") renderLog();
  layoutPanels();
}

function goFloor(name) {
  if (name === project) return;
  project = name;
  selected = null; replay = null; detail = null; history = []; budgetFor = limitsFor = null;
  office.setSelected(null);
  window.history.replaceState(null, "", location.search + "#" + encodeURIComponent(name));
  loadAll().catch(fail);
}
function select(key, toggle = true) {
  selected = toggle && selected === key ? null : key;
  layoutPanels();
  office.setSelected(selected);
  renderTeams(); renderCard(); renderTimeline(); layoutPanels();
  if (selected && !wide.matches && toggle) $("card").scrollIntoView({ block: "nearest", behavior: "smooth" });
}
function markHover(key) {
  for (const el of document.querySelectorAll(".who.hover")) el.classList.remove("hover");
  if (key) document.querySelector(`.who[data-agent="${CSS.escape(key)}"]`)?.classList.add("hover");
}
function find(d, key) {
  if (!d || !key) return null;
  const i = key.indexOf(":"), s = d.sessions.find((x) => x.session_id === key.slice(0, i)), a = s?.agents.find((x) => x.agent_id === key.slice(i + 1));
  return a ? { s, a, key } : null;
}
const keyOf = (s, a) => s.session_id + ":" + a.agent_id;
const nameOf = (s, a) => names.get(keyOf(s, a)) ?? null;

let toastTimer = null;
function toast(text) {
  $("toast").textContent = text; $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
}
const fail = (err) => { console.error(err); toast(err.message); };
async function act(el, path, body) {
  el.disabled = true;
  try { await api(path, body); } catch (err) { fail(err); el.disabled = false; }
  loadAll().catch(fail);
}

// ---------- top bar ----------

function renderBar() {
  render($("floors"), projects.length ? projects.map((p) => h("button", { class: "floor", "data-key": p.project, "data-act": "floor", "data-floor": p.project, "aria-current": String(p.project === project) },
    p.project,
    p.waiting_agents ? h("span", { class: "n warn" }, p.waiting_agents === 1 ? "1 needs you" : `${p.waiting_agents} need you`)
      : p.running_agents ? h("span", { class: "n", title: "Agents working" }, p.running_agents) : null)) : null);
  const live = (detail?.sessions ?? []).filter((s) => !s.ended), agents = live.flatMap((s) => s.agents);
  const working = agents.filter((a) => a.status === "running").length, spend = (detail?.sessions ?? []).reduce((n, s) => n + (s.cost_usd || 0), 0);
  render($("sum"), detail ? [h("span", {}, h("b", {}, working), " working"), spend > 0 ? h("span", { title: "Spent by the teams listed here" }, h("b", {}, money(spend)), " spent") : null] : null);
  const night = document.documentElement.dataset.theme === "night";
  render($("themeBtn"), icon(night ? "sun" : "moon"));
  $("themeBtn").setAttribute("aria-label", night ? "Switch to day" : "Switch to night");
  render($("notifyBtn"), icon(notify ? "bell" : "bellOff"));
  $("notifyBtn").setAttribute("aria-label", notify ? "Turn off desktop alerts" : "Alert me on the desktop when an agent needs me");
  $("notifyBtn").title = notify ? "Desktop alerts are on" : "Desktop alerts are off";
  $("notifyBtn").setAttribute("aria-pressed", String(notify));
  const waiting = projects.reduce((n, p) => n + (p.waiting_agents || 0), 0);
  document.title = (waiting ? `(${waiting}) ` : "") + "agentreins" + (project ? " · " + project : "");
  const mark = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' fill='none' stroke-linecap='round'><rect width='32' height='32' rx='7' fill='#143a2b'/><circle cx='13' cy='17' r='6.5' stroke='#f0bf62' stroke-width='3.4'/><path d='M20 9v10.5c0 3 1.6 4.4 4.5 3.8' stroke='#dfe9dd' stroke-width='3.4'/>${waiting ? "<circle cx='25' cy='7' r='6.5' fill='#ffb52e' stroke='#143a2b' stroke-width='2'/>" : ""}</svg>`;
  const href = "data:image/svg+xml," + encodeURIComponent(mark);
  if ($("favicon").getAttribute("href") !== href) $("favicon").setAttribute("href", href);
}

function renderBanner() {
  const b = $("banner");
  b.hidden = !demo && !replay;
  b.classList.toggle("replay", !!replay);
  if (replay) render(b, h("span", {}, "Replay of ", h("b", {}, clock(replay.at))), h("button", { type: "button", "data-act": "live" }, "Back to live"));
  else if (demo) render(b, h("span", {}, "Demo office with made-up agents"), h("a", { href: "/" }, "Leave the demo"));
}

const PORT = location.port && location.port !== "7788" ? ` --port ${location.port}` : ""; // so the commands reach this office
const command = (text) => h("div", { class: "cmd" }, h("code", {}, text), h("button", { type: "button", "data-act": "copy", "data-text": text, "aria-label": "Copy " + text }, icon("copy")));
function renderWelcome() {
  const box = $("welcome"), empty = !replay && detail && !office.visibleSessions().length;
  box.hidden = !(empty || (!project && !demo));
  if (box.hidden) return;
  if (project) {
    render(box, h("h1", {}, "Everyone's gone home"), h("p", {}, `Start Claude Code or Codex in ${project} and the team will walk in.`));
    return;
  }
  render(box, h("h1", {}, "Your office is open"),
    h("p", {}, "Connect a project, then use Claude Code there as usual. Its agents will walk in."),
    h("ol", {}, h("li", {}, "In your project folder", command("npx agentreins-office init" + PORT)), h("li", {}, "Start Claude Code", command("claude")), h("li", {}, "Optional: show tokens and cost", command("npx agentreins-office cost on" + PORT))),
    h("p", { class: "welcome-foot" }, h("a", { class: "btn", href: "/?demo" }, "Look around a demo office")));
}

// ---------- teams ----------

const faces = new Map();
/** A picture of an agent, matching the person in the office. `size` is "head" or "body". */
function face(s, a, size = "head") {
  const look = office.lookOf(a, s), grey = a.status === "stopped", ask = a.status === "waiting", key = JSON.stringify([look, grey, size, size === "body" && ask]);
  if (!faces.has(key)) {
    const c = document.createElement("canvas"), k = 3, [w, ht, U, by] = size === "head" ? [28, 28, 58, 107] : [72, 84, 41, 80];
    c.width = w * k; c.height = ht * k;
    const ctx = c.getContext("2d");
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPerson(new View(ctx, U, w / 2, by), 0, 0, look, { pose: size === "body" && ask ? "ask" : "stand", facing: "toward", grey });
    if (faces.size > 300) faces.clear();
    faces.set(key, c.toDataURL());
  }
  return h("img", { src: faces.get(key), alt: "" });
}

function renderTeams() {
  const sessions = shown?.sessions ?? [];
  if (!sessions.length) { render($("teams"), h("p", { class: "quiet" }, "No teams yet.")); return; }
  const now = shown.now;
  // newest team first, and nothing moves while you reach for a button
  const open = sessions.filter((s) => !s.ended).slice(0, 8).sort((a, b) => b.started - a.started), closed = sessions.filter((s) => s.ended);
  render($("teams"), replay ? null : projectLimits(), open.map((s) => teamBlock(s, now)),
    closed.length ? h("details", { class: "closed", "data-key": "closed" }, h("summary", {}, `${closed.length} closed ${closed.length === 1 ? "team" : "teams"}`), closed.slice(0, 8).map((s) => teamBlock(s, now))) : null,
    !replay && !demo && sessions.some((s) => s.source !== "codex") && !sessions.some((s) => s.cost_usd > 0) ? h("div", { class: "note", "data-key": "cost" }, h("p", {}, "To see tokens, cost and budgets here, run this and restart Claude Code:"), command("npx agentreins-office cost on" + PORT)) : null);
}

function teamBlock(s, now) {
  const busy = s.agents.filter((a) => a.status === "running" || a.status === "waiting").length;
  const agents = [...s.agents].sort((a, b) => Number(b.agent_id === "main") - Number(a.agent_id === "main") || a.started - b.started);
  const on = agents.filter((a) => a.agent_id === "main" || a.status !== "done"), done = agents.filter((a) => !on.includes(a));
  return h("section", { class: "team" + (s.ended ? " ended" : ""), "data-key": s.session_id },
    h("h2", { title: `Team ${s.session_id.slice(0, 8)}` }, teamTitle(s)),
    h("p", { class: "team-sub" }, s.source === "codex" ? "Codex. " : null, s.ended ? `Closed ${ago(now - s.ended)}` : busy ? `${busy} working, started ${ago(now - s.started)}` : `On a break since ${clock(s.last_seen)}`),
    replay ? null : moneyRow(s),
    h("ul", { class: "roster" }, on.map((a) => person(s, a))),
    done.length ? h("details", { class: "done" }, h("summary", {}, `${done.length} finished`), h("ul", { class: "roster" }, done.map((a) => person(s, a)))) : null,
    !replay && !s.ended && busy ? h("div", { class: "team-foot" }, s.stop_requested
      ? [h("span", { class: "pending" }, "Stopping at each agent's next step"), h("button", { type: "button", class: "btn sm", "data-act": "unstop", "data-session": s.session_id }, "Cancel")]
      : h("button", { type: "button", class: "btn sm danger", "data-act": "stop", "data-session": s.session_id, title: "Every agent in this team stops at its next step" }, icon("stop"), "Stop team")) : null);
}

function moneyRow(s) {
  if ((s.ended || s.source === "codex") && !s.cost_usd) return null; // Codex doesn't report what it costs
  const over = s.budget_usd != null && s.cost_usd >= s.budget_usd, pct = s.budget_usd ? Math.min(100, (s.cost_usd / s.budget_usd) * 100) : over ? 100 : 0;
  if (budgetFor === s.session_id) {
    return h("form", { class: "budget-form", "data-form": "budget", "data-session": s.session_id },
      h("label", {}, "Stop this team at $", h("input", { type: "number", name: "usd", min: "0", step: "any", inputmode: "decimal", value: s.budget_usd ?? "", placeholder: "5.00" })),
      h("button", { class: "btn sm primary", type: "submit" }, "Set"), h("button", { class: "btn sm", type: "button", "data-act": "budgetCancel" }, "Cancel"),
      s.budget_usd != null ? h("button", { class: "btn sm link", type: "button", "data-act": "budgetClear", "data-session": s.session_id }, "Remove limit") : null);
  }
  return h("div", { class: "money" + (over ? " over" : "") },
    h("span", {}, h("b", {}, money(s.cost_usd)), s.budget_usd != null ? ` of ${money(s.budget_usd)}` : " spent", over ? ", stopped at the limit" : null),
    s.ended ? null : h("button", { type: "button", class: "btn sm link", "data-act": "budgetEdit", "data-session": s.session_id }, s.budget_usd != null ? "Change" : "Set a budget"),
    s.budget_usd != null ? h("div", { class: "meter", role: "progressbar", "aria-label": "Budget spent", "aria-valuenow": Math.round(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, h("i", { style: `width:${pct}%` })) : null);
}

// ---------- limits ----------

/** What every sub-agent on this floor may use, above the teams. */
function projectLimits() {
  const l = detail.limits, edit = limitsFor === "project";
  return h("section", { class: "limits all", "data-key": "limits" },
    h("div", { class: "limits-head" }, h("span", {}, "Each sub-agent may use"), edit ? null : h("button", { type: "button", class: "btn sm link", "data-act": "limitsEdit", "data-for": "project" }, limitsText(l) ? "Change" : "Set limits")),
    edit ? limitsForm(l, null) : h("p", {}, h("b", {}, limitsText(l) ?? "No limits")));
}
/** One sub-agent's limits, on its card. */
function agentLimits(s, a, key, active) {
  if (a.agent_id === "main" || !a.limits) return null;
  if (limitsFor === key) return h("section", { class: "limits" }, h("h3", {}, "Limits for this agent"), limitsForm({ usd: a.limit_usd, minutes: a.limit_minutes, calls: a.limit_calls }, { s, a }));
  const rows = LIMITS.filter(({ key: k }) => a.limits[k]);
  return h("section", { class: "limits" },
    h("div", { class: "limits-head" }, h("h3", {}, "Limits"), active ? h("button", { type: "button", class: "btn sm link", "data-act": "limitsEdit", "data-for": key }, rows.length ? "Change" : "Set limits") : null),
    rows.length ? rows.map(({ key: k, label, text, used }) => {
      const share = a.use[k] / a.limits[k];
      return h("div", { class: "gauge " + limitTone(share) }, h("span", {}, label), h("b", {}, `${used(a.use[k])} of ${text(a.limits[k])}`), meter(share, label + " used"));
    }) : h("p", { class: "hint" }, "None. It works until it's done, or you stop it."));
}
const meter = (share, label) => h("div", { class: "meter", role: "progressbar", "aria-label": label, "aria-valuenow": Math.min(100, Math.round(share * 100)), "aria-valuemin": "0", "aria-valuemax": "100" }, h("i", { style: `width:${Math.min(100, share * 100)}%` }));
/** `one` is the agent being edited, or null for the whole project. Blank means "use the default", 0 means no limit. */
function limitsForm(l, one) {
  const free = detail.sessions.every((s) => !s.cost_usd);
  return h("form", { class: "limits-form", "data-form": "limits", "data-session": one?.s.session_id, "data-id": one?.a.agent_id },
    LIMITS.map(({ key, label, step, example }) => h("label", {}, label, h("input", { type: "number", name: key, min: "0", step, inputmode: "decimal", value: l[key] ?? "", placeholder: one ? detail.limits[key] || "None" : example }))),
    h("p", { class: "hint" }, one ? "Leave blank to use the project's limit. 0 means no limit." : "Leave blank for no limit. At 80% it's told to wrap up. At the limit it's told to report, then stopped."),
    free && !demo ? h("p", { class: "hint" }, "Dollars need cost tracking: npx agentreins-office cost on") : null,
    h("div", { class: "row" }, h("button", { class: "btn sm primary", type: "submit" }, "Set"), h("button", { class: "btn sm", type: "button", "data-act": "limitsCancel" }, "Cancel")));
}

function person(s, a) {
  const key = keyOf(s, a), share = replay || !(a.status === "running" || a.status === "waiting") ? null : limitShare(a), active = !replay && !s.ended && (a.status === "running" || a.status === "waiting"), stopping = a.stop_requested || s.stop_requested;
  return h("li", { "data-key": key },
    h("button", { type: "button", class: "who " + a.status, "data-act": "pick", "data-agent": key, "aria-pressed": String(selected === key) },
      h("span", { class: "face" }, face(s, a)),
      h("span", { class: "who-text" },
        h("span", { class: "who-name" }, h("b", {}, roleName(a)), nameOf(s, a), a.status === "waiting" ? h("em", {}, "needs you") : null),
        h("span", { class: "who-doing" }, active && stopping ? "Stopping at the next step" : doingNow(a)),
        share ? h("span", { class: "leash " + limitTone(share), title: `${Math.round(share * 100)}% of its limit used` }, h("i", { style: `width:${Math.min(100, share * 100)}%` })) : null)),
    active && !stopping ? h("button", { type: "button", class: "stop-one", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id, "aria-label": `Stop ${roleName(a)} ${nameOf(s, a) ?? ""}`, title: "Stop at the next step" }, icon("stop")) : null);
}

// ---------- requests ----------

const settling = new Map(); // request id -> when its buttons start working
const SETTLE_MS = 500;
/** Buttons on a card that just appeared or moved wait half a second, so a click meant for one request can't approve another. */
function setApprovals(next) {
  const had = new Set(approvals.map((p) => p.id)), have = new Set(next.map((p) => p.id)), at = Date.now() + SETTLE_MS;
  const removed = approvals.some((p) => !have.has(p.id));
  for (const id of [...settling.keys()]) if (!have.has(id)) settling.delete(id);
  for (const p of next) if (removed || !had.has(p.id)) settling.set(p.id, at);
  if (removed || next.some((p) => !had.has(p.id))) setTimeout(renderAsks, SETTLE_MS + 20);
  if (notify && document.hidden) for (const p of next) if (!had.has(p.id)) alertFor(p);
  approvals = next;
}
function alertFor(p) {
  const left = Math.round(p.expires - Date.now() / 1000 - liveOffset);
  const [title, body] = p.kind === "loop" ? [`${roleName(p)} is going in circles`, `The same ${p.tool} call ${p.times} times in ${p.project}. Answer within ${left}s.`]
    : [`${roleName(p)} needs your OK`, `${p.tool ?? "A tool"} in ${p.project}. It asks in the terminal in ${left}s.`];
  const n = new Notification(title, { body, tag: p.id });
  n.onclick = () => { window.focus(); goFloor(p.project); n.close(); };
}

function renderAsks() {
  // agents waiting on a question that went to the terminal (office closed, or the wait ran out)
  const held = new Set(approvals.map((p) => p.session_id + ":" + p.agent_id));
  const inTerminal = (detail?.sessions ?? []).filter((s) => !s.ended).flatMap((s) => s.agents.filter((a) => a.status === "waiting" && !held.has(keyOf(s, a))).map((a) => ({ s, a })));
  render($("asks"), approvals.map((p) => askCard(p)), inTerminal.map(({ s, a }) => terminalCard(s, a)));
  tick();
}

function askCard(p) {
  const s = detail?.sessions.find((x) => x.session_id === p.session_id), a = s?.agents.find((x) => x.agent_id === p.agent_id) ?? p;
  const loop = p.kind === "loop", risks = cautions(p.tool, p.detail), wait = (settling.get(p.id) ?? 0) > Date.now();
  const btn = (choice, cls, text, title) => h("button", { type: "button", class: "btn " + cls, "data-act": "decide", "data-id": p.id, "data-choice": choice, "aria-disabled": wait ? "true" : null, title }, text);
  return h("article", { class: "ask", "data-key": p.id, tabindex: "-1", "aria-label": loop ? `${roleName(a)} is going in circles` : `${roleName(a)} asks to use ${p.tool ?? "a tool"}` },
    h("header", {}, s ? h("span", { class: "face" }, face(s, a)) : null,
      h("div", {}, h("h2", {}, `${roleName(a)} ${s ? nameOf(s, a) ?? "" : ""}`.trim() + (loop ? " is going in circles" : " needs your OK")),
        h("p", {}, p.project !== project ? h("button", { type: "button", class: "btn link", "data-act": "floor", "data-floor": p.project }, `In ${p.project}`) : s ? teamTitle(s) : p.project))),
    h("p", { class: "ask-tool" }, loop ? [h("b", {}, `The same ${p.tool} call, ${p.times} times`), ", with no file edited in between:"] : ["Use ", h("b", {}, p.tool ?? "a tool"), " to run or open:"]),
    h("pre", { tabindex: "0" }, p.detail || "(no details)"),
    risks.length ? h("ul", { class: "risks", "aria-label": "Worth checking" }, risks.map((r) => h("li", {}, icon("warn"), r))) : null,
    loop ? h("div", { class: "row" }, btn("deny", "primary", "Try something else"), btn("allow", "", "Carry on"), h("button", { type: "button", class: "btn danger slim", "data-act": "stop", "data-session": p.session_id, "data-id": p.agent_id }, "Stop"))
      : h("div", { class: "row" }, btn("allow", "primary", "Approve"), btn("deny", "danger", "Deny"), btn("terminal", "link", "Answer in terminal")),
    h("input", { type: "text", class: "reason", "data-reason": p.id, placeholder: loop ? "What should it try? (optional)" : "If you deny, say why (optional)", "aria-label": loop ? "What it should try instead" : "Reason, if you deny", maxlength: "500" }),
    p.always ? h("p", { class: "always" }, btn("always", "sm", "Always allow"), h("code", {}, p.always.label)) : null,
    h("div", { class: "fuse", "data-expires": p.expires, "data-created": p.created, "data-then": loop ? "then it's told to try something else" : "then it asks in your terminal" }, h("i", {}), h("span", {})));
}

function terminalCard(s, a) {
  const age = detail.now - a.last_seen, stale = age > 600;
  return h("article", { class: "ask quiet-ask", "data-key": "t:" + keyOf(s, a), tabindex: "-1" },
    h("header", {}, h("span", { class: "face" }, face(s, a)),
      h("div", {}, h("h2", {}, stale ? "Probably answered already" : "Answer this one in your terminal"), h("p", {}, `${roleName(a)} ${nameOf(s, a) ?? ""} asked ${ago(age)}`))),
    a.last_summary ? h("pre", { tabindex: "0" }, [a.last_tool, a.last_summary].filter(Boolean).join(" ")) : null,
    h("p", { class: "hint" }, stale ? "If it's been dealt with, dismiss it." : "It came in while this page was closed, or nobody answered here in time."),
    h("div", { class: "row" }, h("button", { type: "button", class: "btn", "data-act": "dismiss", "data-session": s.session_id, "data-id": a.agent_id }, "Dismiss"),
      h("button", { type: "button", class: "btn danger", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id }, "Stop agent")));
}

// ---------- the selected agent ----------

const WHAT = {
  prompt: "Your prompt", agent_start: "Joined", agent_stop: "Finished", tool_call: "Started", tool_result: "Done", tool_error: "Failed", permission: "Asked you", loop: "In circles",
  stop: "Turn ended", session_end: "Closed", budget: "Budget reached", other: "Event",
};
const whatOf = (ev) => (ev.decision === "stop" ? "Stopped" : ev.decision === "advise" ? "Warned" : ev.decision === "deny" && ev.type !== "approval" ? "Refused" : ev.type === "approval" ? (ev.decision === "allow" ? "Approved" : "Denied") : WHAT[ev.type] ?? ev.type);
const toneOf = (ev) => (ev.decision === "stop" || ev.decision === "deny" || ev.type === "tool_error" || ev.type === "budget" ? "bad" : ev.type === "permission" || ev.type === "loop" || ev.decision === "advise" ? "wait" : ev.type === "approval" || ev.type === "prompt" || ev.type === "agent_start" ? "good" : "");

function renderCard() {
  const found = find(shown, selected);
  if (!found) { render($("card")); return; }
  const { s, a, key } = found, active = !replay && !s.ended && (a.status === "running" || a.status === "waiting"), stopping = a.stop_requested || s.stop_requested;
  const fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  const steps = shown.events.filter((e) => e.session_id === s.session_id && e.agent_id === a.agent_id && e.type !== "tool_result").slice(0, 12);
  const full = [a.last_tool, a.last_summary].filter(Boolean).join("  ");
  render($("card"), h("article", { class: "agent", "data-key": key },
    h("header", {}, h("span", { class: "portrait" }, face(s, a, "body")),
      h("div", {}, h("h2", {}, [nameOf(s, a), roleName(a)].filter(Boolean).join(", ")), h("p", { class: "status " + a.status }, STATUS[a.status] ?? a.status), h("p", {}, a.agent_id === "main" ? teamTitle(s) : `Sub-agent ${a.agent_id.slice(0, 8)}`)),
      h("button", { type: "button", class: "tool", "data-act": "closeCard", "aria-label": "Close" }, icon("close"))),
    a.status === "running" || a.status === "waiting" ? h("p", { class: "now" }, h("b", {}, a.status !== "waiting" ? "Now" : a.last_type === "loop" ? "Going in circles" : "Waiting for you"), h("code", {}, full || doing(a))) : null,
    h("dl", {}, fact("Tool calls", a.tool_calls), replay ? null : [fact("Spent", a.cost_usd ? money(a.cost_usd) : "Not tracked"), a.output_tokens ? [fact("Tokens in", tokens(a.input_tokens)), fact("Tokens out", tokens(a.output_tokens)), fact("From cache", tokens(a.cache_read_tokens))] : null, a.model ? fact("Model", a.model) : null],
      fact(active ? "Here for" : "Was here", lasted((active ? shown.now : a.last_seen) - a.started))),
    replay ? null : agentLimits(s, a, key, active),
    active ? h("div", { class: "row" }, stopping
      ? [h("span", { class: "pending" }, "Stopping at the next step"), h("button", { type: "button", class: "btn", "data-act": "unstop", "data-session": s.session_id, "data-id": s.stop_requested ? null : a.agent_id }, "Cancel")]
      : h("button", { type: "button", class: "btn danger", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id }, icon("stop"), a.agent_id === "main" ? "Stop the lead" : "Stop this agent")) : null,
    replay ? h("p", { class: "hint" }, "This is how things were. Go back to live to stop anyone.") : null,
    steps.length ? [h("h3", {}, "Recent steps"), h("ol", { class: "steps" }, steps.map((e) => h("li", { class: toneOf(e), "data-key": "e" + e.id },
      h("button", { type: "button", "data-act": "replayFrom", "data-ts": e.ts, title: "Replay from here" }, clock(e.ts)), h("span", {}, e.type === "tool_call" && !e.decision ? e.tool : whatOf(e)), h("code", { title: e.summary }, (e.type !== "approval" && e.reason) || e.summary || ""))))] : null,
    h("details", { class: "looks" }, h("summary", {}, `Change how ${roleName(a) === "Lead" ? "leads look" : `${roleName(a)} agents look`}`), wardrobeEditor(s, a))));
}

function wardrobeEditor(s, a) {
  const role = roleName(a), isLead = a.agent_id === "main", cur = { ...baseLook(isLead ? s.session_id : a.agent_id, isLead), ...(wardrobe[role] ?? {}) };
  const set = (part, i) => ({ type: "button", "data-act": "look", "data-part": part, "data-i": i, "data-role": role, "data-agent": keyOf(s, a) });
  const swatches = (part, colors, extra = []) => h("div", { class: "swatches" }, [...extra, ...colors.map((c, i) => [i, c])].map(([i, c]) =>
    h("button", { ...set(part, i), class: "swatch", style: `background:${c}`, "aria-label": `${part} ${i + 1}`, "aria-pressed": String(cur[part] === i) })));
  return h("div", { class: "wardrobe" },
    h("span", {}, "Hair"), swatches("hair", HAIRS),
    h("span", {}, "Style"), h("div", { class: "seg" }, STYLES.map((st, i) => h("button", { ...set("style", i), "aria-pressed": String(cur.style % STYLES.length === i) }, st[0].toUpperCase() + st.slice(1)))),
    h("span", {}, "Skin"), swatches("skin", SKINS),
    h("span", {}, "Outfit"), swatches("shirt", SHIRTS, isLead ? [[-1, "#2e3a33"]] : []),
    h("p", { class: "hint" }, "Saved in this browser. ", wardrobe[role] ? h("button", { type: "button", class: "btn link sm", "data-act": "lookReset", "data-role": role }, "Reset") : null));
}
function saveWardrobe() { save("wardrobe", wardrobe); office.setWardrobe(wardrobe); renderTeams(); renderAsks(); renderCard(); }

// ---------- staff (custom sub-agents) ----------

let staff = null, staffFor, hiring = false, hired = null;
async function loadStaff() {
  staffFor = project;
  staff = project ? await api("/api/agents?project=" + encodeURIComponent(project)) : null;
  renderStaff();
}
function renderStaff() {
  const box = $("staff");
  if (!staff) { render(box, h("p", { class: "quiet" }, "Connect a project first.")); return; }
  if (hiring) { render(box, hireForm()); return; }
  const all = [...staff.project, ...staff.personal];
  render(box,
    h("div", { class: "staff-head" }, h("p", {}, "Custom agents Claude can call on."), h("button", { type: "button", class: "btn sm primary", "data-act": "hire" }, "Hire an agent")),
    hired ? h("p", { class: "note" }, `Hired ${hired.name}. Saved to ${hired.file}. Claude uses it when a task fits, or when you ask for it by name.`) : null,
    all.length ? h("ul", { class: "staff" }, all.map((d) => h("li", {}, h("h2", {}, d.name), h("p", {}, d.description),
      h("p", { class: "hint" }, [d.scope === "project" ? "This project" : "All your projects", d.model, d.tools].filter(Boolean).join(" · ")))))
      : h("p", { class: "quiet" }, "Nobody yet. Hire one, and Claude hands it work that fits its job."));
}
function hireForm() {
  const defaults = new Set(["Read", "Grep", "Glob"]);
  const field = (label, el, help) => h("label", { class: "field" }, h("span", {}, label), el, help ? h("small", {}, help) : null);
  return h("form", { class: "hire", "data-form": "hire", "data-key": "hire" },
    h("h2", {}, "Hire an agent"),
    field("Name", h("input", { name: "name", type: "text", placeholder: "test-writer", required: true, maxlength: "48", autocomplete: "off" }), "Lowercase letters, numbers and dashes"),
    field("Job", h("textarea", { name: "description", rows: "2", placeholder: "Writes and fixes unit tests. Use when code changes need tests.", maxlength: "400", required: true }), "When should Claude hand work to it?"),
    field("Instructions", h("textarea", { name: "prompt", rows: "5", placeholder: "You write focused unit tests that match the project's style. Run them and fix failures before you finish.", maxlength: "8000", required: true })),
    h("fieldset", {}, h("legend", {}, "Tools it may use"), h("div", { class: "chips" }, staff.tools.map((t) => h("label", { class: "chip" }, h("input", { type: "checkbox", name: "tools", value: t, checked: defaults.has(t) }), t)))),
    field("Model", h("select", { name: "model" }, staff.models.map((m) => h("option", { value: m }, m === "inherit" ? "Same as the lead" : m[0].toUpperCase() + m.slice(1))))),
    h("p", { class: "form-error", role: "alert" }),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Hire"), h("button", { class: "btn", type: "button", "data-act": "hireCancel" }, "Cancel")),
    staff.projectDir ? h("p", { class: "hint" }, `Saved in ${staff.projectDir}/.claude/agents/`) : null);
}

// ---------- timeline, replay and log ----------

const RANGES = [[300, "5 min"], [900, "15 min"], [3600, "1 hour"], [0, "All"]];
function windowNow() {
  const now = serverNow(), first = history[0]?.ts ?? now - 60, span = Math.max(60, now - first + 5);
  return { t0: now - (range ? Math.min(range, span) : span), t1: now };
}
function renderTimeline() {
  const { t0, t1 } = replay ?? windowNow();
  timeline.set({ lanes: lanesOf(history, serverNow()), t0, t1, at: replay?.at ?? null, selected, names, titles: new Map((detail?.sessions ?? []).map((s) => [s.session_id, teamTitle(s)])) });
  render($("range"), RANGES.map(([sec, text]) => h("button", { type: "button", "data-act": "range", "data-sec": sec, "aria-pressed": String(range === sec) }, text)));
  render($("transport"),
    h("button", { type: "button", class: "btn sm play", "data-act": "play", disabled: !history.length }, icon(replay?.playing ? "pause" : "play"), replay?.playing ? "Pause" : replay ? "Play" : "Replay"),
    replay ? [h("button", { type: "button", class: "btn sm", "data-act": "speed", "aria-label": `Speed ${speed} times. Change speed` }, speed + "×"), h("output", {}, clock(replay.at)), h("button", { type: "button", class: "btn sm primary", "data-act": "live" }, "Back to live")] : null);
}
function seek(ts) {
  if (!history.length) return;
  const frame = replay ?? { ...windowNow(), playing: false };
  replay = { ...frame, at: Math.max(frame.t0, Math.min(frame.t1, ts)) };
  renderAll({ teleport: true });
}
function goLive() {
  if (!replay) return;
  replay = null;
  renderAll({ teleport: true });
}
let lastStep = 0;
setInterval(() => {
  const now = performance.now(), dt = Math.min(0.5, (now - lastStep) / 1000);
  lastStep = now;
  if (!replay?.playing) return;
  replay.at += dt * speed;
  const next = history.find((e) => e.ts > replay.at);
  if (next && next.ts - replay.at > 12) replay.at = next.ts - 1; // nothing happened for a while: skip ahead
  if (!next || replay.at >= replay.t1) { goLive(); return; }
  renderAll();
}, 120);

function renderLog() {
  const q = $("logFind").value.trim().toLowerCase();
  const rows = (shown?.events ?? []).map((ev) => ({ ev, who: ev.agent_id === "main" ? "Lead" : `${roleName(ev)} ${names.get(ev.session_id + ":" + ev.agent_id) ?? ""}`, what: whatOf(ev), text: [ev.tool, ev.summary, ev.reason].filter(Boolean).join("  ") }))
    .filter((r) => !q || `${r.who} ${r.what} ${r.text}`.toLowerCase().includes(q)).slice(0, 300);
  render($("logRows"), rows.length ? rows.map(({ ev, who, what, text }) => h("tr", { "data-key": "l" + ev.id },
    h("td", {}, h("button", { type: "button", "data-act": "replayFrom", "data-ts": ev.ts, title: "Replay from here" }, clock(ev.ts))), h("td", {}, who), h("td", { class: toneOf(ev) }, what), h("td", {}, text)))
    : h("tr", {}, h("td", { colspan: "4", class: "quiet" }, q ? "Nothing matches that filter." : "No activity yet.")));
}

// ---------- layout ----------

/** Open the right-hand panel only when it has something in it, and tell the office what's covered. */
function layoutPanels() {
  const open = $("asks").childElementCount > 0 || $("card").childElementCount > 0;
  $("right").hidden = !open;
  const l = wide.matches ? $("left").offsetWidth : 0, r = wide.matches && open ? $("right").offsetWidth : 0;
  if (office.inset.l !== l || office.inset.r !== r) office.setInset({ l, r });
  $("stage").style.setProperty("--l", l + "px"); $("stage").style.setProperty("--r", r + "px");
}
wide.addEventListener("change", layoutPanels);

function setTab(attr, group, name) {
  for (const b of document.querySelectorAll(`[role=tab][data-${attr}]`)) b.setAttribute("aria-selected", String(b.dataset[attr] === name));
  for (const id of group) $(id).hidden = id !== name;
}
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  office.setTheme(theme);
  if (detail || !project) { renderBar(); renderTimeline(); }
}

// ---------- actions ----------

const ACTIONS = {
  floor: (el) => goFloor(el.dataset.floor),
  pick: (el) => select(el.dataset.agent),
  closeCard: () => select(null),
  stop: (el) => act(el, "/api/stop", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  unstop: (el) => act(el, "/api/unstop", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  dismiss: (el) => act(el, "/api/dismiss", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  decide: (el) => {
    if ((settling.get(el.dataset.id) ?? 0) > Date.now()) return;
    act(el, "/api/decide", { id: el.dataset.id, choice: el.dataset.choice, message: document.querySelector(`[data-reason="${CSS.escape(el.dataset.id)}"]`)?.value ?? "" });
  },
  budgetEdit: (el) => { budgetFor = el.dataset.session; renderTeams(); document.querySelector("[data-form=budget] input")?.select(); },
  budgetCancel: () => { budgetFor = null; renderTeams(); },
  limitsEdit: (el) => { limitsFor = el.dataset.for; renderTeams(); renderCard(); document.querySelector("[data-form=limits] input")?.focus(); },
  limitsCancel: () => { limitsFor = null; renderTeams(); renderCard(); },
  budgetClear: (el) => { budgetFor = null; act(el, "/api/budget", { session_id: el.dataset.session, usd: null }); },
  tab: (el) => { tab = el.dataset.tab; setTab("tab", ["teams", "staff"], tab); },
  view: (el) => { view = el.dataset.view; setTab("view", ["timeline", "log"], view); $("dock").classList.remove("folded"); fold(false); $("logFind").hidden = view !== "log"; $("keys").hidden = $("range").hidden = view === "log"; renderAll(); },
  fold: () => fold(!$("dock").classList.contains("folded")),
  theme: () => { const t = document.documentElement.dataset.theme === "night" ? "day" : "night"; save("theme", t); setTheme(t); },
  notify: async () => {
    if (notify) notify = false;
    else if (!globalThis.Notification) return toast("This browser can't show desktop alerts.");
    else if ((await Notification.requestPermission()) !== "granted") return toast("Desktop alerts are blocked for this page. Allow them in your browser's site settings.");
    else notify = true;
    save("notify", notify); renderBar();
  },
  zoomIn: () => office.zoomAt(1.3), zoomOut: () => office.zoomAt(1 / 1.3), zoomFit: () => office.fit(),
  play: () => {
    if (replay) replay.playing = !replay.playing;
    else {
      const w = windowNow(), first = history.find((e) => e.ts >= w.t0); // replay what the timeline shows
      if (!first) return;
      replay = { ...w, at: first.ts, playing: true };
    }
    renderAll({ teleport: true });
  },
  speed: () => { speed = { 1: 8, 8: 30, 30: 1 }[speed]; renderTimeline(); },
  live: goLive,
  range: (el) => { range = Number(el.dataset.sec); if (replay) { const w = windowNow(); replay = { ...replay, t0: Math.min(w.t0, replay.at), t1: w.t1 }; } renderTimeline(); },
  replayFrom: (el) => { const ts = Number(el.dataset.ts), w = windowNow(); replay = { t0: Math.min(w.t0, ts - 5), t1: w.t1, at: ts, playing: false }; renderAll({ teleport: true }); },
  look: (el) => { const { role, part, i, agent } = el.dataset, f = find(shown, agent); if (!f) return; const lead = f.a.agent_id === "main"; wardrobe[role] = { ...baseLook(lead ? f.s.session_id : f.a.agent_id, lead), ...wardrobe[role], [part]: Number(i) }; saveWardrobe(); },
  lookReset: (el) => { delete wardrobe[el.dataset.role]; saveWardrobe(); },
  hire: () => { hiring = true; hired = null; renderStaff(); document.querySelector("[data-form=hire] input")?.focus(); },
  hireCancel: () => { hiring = false; renderStaff(); },
  copy: async (el) => { try { await navigator.clipboard.writeText(el.dataset.text); el.classList.add("ok"); setTimeout(() => el.classList.remove("ok"), 1500); } catch { toast("Copying was blocked. Select the command and copy it instead."); } },
};
function fold(on) {
  $("dock").classList.toggle("folded", on);
  $("foldBtn").setAttribute("aria-expanded", String(!on));
  $("foldBtn").setAttribute("aria-label", on ? "Show the timeline" : "Hide the timeline");
}
document.addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-act]");
  if (el && !el.disabled) ACTIONS[el.dataset.act]?.(el, e);
});
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, data = new FormData(form);
  if (form.dataset.form === "budget") {
    const v = String(data.get("usd")).trim();
    budgetFor = null;
    act(e.submitter ?? form, "/api/budget", { session_id: form.dataset.session, usd: v === "" ? null : Number(v) });
  } else if (form.dataset.form === "limits") {
    const { session, id } = form.dataset, l = Object.fromEntries(LIMITS.map(({ key }) => { const v = String(data.get(key)).trim(); return [key, v === "" ? null : Number(v)]; }));
    limitsFor = null;
    act(e.submitter ?? form, "/api/limits", session ? { session_id: session, agent_id: id, ...l } : { project, ...l });
  } else if (form.dataset.form === "hire") {
    const text = (k) => String(data.get(k) ?? "").trim();
    try {
      hired = await api("/api/agents", { project, name: text("name"), description: text("description"), prompt: text("prompt"), model: text("model"), tools: data.getAll("tools") });
      hiring = false;
      await loadStaff();
    } catch (err) { form.querySelector(".form-error").textContent = err.message; }
  }
});
document.addEventListener("pointerover", (e) => { const who = e.target.closest?.(".who, .lane"); if (who) office.setHover(who.dataset.agent); });
document.addEventListener("pointerout", (e) => { if (e.target.closest?.(".who, .lane")) office.setHover(null); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (budgetFor) ACTIONS.budgetCancel(); else if (limitsFor) ACTIONS.limitsCancel(); else if (replay) goLive(); else if (selected) select(null); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.nodeName)) return;
  if (e.key === "n") { // the next request; Tab then reaches its buttons
    const cards = [...document.querySelectorAll(".ask")], i = cards.indexOf(document.activeElement?.closest?.(".ask"));
    cards[(i + 1) % cards.length]?.focus();
  } else if (e.key === " " && replay && e.target === document.body) { e.preventDefault(); ACTIONS.play(); }
});
$("logFind").addEventListener("input", renderLog);

// ---------- live updates ----------

let timer = null;
/** Refresh a moment from now. Busy teams send dozens of events a second; one refresh covers all of them. */
function refreshSoon() {
  timer ??= setTimeout(() => { timer = null; loadAll().catch(fail); }, document.hidden ? 1000 : 200);
}
function connect() {
  const conn = $("conn"), set = (text, on) => { conn.textContent = text; conn.classList.toggle("on", on); };
  if (demo) { set("Demo", true); return; }
  const es = new EventSource("/stream");
  es.onopen = () => { set("Live", true); history = []; refreshSoon(); }; // the office may have been restarted: start over
  es.onerror = () => set("Reconnecting", false);
  es.onmessage = (m) => {
    try { if (JSON.parse(m.data).kind === "agents") staffFor = undefined; } catch { /* ignore */ }
    refreshSoon();
  };
}
window.addEventListener("hashchange", () => { const name = decodeURIComponent(location.hash.slice(1)); if (name) goFloor(name); });

/** Once a second: countdowns, and the timeline's right edge. */
function tick() {
  const now = serverNow();
  for (const el of document.querySelectorAll("[data-expires]")) {
    const end = Number(el.dataset.expires), left = Math.max(0, Math.round(end - now));
    el.firstElementChild.style.width = Math.max(0, Math.min(100, ((end - now) / (end - Number(el.dataset.created))) * 100)) + "%";
    el.lastElementChild.textContent = left ? `${left}s left, ${el.dataset.then}` : "Time's up";
  }
}
setInterval(() => { tick(); if (!replay && !document.hidden && detail && view === "timeline") renderTimeline(); }, 1000);
// people go home on a timer even when nothing new happens
setInterval(() => { if (detail && !replay) { office.relayout(); renderTeams(); renderWelcome(); } }, 15000);

render($("foldBtn"), icon("down"));
setTheme(document.documentElement.dataset.theme);
layoutPanels();
loadAll().catch(fail);
connect();
