// The board: the same agents as in the office, each at a desk that is their card, in four columns. When an agent's day
// changes, they get up and carry their desk to the next column.
import { h, icon, render, $ } from "../lib/dom.js";
import { activityOf, clock, deskSpend, doing, doingNow, hash, lasted, limitShare, limitTone, money, roleName, spent, teamTitle } from "../lib/labels.js";
import { toolMark, toolName } from "../lib/tools.js";
import { state, nameOf } from "../state.js";
import { office } from "../stage.js";
import { person } from "../panels/parts.js";
import { askCard, terminalCard, tick } from "../panels/requests.js";
import { HABIT } from "../crew/pose.js";
import { copyPictures } from "../crew/crew.js";
import { COLUMNS, cardsOf, seatsFor } from "./columns.js";
import { Lines } from "./lines.js";
import { Motion } from "./motion.js";
import { makeRoom, MOST, mouseAt, pointer, send, tap } from "./pointers.js";

const motion = new Motion($("fly")), lines = new Lines($("lines"), $("columns"));
/** Finished cards shown before "Show more". */
const DONE_SHOWN = 14;
/** Whoever has just finished stays this long to celebrate, then their desk is put away. */
const PARTY_MS = 5200;
const TEAM_COLORS = 6;

let hands = new Set(); // who has a pointer
let across = 0, stacks = []; // in the first column: how many desks side by side, and who sits where

const nothing = () => ({ order: "", floor: null, cards: new Map(), counts: {}, head: {} });
let drawn = nothing(); // the board as it was last drawn
const party = new Map(); // card key -> when their celebration ends
const colors = new Map(); // team -> its color, kept while the page is open

const teamColor = (session_id) => { if (!colors.has(session_id)) colors.set(session_id, colors.size % TEAM_COLORS); return colors.get(session_id); };
const colorOf = (session_id) => `var(--t${teamColor(session_id)})`;
const teamStyle = (session_id) => `--team:${colorOf(session_id)};--deep:var(--d${teamColor(session_id)});--point:var(--p${teamColor(session_id)})`;

