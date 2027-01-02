// Loads the data and draws every panel. Also: which floor, which agent, and which moment you're looking at.
import { appendEvents, officeAt } from "./timeline/replay.js";
import { floorNames } from "./office/office.js";
import { $ } from "./lib/dom.js";
import { save, state } from "./state.js";
import { api, demo } from "./api.js";
import { office, timeline } from "./stage.js";
import { renderBar, renderBanner } from "./panels/bar.js";
import { renderWelcome } from "./panels/welcome.js";
import { renderLock } from "./panels/lock.js";
import { renderTeams } from "./panels/teams.js";
import { setApprovals, renderAsks } from "./panels/requests.js";
import { renderCard } from "./panels/agent.js";
import { loadStaff, renderStaffTab } from "./panels/staff.js";
import * as connecting from "./panels/connect.js";
import { windowNow, renderTimeline, renderLog, renderBrakes } from "./panels/dock.js";
import { leaveBoard, renderBoard } from "./board/board.js";
import { copyPictures } from "./crew/crew.js";

const wide = matchMedia("(min-width: 1000px)");

office.onSelect = (key) => select(key);
office.onHover = markHover;
timeline.onSeek = seek;
timeline.onPick = (key) => select(key, false);
if (demo) demo.onChange = refreshSoon;

export async function loadAll() {
  const [ps, asks] = await Promise.all([api("/api/projects"), api("/api/approvals")]);
  state.projects = ps;
  if (!state.project && ps.length) state.project = ps[0].project;
  const floor = state.project;
  // Fetch unseen events in ascending batches so bursts don't skip middle events.
  const path = `/api/project?events=1000&brakes=${state.brakes}&name=${encodeURIComponent(floor)}`;
  let d = null, after = state.history.at(-1)?.id ?? 0;
  const fresh = [];
  for (let i = 0; floor && i < 10; i++) {
    d = await api(`${path}&after=${after}`);
    if (floor !== state.project) return; // moved to another floor meanwhile
    const asc = (d.events ?? []).filter((e) => e.id > after).reverse();
    if (asc.length) { fresh.push(...asc); after = asc.at(-1).id; }
    if (!d.has_more) break;
  }
  if (d?.has_more) {
    d = await api(path);
    if (floor !== state.project) return;
    state.history = (d.events ?? []).reverse();
  } else appendEvents(state.history, fresh);
  if (floor !== state.project) return; // moved to another floor meanwhile
  setApprovals(asks, goFloor, () => { renderAsks(); renderBoard(); });
  if (state.history.length > 4000) state.history.splice(0, state.history.length - 4000);
  if (d) d.events = state.history.slice(-300).reverse(); // newest first
  state.detail = d;
  state.names = floorNames(d?.sessions ?? []);
  office.setNames(state.names);
  if (state.staffFor !== state.project) loadStaff().catch(fail);
  if (showsTools()) loadTools().catch(fail);
  renderAll();
}

/** Is the list of agent tools on the screen? */
export const showsTools = () => !state.project || $("connect").open;
export async function loadTools() { await connecting.loadTools(); if (!state.project) renderWelcome(); }

let timer = null;

/** Refresh a moment from now. Busy teams send dozens of events a second; one refresh covers all of them. */
export function refreshSoon() {
  timer ??= setTimeout(() => { timer = null; loadAll().catch(fail); }, document.hidden ? 1000 : 200);
}

/** Work out what to show (now, or a moment in the past) and hand it to the office. */
function present({ teleport = false } = {}) {
  if (state.detail?.now && !state.replay) state.liveOffset = state.detail.now - Date.now() / 1000;
  if (state.replay) {
    state.shown = officeAt(state.history, state.replay.at, state.detail?.quiet_after);
    for (const s of state.shown.sessions) {
      const is = state.detail?.sessions.find((x) => x.session_id === s.session_id);
      s.task = is?.task ?? s.task; s.source = is?.source ?? s.source;
      for (const a of s.agents) a.task = is?.agents.find((x) => x.agent_id === a.agent_id)?.task ?? null; // events don't say
    }
  } else state.shown = state.detail;
  office.rate = state.replay?.playing ? Math.min(state.speed, 8) : 1;
  office.setData(state.shown, state.project, { teleport });
}

export function renderAll({ teleport, from } = {}) {
  document.body.classList.toggle("bare", !state.project); // nothing connected yet: just the office and how to start
  present({ teleport });
  renderBar();
  renderBanner();
  renderWelcome();
  renderTeams();
  renderStaffTab();
  renderAsks();
  if (state.mode === "board") renderBoard({ still: teleport, from });
  renderCard();
  renderTimeline();
  if (state.view === "log") renderLog();
  renderBrakes();
  layoutPanels();
}

/** Open the right-hand panel only when it has something in it, and tell the office what's covered. */
export function layoutPanels() {
  const open = $("asks").childElementCount > 0 || $("card").childElementCount > 0;
  $("right").hidden = !open;
  const board = state.mode === "board"; // there the right panel floats above the cards
  const l = wide.matches ? Math.round($("left").getBoundingClientRect().right) : 0, r = wide.matches && open && !board ? $("right").offsetWidth : 0;
  if (!board && (office.inset.l !== l || office.inset.r !== r)) office.setInset({ l, r });
  document.body.style.setProperty("--l", l + "px"); $("stage").style.setProperty("--r", r + "px");
}

wide.addEventListener("change", layoutPanels);

