import { Office, roleName, bubbleText } from "./office.js";
import { View, drawPerson, baseLook, SKINS, HAIRS, SHIRTS, STYLES } from "./scene.js";

const $ = (id) => document.getElementById(id);
let projects = [];
let project = decodeURIComponent(location.hash.slice(1)) || null;
let detail = null;
let selected = null; // "session:agent"
const seenEvents = new Set();

const office = new Office($("office"), { onSelect: (k) => select(k) });
window.__agentreins = { office }; // handy for debugging in the console
$("zoomIn").addEventListener("click", () => office.zoomAt(1.25));
$("zoomOut").addEventListener("click", () => office.zoomAt(0.8));
$("zoomFit").addEventListener("click", () => office.fit());

// Wardrobe: looks chosen per role ("uniforms"), kept in this browser only.
const WARDROBE_KEY = "agentreins.wardrobe";
let wardrobe = {};
try { wardrobe = JSON.parse(localStorage.getItem(WARDROBE_KEY) || "{}") || {}; } catch { wardrobe = {}; }
office.setWardrobe(wardrobe);
function saveWardrobe() {
  try { localStorage.setItem(WARDROBE_KEY, JSON.stringify(wardrobe)); } catch { /* private mode: keep it for this visit */ }
  office.setWardrobe(wardrobe);
  renderFile();
}

function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "style" && typeof v === "object") Object.assign(el.style, v);
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

const ago = (sec) => sec < 90 ? "just now" : sec < 3600 ? `${Math.round(sec / 60)} min ago` : `${Math.round(sec / 3600)} h ago`;
const money = (n) => "$" + (n || 0).toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4);
const tokens = (n) => (n >= 1e6 ? (n / 1e6).toFixed(1) + "M" : n >= 1e3 ? (n / 1e3).toFixed(1) + "k" : String(n || 0));
const time = (ts) => new Date(ts * 1000).toLocaleTimeString([], { hour12: false });
const STATUS = { running: "Working", waiting: "Needs you", idle: "On a break", done: "Done", stopped: "Stopped" };