/** Draw the board. `still`: without movement. `from`: where each agent stands in the office, to fly in from there. */
export function renderBoard({ still = false, from = null } = {}) {
  if (state.mode !== "board") return;
  const now = state.shown?.now ?? 0, everyone = [...office.visibleSessions()].sort((a, b) => a.started - b.started);
  if (!everyone.some((s) => s.session_id === state.team)) state.team = null;
  const teams = state.team ? everyone.filter((s) => s.session_id === state.team) : everyone, cols = cardsOf(teams, state.shown?.events ?? [], now);
  // a question always shows, whatever team or project you're looking at: it has a time limit
  const shown = new Set(cols.needs.map((x) => x.key)), elsewhere = state.replay ? [] : state.approvals.filter((p) => !shown.has(p.session_id + ":" + p.agent_id));
  cols.done.sort((x, y) => Number(y.a.status === "idle") - Number(x.a.status === "idle")); // whoever waits for your next prompt comes first
  const hidden = state.allDone ? 0 : Math.max(0, cols.done.length - DONE_SHOWN), counts = Object.fromEntries(COLUMNS.map((c) => [c.id, cols[c.id].length]));
  counts.needs += elsewhere.length;
  if (hidden) cols.done.length = DONE_SHOWN;

  const calm = still || motion.still, first = !drawn.cards.size || drawn.floor !== state.project;
  for (const { key, a } of cols.done) if (!calm && !first && a.status === "done" && drawn.cards.has(key) && drawn.cards.get(key).col !== "done") celebrate(key);
  across ||= acrossOf();
  stacks = seatsFor(stacks, cols.working.map((x) => x.key), across);
  for (const x of cols.working) { x.at = stacks.findIndex((list) => list.includes(x.key)); x.row = stacks[x.at].indexOf(x.key); }
  cols.working.sort((x, y) => x.row - y.row || x.at - y.at);
  hands = new Set([...cols.working, ...cols.look].filter((x) => x.a.status === "running").sort((x, y) => y.a.last_seen - x.a.last_seen).slice(0, MOST).map((x) => x.key));
  const size = sizeOf(), order = JSON.stringify([state.project, size, COLUMNS.map((c) => cols[c.id].map((x) => shapeOf(x, c.id, now))), elsewhere.map((p) => p.id)]);
  const moved = order !== drawn.order, animate = !calm && moved;
  // reading positions makes the browser stop and measure, so only when something is about to move
  const was = animate && !first ? new Map([...cardEls()].map((el) => [el.dataset.key, { rect: motion.rectOf(el), col: el.closest(".col").dataset.col, tall: motion.flights.has(el.dataset.key) ? 0 : el.querySelector(".plate")?.offsetHeight ?? 0 }])) : new Map();
  // a copy of each desk that's about to be put away
  const old = new Map(animate && !first ? cols.done.filter((x) => isRow(x, "done") && drawn.cards.get(x.key)?.col === "done" && !drawn.cards.get(x.key).row && was.has(x.key)).map((x) => { const el = cardEl(x.key), copy = el.cloneNode(true); copyPictures(el, copy); copy.style.setProperty("--s", size); return [x.key, copy]; }) : []);
  if (!animate && moved) motion.landAll();

  const cards = new Map(), draw = (col) => (x) => {
    const sign = col === "needs" ? null : signOf(x, col, now, size), same = sign && drawn.cards.get(x.key)?.sign === sign;
    cards.set(x.key, { sign, col, row: isRow(x, col), line: lineOf(x, now), x });
    state.habits.set(x.key, { habit: habitOf(x, col), tie: teamColor(x.s.session_id) });
    return same ? h("li", { "data-key": x.key, "data-same": true }) : col === "needs" ? needsCard(x, size) : isRow(x, col) ? row(x) : card(x, col, now, size);
  };
  state.habits.clear();
  const head = figures(everyone, counts, cols);
  render($("boardHead"), header(everyone, head));
  render($("columns"), COLUMNS.map(({ id, title, empty }) => h("section", { class: "col", "data-key": id, "data-col": id, "aria-label": title },
    h("header", {}, h("h2", {}, title), h("span", { class: "tally", "data-n": id }, counts[id] || null), h("i", { class: "flow", "aria-hidden": "true" })),
    h("ol", { class: "cards", style: `--s:${size}` + (id === "working" ? `;--across:${across}` : ""), "aria-live": id === "needs" ? "polite" : null },
      cols[id].map(draw(id)),
      id === "needs" ? elsewhere.map((p) => h("li", { class: "card needs", "data-key": "p:" + p.id }, h("div", { class: "plate" }, askCard(p)))) : null,
      !counts[id] ? h("li", { class: "nobody", "data-key": "nobody" }, empty) : null,
      id === "done" && hidden ? h("li", { class: "more", "data-key": "more" }, h("button", { type: "button", class: "btn sm", "data-act": "allDone" }, `Show ${hidden} more`)) : null))));
  tick(); // the countdowns on the questions

  const before = drawn;
  drawn = { order, floor: state.project, cards, counts, head };
  lines.set(teams.flatMap((s) => (cards.has(s.session_id + ":main") ? s.agents.filter((a) => a.agent_id !== "main" && cards.has(s.session_id + ":" + a.agent_id) && cards.get(s.session_id + ":" + a.agent_id).col !== "done").map((a) => ({ lead: s.session_id + ":main", to: s.session_id + ":" + a.agent_id, color: colorOf(s.session_id) })) : [])));
  point(pointed);
  makeRoom();
  if (calm) return;
  if (animate) { hideLines(); move(was, first, from, before, old); }
  if (first) return;
  for (const { id } of COLUMNS) if (counts[id] !== before.counts[id]) motion.swap(document.querySelector(`.tally[data-n="${id}"]`));
  for (const [name, text] of Object.entries(head)) if (before.head[name] !== text) roll(document.querySelector(`[data-figure="${name}"]`), before.head[name], text);
  for (const [key, { line, col }] of cards) if (before.cards.get(key)?.col === col && before.cards.get(key).line !== line) { const el = cardEl(key), text = el?.querySelector(".card-line > span"); motion.swap(text); tap(el?.querySelector(".hand"), text); }
}