export function goFloor(name) {
  if (name === state.project) return;
  state.project = name;
  state.selected = null; state.replay = null; state.detail = null; state.history = []; state.budgetFor = state.limitsFor = state.team = null; state.brakes = 200; state.allDone = false;
  office.setSelected(null);
  window.history.replaceState(null, "", location.search + "#" + encodeURIComponent(name));
  loadAll().catch(fail);
}

let closing = null;

/** Switch between the office and the board. Everyone keeps doing what they're doing; only the view changes. */
export function setMode(mode, { still = false } = {}) {
  if (mode === state.mode && !still) return;
  const spots = still || mode !== "board" ? null : office.spots(); // before anything moves
  state.mode = mode;
  save("mode", mode);
  clearTimeout(closing);
  const board = $("board");
  board.classList.remove("leaving");
  board.style.cssText = "";
  if (mode === "board") {
    board.hidden = false;
    document.body.classList.add("boarding");
    office.pause(true);
    showPanels();
    if (still) return;
    renderAsks(); layoutPanels(); // the columns have their real width before a card flies to one
    renderAll({ from: spots });
  } else {
    const r = board.getBoundingClientRect(), land = still ? null : leaveBoard();
    document.body.classList.remove("boarding");
    showPanels();
    if (still) return;
    board.style.cssText = `position:fixed;inset:auto;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px`; // it fades where it was
    office.atOnce(() => { // the cards set off first; the office is drawn while they're on their way
      renderAsks(); layoutPanels();
      office.pause(false);
      renderAll({ teleport: true });
      land(office.spots());
    });
    board.classList.add("leaving");
    closing = setTimeout(() => { board.hidden = true; board.classList.remove("leaving"); board.style.cssText = ""; }, 700);
  }
}

function showPanels() {
  document.body.classList.toggle("with-teams", state.mode === "board" && state.teamsPanel);
  const folded = Boolean(state.folded[state.mode]);
  $("dock").classList.toggle("folded", folded);
  $("foldBtn").setAttribute("aria-expanded", String(!folded));
  $("foldBtn").setAttribute("aria-label", folded ? "Show the timeline" : "Hide the timeline");
}

export function fold(on) { state.folded[state.mode] = on; save("folded", state.folded); showPanels(); renderTimeline(); }

export function toggleTeamsPanel() { if (state.teamsPanel) seeOff($("left")); state.teamsPanel = !state.teamsPanel; showPanels(); renderTeams(); layoutPanels(); renderBoard(); }

/** On the board a panel leaves as a picture of itself, so what's in it can go right away. */
function seeOff(panel) {
  const r = panel.getBoundingClientRect();
  if (state.mode !== "board" || !r.width || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  const ghost = panel.cloneNode(true), scrolled = (el) => [el, ...el.querySelectorAll(".scroll")], at = scrolled(panel).map((el) => el.scrollTop);
  copyPictures(panel, ghost);
  for (const el of [ghost, ...ghost.querySelectorAll("[id]")]) el.removeAttribute("id");
  ghost.inert = true;
  ghost.style.cssText = `display:flex;position:fixed;inset:auto;margin:0;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;animation:none;pointer-events:none`;
  document.body.append(ghost);
  scrolled(ghost).forEach((el, i) => { el.scrollTop = at[i]; });
  const away = !wide.matches ? "translateY(100%)" : `translateX(${r.left < innerWidth / 2 ? -40 : 40}px) scale(.97)`;
  ghost.animate([{ transform: "none", opacity: 1 }, { transform: away, opacity: wide.matches ? 0 : 1 }], { duration: wide.matches ? 200 : 280, easing: "cubic-bezier(.4, 0, .9, .6)" }).onfinish = () => ghost.remove();
}

export function select(key, toggle = true) {
  if (state.selected && (key === null || (toggle && state.selected === key))) seeOff($("right"));
  state.selected = toggle && state.selected === key ? null : key;
  // on the board the details float, on the side away from the card
  const col = document.querySelector(`#columns .card[data-key="${CSS.escape(state.selected ?? "")}"]`)?.closest(".col").dataset.col;
  $("right").classList.toggle("on-left", col === "needs" || col === "done");
  layoutPanels();
  office.setSelected(state.selected);
  renderTeams(); renderBoard(); renderCard(); renderTimeline(); layoutPanels();
  if (state.selected && !wide.matches && toggle) $("card").scrollIntoView({ block: "nearest", behavior: "smooth" });
}

export function markHover(key) {
  for (const el of document.querySelectorAll(".who.hover")) el.classList.remove("hover");
  if (key) document.querySelector(`.who[data-agent="${CSS.escape(key)}"]`)?.classList.add("hover");
}

export function seek(ts) {
  if (!state.history.length) return;
  const frame = state.replay ?? { ...windowNow(), playing: false };
  state.replay = { ...frame, at: Math.max(frame.t0, Math.min(frame.t1, ts)) };
  renderAll({ teleport: true });
}

export function goLive() {
  if (!state.replay) return;
  state.replay = null;
  renderAll({ teleport: true });
}

let toastTimer = null;

export function toast(text) {
  $("toast").textContent = text; $("toast").hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => { $("toast").hidden = true; }, 6000);
}

export const fail = (err) => { if (err.locked) return renderLock(err.stranger); console.error(err); toast(err.message); };

export async function act(el, path, body) {
  el.disabled = true;
  try { await api(path, body); } catch (err) { fail(err); el.disabled = false; }
  loadAll().catch(fail);
}