async function api(path, body) {
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

// ---------- data ----------
async function loadProjects() {
  projects = await api("/api/projects");
  if (!project && projects.length) project = projects[0].project;
  renderFloors();
}
async function loadDetail() {
  detail = project ? await api("/api/project?name=" + encodeURIComponent(project)) : null;
  office.setData(detail, project);
  renderApprovals();
  renderStats();
  renderTeams();
  renderFile();
  renderLog();
  updateTitle();
  if (staffFor !== project) loadStaff().catch(console.error);
}
function goFloor(name) {
  if (name === project) return;
  project = name;
  selected = null;
  office.setSelected(null);
  seenEvents.clear();
  history.replaceState(null, "", "#" + encodeURIComponent(name));
  renderFloors();
  loadDetail().catch(console.error);
}
function select(key) {
  selected = selected === key ? null : key;
  office.setSelected(selected);
  renderTeams();
  renderFile();
}
function findAgent(key) {
  if (!detail || !key) return null;
  const i = key.indexOf(":");
  const s = detail.sessions.find((x) => x.session_id === key.slice(0, i));
  const a = s?.agents.find((x) => x.agent_id === key.slice(i + 1));
  return a ? { s, a } : null;
}
async function act(e, path, body) {
  e.currentTarget.disabled = true;
  try { await api(path, body); } catch (err) { alert("agentreins: " + err.message); }
  loadDetail().catch(console.error);
}

// ---------- top ----------
function renderFloors() {
  const nav = $("floors");
  nav.replaceChildren();
  if (!projects.length) { nav.append(h("span", { class: "empty" }, "No projects yet")); return; }
  for (const p of projects) {
    nav.append(h("button", { class: "floor", "aria-current": p.project === project ? "true" : "false", title: p.project, onclick: () => goFloor(p.project) },
      p.project,
      p.waiting_agents ? h("span", { class: "n warn", title: "Waiting for your permission" }, p.waiting_agents + " need you") : null,
      p.running_agents ? h("span", { class: "n", title: "Agents working" }, p.running_agents) : null));
  }
}

function renderStats() {
  const box = $("stats");
  box.replaceChildren();
  const sessions = detail?.sessions ?? [];
  const live = sessions.filter((s) => !s.ended);
  const agents = live.flatMap((s) => s.agents);
  const working = agents.filter((a) => a.status === "running").length;
  const waiting = agents.filter((a) => a.status === "waiting").length;
  const spend = sessions.reduce((n, s) => n + (s.cost_usd || 0), 0);
  const tool = sessions.reduce((n, s) => n + s.agents.reduce((m, a) => m + a.tool_calls, 0), 0);
  const stat = (k, v, cls) => h("div", { class: "stat" + (cls ? " " + cls : "") }, h("div", { class: "k" }, k), h("div", { class: "v" }, v));
  box.append(
    stat("Working now", String(working)),
    stat("Needs you", String(waiting), waiting ? "warn" : ""),
    stat("Spend", spend > 0 ? money(spend) : "—"),
    stat("Tool calls", String(tool)),
  );
  $("officeTitle").textContent = project ? `Office · ${project}` : "Office";
}

// ---------- teams ----------
function renderTeams() {
  const box = $("teams");
  box.replaceChildren();
  if (!detail || !detail.sessions.length) {
    box.append(h("p", { class: "empty" }, "No teams yet. Run ", h("code", {}, "npx agentreins init"), " in a project, then start Claude Code there."));
    return;
  }
  const order = { waiting: 0, running: 1, stopped: 2, idle: 3, done: 4 };
  for (const s of detail.sessions.slice(0, 6)) {
    const active = s.agents.filter((a) => a.status === "running" || a.status === "waiting");
    const over = s.budget_usd != null && s.cost_usd >= s.budget_usd;
    const input = h("input", { type: "number", min: "0", step: "0.5", value: s.budget_usd ?? "", placeholder: "No limit", "aria-label": "Budget in US dollars" });
    const agents = [...s.agents].sort((a, b) => (order[a.status] - order[b.status]) || (a.agent_id === "main" ? -1 : 1));
    const shown = agents.slice(0, 10);
    const pct = s.budget_usd ? Math.min(100, (s.cost_usd / s.budget_usd) * 100) : 0;
    box.append(h("div", { class: "team" + (s.ended ? " closed" : "") },
      h("div", { class: "team-head" },
        h("span", { class: "name" }, "Team " + s.session_id.slice(0, 4)),
        h("span", { class: "meta" }, s.ended ? "Closed" : `${active.length} working`),
        h("span", { class: "spacer" }),
        !s.ended && active.length
          ? (s.stop_requested
            ? [h("span", { class: "pending" }, "Stopping…"), h("button", { class: "btn sm", onclick: (e) => act(e, "/api/unstop", { session_id: s.session_id }) }, "Cancel")]
            : h("button", { class: "btn sm danger", title: "Stop every agent in this team at its next step", onclick: (e) => act(e, "/api/stop", { session_id: s.session_id }) }, "Stop all"))
          : null),
      h("div", { class: "budget" },
        h("span", {}, "Spent ", h("span", { class: "spent" }, money(s.cost_usd))),
        over ? h("span", { class: "pill over" }, "Over budget") : null,
        h("span", { style: { flex: "1" } }),
        h("label", {}, "Budget $ ", input),
        h("button", { class: "btn sm", onclick: (e) => {
          const v = input.value.trim();
          act(e, "/api/budget", { session_id: s.session_id, usd: v === "" ? null : Number(v) });
        } }, "Set"),
        s.budget_usd ? h("div", { class: "bar" + (over ? " over" : ""), role: "progressbar", "aria-valuenow": Math.round(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, h("span", { style: { width: pct + "%" } })) : null),
      h("ul", { class: "roster" }, shown.map((a) => {
        const key = s.session_id + ":" + a.agent_id;
        return h("li", {},
          h("button", { class: "who", "aria-pressed": selected === key ? "true" : "false", onclick: () => select(key) },
            h("span", { class: "dot " + a.status }),
            h("span", { class: "nm" }, roleName(a)),
            a.agent_id === "main" ? null : h("span", { class: "id" }, a.agent_id.slice(0, 6)),
            h("span", { class: "st" }, (STATUS[a.status] ?? a.status) + (a.cost_usd ? " · " + money(a.cost_usd) : ""))),
          (a.status === "running" || a.status === "waiting") && !s.ended
            ? (a.stop_requested || s.stop_requested
              ? h("span", { class: "pending", title: "Stops at its next step" }, "Stopping")
              : h("button", { class: "btn sm danger", "aria-label": "Stop " + roleName(a), onclick: (e) => act(e, "/api/stop", { session_id: s.session_id, agent_id: a.agent_id }) }, "Stop"))
            : null);
      })),
      agents.length > shown.length ? h("p", { class: "hint" }, `And ${agents.length - shown.length} more`) : null));
  }
  if (!detail.sessions.some((s) => s.cost_usd > 0)) {
    box.append(h("div", { class: "note" }, "See tokens, spend and budgets per agent: run ", h("code", {}, "npx agentreins cost on"), " and restart Claude Code."));
  }
}

// ---------- agent card ----------
function avatar(a, s) {
  const c = document.createElement("canvas");
  const W = 64, H = 76, dpr = window.devicePixelRatio || 1;
  c.width = W * dpr; c.height = H * dpr; c.style.width = W + "px"; c.style.height = H + "px";
  const ctx = c.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  drawPerson(new View(ctx, 36, W / 2, H - 4), 0, 0, office.lookOf(a, s), { pose: a.status === "waiting" ? "ask" : "stand", facing: "toward", grey: a.status === "stopped" });
  c.setAttribute("aria-hidden", "true");
  return c;
}

function renderFile() {
  const box = $("file");
  box.replaceChildren();
  const found = findAgent(selected);
  if (!found) {
    box.append(h("p", { class: "empty" }, "Click someone in the office, or a name under Teams, to see what they're doing."));
    return;
  }
  const { s, a } = found;
  const active = (a.status === "running" || a.status === "waiting") && !s.ended;
  const pending = a.stop_requested || s.stop_requested;
  const fact = (k, v) => h("div", { class: "fact" }, h("dt", {}, k), h("dd", {}, v));
  box.append(
    h("div", { class: "agent-head" },
      h("div", { class: "avatar" }, avatar(a, s)),
      h("div", {},
        h("div", { class: "title" }, roleName(a)),
        h("div", { class: "sub" }, h("span", { class: "dot " + a.status }), STATUS[a.status] ?? a.status, " · ", a.agent_id === "main" ? "main agent" : a.agent_id.slice(0, 10)),
        h("div", { class: "sub" }, "Team " + s.session_id.slice(0, 4), a.model ? " · " + a.model : ""))),
    h("dl", { class: "facts" },
      fact("Spend", a.cost_usd ? money(a.cost_usd) : "—"),
      fact("Tool calls", String(a.tool_calls)),
      fact("Tokens in / out", a.output_tokens ? `${tokens(a.input_tokens)} / ${tokens(a.output_tokens)}` : "—"),
      fact("Cached", a.cache_read_tokens ? tokens(a.cache_read_tokens) : "—")),
    h("p", { class: "doing" + (a.status === "waiting" ? " warn" : "") },
      h("b", {}, a.status === "waiting" ? "Waiting for your OK: " : "Now: "),
      a.last_tool ? `${a.last_tool} ${a.last_summary ?? ""}` : bubbleText(a)),
    approvalFor(s, a) ? approvalButtons(approvalFor(s, a), { withReason: false }) : null,
    h("div", { class: "actions" },
      active && !pending ? h("button", { class: "btn danger", onclick: (e) => act(e, "/api/stop", { session_id: s.session_id, agent_id: a.agent_id }) }, "Stop " + (a.agent_id === "main" ? "the lead" : "this agent")) : null,
      active && pending ? [h("span", { class: "pending" }, "Stopping at its next step"), h("button", { class: "btn", onclick: (e) => act(e, "/api/unstop", { session_id: s.session_id, agent_id: a.agent_id }) }, "Cancel")] : null,
      a.status === "waiting" && !approvalFor(s, a) ? h("span", { class: "hint", style: { margin: "0" } }, "Answer the prompt in your terminal.") : null),
    wardrobeEditor(a, s),
  );
}

function wardrobeEditor(a, s) {
  const role = roleName(a);
  const isLead = a.agent_id === "main";
  const cur = { ...baseLook(isLead ? s.session_id : a.agent_id, isLead), ...(wardrobe[role] ?? {}) };
  const set = (part, i) => { wardrobe[role] = { ...cur, [part]: i }; saveWardrobe(); };
  const swatches = (part, colors, extra = []) => h("div", { class: "swatches" },
    [...extra, ...colors.map((c, i) => [i, c])].map(([i, c]) => h("button", {
      class: "swatch", style: { background: c }, "aria-label": `${part} ${i + 1}`, "aria-pressed": cur[part] === i ? "true" : "false", onclick: () => set(part, i),
    })));
  return h("div", { class: "wardrobe" },
    h("div", { class: "wardrobe-head" }, h("b", {}, `Look for every ${role}`),
      wardrobe[role] ? h("button", { class: "btn sm", onclick: () => { delete wardrobe[role]; saveWardrobe(); } }, "Reset") : null),
    h("div", { class: "wrow" }, h("span", { class: "lbl" }, "Hair"), swatches("hair", HAIRS)),
    h("div", { class: "wrow" }, h("span", { class: "lbl" }, "Style"), h("div", { class: "seg" }, STYLES.map((st, i) =>
      h("button", { "aria-pressed": cur.style % STYLES.length === i ? "true" : "false", onclick: () => set("style", i) }, st)))),
    h("div", { class: "wrow" }, h("span", { class: "lbl" }, "Skin"), swatches("skin", SKINS)),
    h("div", { class: "wrow" }, h("span", { class: "lbl" }, "Outfit"), swatches("shirt", SHIRTS, isLead ? [[-1, "#273449"]] : [])),
    h("p", { class: "hint" }, isLead ? "Applies to every team lead. Saved in this browser." : `A uniform for all ${role} agents. Saved in this browser.`));
}

// ---------- approvals ----------
const approvalFor = (s, a) => (detail?.approvals ?? []).find((p) => p.session_id === s.session_id && p.agent_id === a.agent_id);

const reasonDraft = new Map(); // keeps what you typed while the page refreshes
function approvalButtons(p, { withReason = true } = {}) {
  const reason = withReason
    ? h("input", { type: "text", class: "reason", placeholder: "Reason for Claude, if you deny (optional)", "aria-label": "Reason, if you deny", value: reasonDraft.get(p.id) ?? "", oninput: (e) => reasonDraft.set(p.id, e.target.value) })
    : null;
  const decide = (choice) => (e) => act(e, "/api/decide", { id: p.id, choice, message: reasonDraft.get(p.id) ?? "" });
  return h("div", { class: "decide" },
    h("div", { class: "decide-row" },
      h("button", { class: "btn approve", onclick: decide("allow") }, "Approve"),
      p.always ? h("button", { class: "btn", title: "Approve, and add this rule so Claude won't ask again: " + p.always.label, onclick: decide("always") }, "Always allow") : null,
      h("button", { class: "btn danger", onclick: decide("deny") }, "Deny"),
      h("button", { class: "btn link", title: "Let Claude Code ask in your terminal instead", onclick: decide("terminal") }, "Answer in terminal")),
    reason);
}

let approvalsKey = "";
function renderApprovals() {
  const box = $("approvals");
  const list = detail?.approvals ?? [];
  // agents waiting on a question that went to the terminal (office closed, or the wait ran out)
  const held = new Set(list.map((p) => p.session_id + ":" + p.agent_id));
  const inTerminal = (detail?.sessions ?? []).filter((s) => !s.ended)
    .flatMap((s) => s.agents.filter((a) => a.status === "waiting" && !held.has(s.session_id + ":" + a.agent_id)).map((a) => ({ s, a })));
  // only rebuild when the set of requests changes, so typing and focus aren't lost
  const key = list.map((p) => p.id).join(",") + "|" + inTerminal.map(({ s, a }) => s.session_id + a.agent_id).join(",");
  if (key === approvalsKey) return;
  approvalsKey = key;
  box.replaceChildren();
  for (const { s, a } of inTerminal) {
    const age = (detail.now ?? Date.now() / 1000) - a.last_seen;
    const stale = age > 600;
    box.append(h("article", { class: "ask-card terminal" },
      h("div", { class: "ask-head" },
        h("span", { class: "ask-label" }, stale ? "Probably already answered" : "Answer in your terminal"),
        h("span", { class: "ask-who" }, `${roleName(a)} · Team ${s.session_id.slice(0, 4)}`),
        h("span", { class: "ask-time" }, ago(age))),
      h("p", { class: "ask-what" }, "Wants to use ", h("b", {}, a.last_tool ?? "a tool"), "."),
      a.last_summary ? h("pre", { class: "ask-detail" }, a.last_summary) : null,
      h("p", { class: "hint", style: { margin: "0 0 10px" } }, stale
        ? "This request is old. If you've already answered it, dismiss it."
        : "This request came in while the office wasn't open, or after the 90-second window, so Claude Code is asking in the terminal where you started it. Approve buttons appear here for requests that arrive while this page is open."),
      h("div", { class: "decide-row" },
        h("button", { class: "btn", onclick: (e) => act(e, "/api/dismiss", { session_id: s.session_id, agent_id: a.agent_id }) }, "Dismiss"),
        h("button", { class: "btn danger", onclick: (e) => act(e, "/api/stop", { session_id: s.session_id, agent_id: a.agent_id }) }, "Stop this agent"))));
  }
  if (!list.length) return;
  for (const p of list) {
    const s = detail.sessions.find((x) => x.session_id === p.session_id);
    const a = s?.agents.find((x) => x.agent_id === p.agent_id) ?? { agent_id: p.agent_id, agent_type: p.agent_type };
    box.append(h("article", { class: "ask-card" },
      h("div", { class: "ask-head" },
        h("span", { class: "ask-label" }, "Needs your answer"),
        h("span", { class: "ask-who" }, `${roleName(a)} · Team ${p.session_id.slice(0, 4)}`),
        h("span", { class: "ask-time", "data-expires": p.expires }, "")),
      h("p", { class: "ask-what" }, "Wants to use ", h("b", {}, p.tool ?? "a tool"), p.always ? h("span", { class: "hint", style: { margin: "0 0 0 8px" } }, "Always allow adds: " + p.always.label) : null),
      h("pre", { class: "ask-detail" }, p.detail || "(no details)"),
      approvalButtons(p)));
  }
  tickApprovals();
}
function tickApprovals() {
  const now = Date.now() / 1000 + (office.offset || 0);
  for (const el of document.querySelectorAll("[data-expires]")) {
    const left = Math.max(0, Math.round(Number(el.dataset.expires) - now));
    el.textContent = left ? `Asks in the terminal in ${left}s` : "Moving to the terminal…";
  }
}
setInterval(tickApprovals, 1000);

// ---------- staff (custom sub-agents) ----------
let staff = null, staffFor = undefined;
let hiring = false;
async function loadStaff() {
  staffFor = project;
  staff = project ? await api("/api/agents?project=" + encodeURIComponent(project)) : null;
  if (!hiring) renderStaff();
}
$("hireBtn").addEventListener("click", () => { hiring = !hiring; renderStaff(); });

function renderStaff() {
  const box = $("staff");
  box.replaceChildren();
  $("hireBtn").textContent = hiring ? "Cancel" : "Hire an agent";
  if (!staff) { box.append(h("p", { class: "empty" }, "Pick a project first.")); return; }
  if (hiring) { box.append(hireForm()); return; }
  const all = [...staff.project, ...staff.personal];
  if (!all.length) {
    box.append(h("p", { class: "empty" }, "No custom agents yet. Hire one, and Claude will hand it work that fits its job."));
    return;
  }
  box.append(h("ul", { class: "staff" }, all.map((d) => h("li", {},
    h("div", { class: "staff-top" }, h("b", {}, d.name), h("span", { class: "tag" }, d.scope === "project" ? "This project" : "All projects"), d.model ? h("span", { class: "tag" }, d.model) : null),
    h("p", {}, d.description),
    d.tools ? h("p", { class: "hint", style: { margin: "2px 0 0" } }, "Tools: " + d.tools) : null))));
}

function hireForm() {
  const err = h("p", { class: "form-error", role: "alert" });
  const name = h("input", { type: "text", placeholder: "test-writer", required: true, maxlength: "48", autocomplete: "off" });
  const desc = h("textarea", { rows: "2", placeholder: "Writes and fixes unit tests. Use when code changes need tests.", maxlength: "400" });
  const prompt = h("textarea", { rows: "5", placeholder: "You write focused unit tests that match the project's style. Run them and fix failures before you finish.", maxlength: "8000" });
  const model = h("select", {}, staff.models.map((m) => h("option", { value: m }, m === "inherit" ? "Same as the lead" : m[0].toUpperCase() + m.slice(1))));
  const defaults = new Set(["Read", "Grep", "Glob"]);
  const tools = staff.tools.map((t) => h("label", { class: "chip" }, h("input", { type: "checkbox", value: t, checked: defaults.has(t) }), t));
  const field = (label, el, help) => h("label", { class: "field" }, h("span", {}, label), el, help ? h("small", {}, help) : null);
  const submit = async (e) => {
    e.preventDefault();
    err.textContent = "";
    const body = {
      project, name: name.value.trim(), description: desc.value.trim(), prompt: prompt.value.trim(), model: model.value,
      tools: tools.map((l) => l.querySelector("input")).filter((i) => i.checked).map((i) => i.value),
    };
    if (!body.name) { err.textContent = "Give the agent a name."; name.focus(); return; }
    try {
      const r = await api("/api/agents", body);
      hiring = false;
      await loadStaff();
      $("staff").prepend(h("p", { class: "note" }, `Hired ${r.name}. Saved to ${r.file}. Claude will use it when a task fits, or ask "use the ${r.name} agent to …".`));
    } catch (ex) { err.textContent = ex.message; }
  };
  return h("form", { class: "hire", onsubmit: submit },
    field("Name", name, "Lowercase letters, numbers and dashes."),
    field("Job description", desc, "When should Claude hand work to this agent?"),
    h("div", { class: "field" }, h("span", {}, "Tools it may use"), h("div", { class: "chips" }, tools)),
    field("Model", model),
    field("Instructions", prompt, "How it should do the job."),
    err,
    h("div", { class: "actions" }, h("button", { class: "btn approve", type: "submit" }, "Hire"), h("span", { class: "hint", style: { margin: "0" } }, staff.projectDir ? "Saved in " + staff.projectDir + "/.claude/agents/" : "")));
}

// ---------- activity ----------
const WHAT = {
  prompt: ["Prompt", "start"], agent_start: ["Joined", "start"], agent_stop: ["Finished", ""], tool_call: ["Tool", ""], tool_result: ["Result", ""],
  tool_error: ["Error", "stop"], permission: ["Asks OK", "wait"], approval: ["Answered", "start"], stop: ["Turn ended", ""], session_end: ["Closed", ""], budget: ["Budget", "stop"], other: ["Event", ""],
};
function renderLog() {
  const body = $("log");
  body.replaceChildren();
  const events = detail?.events ?? [];
  const fresh = seenEvents.size > 0;
  for (const ev of events) {
    const [label, cls] = ev.decision === "stop" ? ["Stopped", "stop"]
      : ev.type === "approval" ? (ev.decision === "allow" ? ["Approved", "start"] : ["Denied", "stop"])
      : WHAT[ev.type] ?? [ev.type, ""];
    body.append(h("tr", { class: fresh && !seenEvents.has(ev.id) ? "new" : null },
      h("td", { class: "t" }, time(ev.ts)),
      h("td", { class: "who-c" }, ev.agent_id === "main" ? "Lead" : roleName(ev)),
      h("td", {}, h("span", { class: "tag " + cls }, label)),
      h("td", { class: "d" }, [ev.tool, ev.summary, ev.reason].filter(Boolean).join(" · "))));
  }
  for (const ev of events) seenEvents.add(ev.id);
  if (!events.length) body.append(h("tr", {}, h("td", { colspan: "4", class: "t" }, "No activity yet")));
}

function updateTitle() {
  const waiting = projects.reduce((n, p) => n + (p.waiting_agents || 0), 0);
  document.title = (waiting ? `(${waiting}) ` : "") + "agentreins" + (project ? " · " + project : "");
}

// ---------- live updates ----------
let timer = null;
function refreshSoon() {
  clearTimeout(timer);
  timer = setTimeout(() => loadProjects().then(loadDetail).catch(console.error), 150);
}
function connect() {
  const conn = $("conn");
  const es = new EventSource("/stream");
  es.onopen = () => { conn.textContent = "Live"; conn.classList.add("live"); refreshSoon(); };
  es.onerror = () => { conn.textContent = "Reconnecting"; conn.classList.remove("live"); };
  es.onmessage = (m) => {
    try { if (JSON.parse(m.data).kind === "agents") staffFor = undefined; } catch { /* ignore */ }
    refreshSoon();
  };
}

window.addEventListener("hashchange", () => {
  const name = decodeURIComponent(location.hash.slice(1));
  if (name) goFloor(name);
});
const tick = () => { $("clock").textContent = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); };
tick(); setInterval(tick, 10000);
// people walk home on a timer even when nothing new happens
setInterval(() => { if (detail) office.relayout(); }, 15000);

loadProjects().then(loadDetail).catch(console.error);
connect();