const cardEls = () => $("columns").querySelectorAll(".card");
const cardEl = (key) => $("columns").querySelector(`.card[data-key="${CSS.escape(key)}"]`);
const acrossOf = () => { const w = $("columns").querySelector('[data-col="working"] .cards')?.clientWidth ?? $("columns").clientWidth * (innerWidth < 700 ? 1 : innerWidth < 1000 ? 0.5 : 0.37); return Math.max(1, Math.floor((w - 15) / (innerWidth < 1000 ? 300 : 227))); };
new ResizeObserver(() => { const n = state.mode === "board" ? acrossOf() : across; if (n !== across) { across = n; renderBoard(); } }).observe($("columns"));
/** How big people are, in pixels per metre: bigger windows have room for bigger people. */
const sizeOf = () => (innerWidth >= 1700 ? 142 : innerWidth >= 1360 ? 130 : innerWidth >= 1000 ? 116 : 126);

/** Everything has its new place: now show how it got there. */
function move(was, first, from, before, desks) {
  const speed = state.replay?.playing && state.speed > 8 ? 2 : 1;
  let i = 0, slid = 0;
  for (const el of [...cardEls()]) {
    const key = el.dataset.key, old = was.get(key), col = el.closest(".col").dataset.col, x = drawn.cards.get(key)?.x;
    if (first) {
      const spot = from?.get(key);
      if (spot) motion.carry(el, inHands(x, el, col), { left: spot.x, top: spot.y, width: 0 }, { small: 0.16, delay: Math.min(420, i++ * 34), then: (landed) => motion.unfold(landed?.querySelector(".plate")) });
      else motion.rise(el, Math.min(420, i++ * 30));
    } else if (old && old.col === col) {
      if (motion.flights.has(key)) motion.carry(el, inHands(x, el, col), old.rect, { speed: speed * 1.5 }); // it was still in the air: go on from there
      else if (desks.has(key)) motion.fold(el, desks.get(key), old.rect);
      else motion.slide(el, old.rect, slid++);
    } else {
      // a new sub-agent sets off from its lead's desk
      const lead = was.get(key.slice(0, key.lastIndexOf(":")) + ":main"), start = old?.rect ?? lead?.rect;
      if (!start || !x) { motion.rise(el, i++ * 40); continue; }
      if (!old && speed === 1) send($("fly"), cardEl(key.slice(0, key.lastIndexOf(":")) + ":main"), el, `New work for ${nameOf(x.s, x.a) ?? "someone"}`);
      motion.carry(el, inHands(x, el, col), start, { speed, small: old ? 1 : 0.3, tall: old?.tall, delay: Math.min(360, i++ * 90) + (old ? 0 : 420), then: (landed) => arrive(landed, key, col, before) });
    }
  }
}

function arrive(el, key, col, before) {
  if (!el) return;
  motion.unfold(el.querySelector(".plate"));
  if (el.querySelector(".seal")) motion.pop(el.querySelector(".seal"));
  if (col === "working" && !before.cards.has(key)) lines.flash(key); // and this is who sent them
  if (party.has(key) && before.cards.has(key)) { const r = el.getBoundingClientRect(); motion.cheer({ x: r.right - Math.min(84, r.width * 0.3), y: r.top + 34 }); }
}

function celebrate(key) {
  party.set(key, performance.now() + PARTY_MS);
  setTimeout(() => { party.delete(key); renderBoard(); }, PARTY_MS + 60);
}

/** A card as it looks in its agent's hands: the plate with its title, and feet running below. */
function inHands(x, el, col) {
  if (!x || isRow(x, col)) { const copy = el.cloneNode(true); copy.style.height = el.offsetHeight + "px"; return copy; }
  const { s, a, key } = x, size = sizeOf();
  return h("div", { class: "card" + (a.agent_id === "main" ? " lead" : ""), style: `${teamStyle(s.session_id)};--s:${size}` },
    seat(x, "carry", size), h("span", { class: "plate" }, h("span", { class: "card-title" }, titleOf(s, a) ?? doingNow(a, state.shown?.now ?? 0)), h("span", { class: "card-line" }, h("span", {}, col === "needs" ? "Needs you" : doingNow(a, state.shown?.now ?? 0)))),
    person(s, a, key, "carry", { view: "feet", size }));
}

/**
 * Leave for the office. Call this before anything on the page moves, and what it returns once everyone's place in the
 * office is known: then each card shrinks into its agent.
 */
export function leaveBoard() {
  motion.landAll();
  party.clear();
  drawn = nothing();
  if (motion.still) return () => {};
  const view = $("columns").getBoundingClientRect(), top = Math.max(0, view.top), bottom = Math.min(innerHeight, view.bottom);
  const seen = [...cardEls()].map((el) => [el, el.getBoundingClientRect()]).filter(([, r]) => r.top < bottom && r.bottom > top).slice(0, 16);
  const copies = seen.map(([el, r]) => [el.dataset.key, motion.copy(el, r)]);
  return (spots) => copies.forEach(([key, copy], i) => (spots.has(key) ? motion.shrink(copy, spots.get(key), i * 16) : copy.remove()));
}

// ---------- who gave work to whom ----------

let pointed = null, pointing = null, linesBack = null;

/** Bring forward the team of the card you point at, or of the one you opened. */
function point(key) {
  const now = key ?? state.selected, team = now && drawn.cards.has(now) ? now.slice(0, now.lastIndexOf(":")) : null, mates = team && [...drawn.cards.keys()].filter((k) => k.startsWith(team + ":")).length > 1;
  $("columns").classList.toggle("focus", Boolean(mates && key));
  for (const el of cardEls()) el.classList.toggle("mate", Boolean(mates && key) && el.dataset.key.startsWith(team + ":"));
  lines.focus(mates ? team + ":main" : null);
}

/** Lines are drawn again once everyone has arrived. */
function hideLines() {
  $("lines").classList.add("away");
  clearTimeout(linesBack);
  linesBack = setTimeout(() => { lines.place(); $("lines").classList.remove("away"); }, 1250);
}

$("columns").addEventListener("pointerover", (e) => {
  if (e.pointerType === "touch") return;
  const key = e.target.closest?.(".card")?.dataset.key ?? null;
  if (key === pointed && !pointing) return;
  clearTimeout(pointing);
  pointing = setTimeout(() => { pointing = null; pointed = key; point(key); }, key ? 260 : 120); // only when you mean it
});
$("columns").addEventListener("pointerleave", () => { clearTimeout(pointing); pointing = setTimeout(() => { pointing = null; pointed = null; point(null); }, 120); });

addEventListener("pointermove", (e) => { if (state.mode === "board") mouseAt(e.pointerType === "touch" ? null : { x: e.clientX, y: e.clientY }); }, { passive: true });
document.documentElement.addEventListener("pointerleave", () => mouseAt(null));
$("columns").addEventListener("scroll", makeRoom, { passive: true, capture: true });

// ---------- what the board says ----------

/** Text whose digits can move one by one. */
const digits = (text) => [...text].map((c) => (/\d/.test(c) ? h("span", { class: "digit" }, c) : c));
/** A number has changed: only the digits that are new come up. */
function roll(el, was = "", text) {
  const shape = (t) => t.replace(/\d/g, "0");
  if (!el || shape(was) !== shape(text)) { motion.swap(el); return; }
  const old = was.match(/\d/g) ?? [], now = text.match(/\d/g) ?? [];
  el.querySelectorAll(".digit").forEach((d, i) => { if (old[i] !== now[i]) motion.swap(d); });
}

/** The numbers at the top, as text. */
function figures(teams, counts, cols) {
  const spend = teams.reduce((n, s) => n + (s.cost_usd || 0), 0), estimated = teams.some((s) => s.estimated && s.cost_usd), steps = teams.flatMap((s) => s.agents).reduce((n, a) => n + a.tool_calls, 0);
  const working = counts.working + cols.look.filter((x) => x.a.status === "running").length;
  return { working: working ? `${working} working.` : "All quiet.", needs: counts.needs ? (counts.needs === 1 ? "1 needs you." : `${counts.needs} need you.`) : working ? "Nothing needs you." : "Nobody is working.", spend: spend ? spent(spend, estimated) : "", steps: steps.toLocaleString("en-US"), done: String(counts.done) };
}

function header(teams, now) {
  const figure = (name, label) => (now[name] ? h("div", { "data-key": name }, h("dd", { "data-figure": name }, digits(now[name])), h("dt", {}, label)) : null);
  const chip = (id, attrs, ...kids) => h("button", { type: "button", class: "team-chip", "data-act": "team", "data-session": id, "aria-pressed": String((state.team ?? "") === id), ...attrs }, ...kids);
  return [
    h("div", { class: "headline", "data-key": "headline" },
      h("h1", {}, h("span", { "data-figure": "working" }, digits(now.working)), " ", h("em", { class: /need you|needs you/.test(now.needs) && now.needs[0] !== "N" ? "hot" : null, "data-figure": "needs" }, digits(now.needs))),
      h("dl", { class: "figures" }, figure("spend", "spent"), figure("steps", "steps"), figure("done", "done"))),
    h("div", { class: "board-tools", "data-key": "tools" },
      teams.length > 1 ? h("div", { class: "chips-row", role: "group", "aria-label": "Show one team" }, chip("", { "data-key": "all" }, "All teams"), teams.map((s) => chip(s.session_id, { "data-key": s.session_id, title: `${toolName(s.source)}: ${teamTitle(s)}` },
        h("i", { class: "mark", style: teamStyle(s.session_id), "aria-hidden": "true" }, toolMark(s.source)), h("span", {}, teamTitle(s)),
        s.cost_usd || s.budget_usd != null ? h("b", { class: s.budget_usd != null && s.cost_usd >= s.budget_usd ? "over" : null }, spent(s.cost_usd, s.estimated) + (s.budget_usd != null ? ` of ${money(s.budget_usd)}` : "")) : null))) : h("div", { class: "chips-row" }),
      h("button", { type: "button", class: "btn sm", "data-act": "teamsPanel", "aria-pressed": String(state.teamsPanel), title: "Budgets, limits, staff" }, state.teamsPanel ? "Hide teams" : "Teams and limits")),
  ];
}

/** Everyone's arrow has its own place along the edge of the card. */
const restOf = (key) => hash(key) % 7;
const isActive = (s, a) => !state.replay && !s.ended && ["running", "waiting", "quiet"].includes(a.status);
const timeOf = (a, now) => lasted((["running", "quiet", "waiting"].includes(a.status) ? now : a.last_seen) - a.started).replace(/m \d+s$/, " min").replace(/^\d+s$|^under 1s$/, "just now");
/** What an agent goes by. A lead has no first name: it's the tool itself, so three teams don't have three "Lead"s. */
const callOf = (s, a) => nameOf(s, a) ?? (a.agent_id === "main" ? toolName(s.source) : roleName(a));
const titleOf = (s, a) => (a.agent_id === "main" ? teamTitle(s) : a.task);
/** Finished and put away: a slim row instead of a desk. */
const isRow = ({ key, a }, col) => col === "done" && a.status !== "idle" && !party.has(key);
const lineOf = ({ s, a }, now) => (isActive(s, a) && (a.stop_requested || s.stop_requested) ? "Stopping at its next step" : a.status === "quiet" ? "Last: " + doing({ ...a, status: "running" }, now) : doingNow(a, now));

/** What someone at their desk is doing. */
function habitOf({ key, a, why }, col) {
  if (col === "needs") return "wave";
  if (col === "done") return party.has(key) ? "cheer" : a.status === "idle" ? "rest" : a.status === "stopped" ? "stop" : "done";
  if (col === "look") return a.status === "quiet" ? "sleep" : /limit/.test(why) ? "stress" : "scratch";
  return HABIT[activityOf(a)] ?? "type";
}

/** Whatever changes the size or the place of a card. */
const shapeOf = (x, col, now) => [x.key, x.at, isRow(x, col), titleOf(x.s, x.a), Boolean(x.why), limitShare(x.a) != null && isActive(x.s, x.a), col === "needs" && state.approvals.filter((p) => p.session_id === x.s.session_id && p.agent_id === x.a.agent_id).map((p) => p.id), titleOf(x.s, x.a) ? 0 : lineOf(x, now)];

/** Everything a card shows, as text. The same text means the card needn't be built again. */
function signOf(x, col, now, size) {
  const { key, s, a, why } = x;
  return JSON.stringify([col, x.at, x.row, size, a.status, a.task, s.task, lineOf(x, now), why, timeOf(a, now), deskSpend(a), a.tool_calls, limitShare(a), a.stop_requested || s.stop_requested, isActive(s, a), hands.has(key), state.selected === key, nameOf(s, a), office.lookOf(a, s), party.has(key), habitOf(x, col)]);
}

/** Above the card: the name on the left, and the agent themselves behind its edge. */
function seat(x, habit, size) {
  const { key, s, a } = x, name = callOf(s, a), role = roleName(a);
  return h("span", { class: "seat" }, h("span", { class: "whois" }, h("b", {}, name, a.agent_id === "main" ? null : h("i", { class: "dot" })), name === role ? null : h("span", {}, role)), person(s, a, key, habit, { size, tie: teamColor(s.session_id) }));
}

function card(x, col, now, size) {
  const { key, s, a, why } = x, lead = a.agent_id === "main", title = titleOf(s, a), line = lineOf(x, now), active = isActive(s, a), stopping = active && (a.stop_requested || s.stop_requested), share = active ? limitShare(a) : null, spend = deskSpend(a), id = { "data-session": s.session_id, "data-id": a.agent_id };
  return h("li", { class: "card" + (lead ? " lead" : ""), "data-is": a.status, "data-key": key, style: teamStyle(s.session_id) + (col === "working" ? `;grid-area:${x.row + 1}/${x.at + 1}` : "") },
    h("button", { type: "button", class: "card-open", "data-act": "pick", "data-agent": key, "aria-pressed": String(state.selected === key) },
      seat(x, habitOf(x, col), size),
      h("span", { class: "plate" },
        h("span", { class: "card-title" }, title ?? line),
        why ? h("span", { class: "card-why" }, why) : null,
        title ? h("span", { class: "card-line" + (stopping ? " pending" : "") }, h("span", {}, line)) : null,
        h("span", { class: "card-foot" }, h("span", {}, col === "done" ? clock(a.last_seen).slice(0, 5) : timeOf(a, now)), spend ? h("span", { class: spend.tone === "ok" ? null : "hot" }, spend.text) : null, col === "done" ? null : h("span", { class: "steps" }, `${a.tool_calls} ${a.tool_calls === 1 ? "step" : "steps"}`)),
        share ? h("span", { class: "leash " + limitTone(share), title: `${Math.round(share * 100)}% of its limit used` }, h("i", { style: `width:${Math.min(100, share * 100)}%` })) : null)),
    active && !stopping ? h("button", { type: "button", class: "card-stop", "data-act": "stop", ...id, "aria-label": `Stop ${roleName(a)} ${nameOf(s, a) ?? ""}`.trim(), title: "Stop at the next step" }, icon("stop"), h("span", {}, "Stop")) : null,
    active && stopping && !s.stop_requested ? h("button", { type: "button", class: "card-stop on", "data-act": "unstop", ...id }, "Cancel") : null,
    hands.has(key) ? pointer(callOf(s, a), line, { at: restOf(key) }) : null,
    col === "done" ? h("span", { class: "seal" + (a.status === "idle" ? " rest" : "") }, a.status === "idle" ? "Your turn" : "Done") : null);
}

/** Finished work: who, what, when, how much. */
function row({ key, s, a }) {
  const off = a.status === "stopped", spend = deskSpend(a);
  return h("li", { class: "card slim", "data-is": a.status, "data-key": key, style: teamStyle(s.session_id) },
    h("button", { type: "button", class: "card-open", "data-act": "pick", "data-agent": key, "aria-pressed": String(state.selected === key) },
      h("span", { class: "round" }, person(s, a, key, off ? "stop" : "done", { view: "head", size: 88, still: true })),
      h("span", {}, h("span", { class: "card-title" }, titleOf(s, a) ?? roleName(a)),
        h("span", { class: "card-foot" }, h("span", {}, callOf(s, a)), h("span", {}, clock(a.last_seen).slice(0, 5)), spend ? h("span", {}, spend.text) : null)),
      off ? h("span", { class: "off-mark" }, "Stopped") : h("span", { class: "check", "aria-label": "Done" }, icon("check"))));
}

/** An agent with a question brings the question along: answer it right on the card. */
function needsCard(x, size) {
  const { key, s, a } = x, asks = state.replay ? [] : state.approvals.filter((p) => p.session_id === s.session_id && p.agent_id === a.agent_id);
  return h("li", { class: "card needs", "data-key": key, style: teamStyle(s.session_id) },
    h("button", { type: "button", class: "card-open", "data-act": "pick", "data-agent": key, "aria-pressed": String(state.selected === key), "aria-label": `About ${roleName(a)} ${nameOf(s, a) ?? ""}` }, seat(x, "wave", size)),
    h("div", { class: "plate" }, state.replay ? h("div", { class: "ask" }, h("h2", {}, `${roleName(a)} ${nameOf(s, a) ?? ""}`), h("p", { class: "ask-tool" }, doingNow(a, state.shown.now)))
      : asks.length ? asks.map((p) => askCard(p)) : terminalCard(s, a)),
    pointer(callOf(s, a), "Waiting for you", { at: restOf(key), stay: true }));
}
