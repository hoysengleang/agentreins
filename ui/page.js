// Loads the data and draws every panel. Also: which floor, which agent, and which moment you're looking at.
import { appendEvents, officeAt } from "./timeline/replay.js";
import { floorNames } from "./office/office.js";
import { $ } from "./lib/dom.js";
import { state } from "./state.js";
import { api, demo } from "./api.js";
import { office, timeline } from "./stage.js";
import { renderBar, renderBanner } from "./panels/bar.js";
import { renderWelcome } from "./panels/welcome.js";
import { renderTeams } from "./panels/teams.js";
import { setApprovals, renderAsks } from "./panels/requests.js";
import { renderCard } from "./panels/agent.js";
import { loadStaff } from "./panels/staff.js";
import { windowNow, renderTimeline, renderLog, renderBrakes } from "./panels/dock.js";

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
  setApprovals(asks, goFloor);
  if (state.history.length > 4000) state.history.splice(0, state.history.length - 4000);
  if (d) d.events = state.history.slice(-300).reverse(); // newest first
  state.detail = d;
  state.names = floorNames(d?.sessions ?? []);
  office.setNames(state.names);
  if (state.staffFor !== state.project) loadStaff().catch(fail);
  renderAll();
}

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
    for (const s of state.shown.sessions) s.task = state.detail?.sessions.find((x) => x.session_id === s.session_id)?.task ?? s.task;
  } else state.shown = state.detail;
  office.rate = state.replay?.playing ? Math.min(state.speed, 8) : 1;
  office.setData(state.shown, state.project, { teleport });
}

export function renderAll({ teleport } = {}) {
  document.body.classList.toggle("bare", !state.project); // nothing connected yet: just the office and how to start
  present({ teleport });
  renderBar();
  renderBanner();
  renderWelcome();
  renderTeams();
  renderAsks();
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
  const l = wide.matches ? $("left").offsetWidth : 0, r = wide.matches && open ? $("right").offsetWidth : 0;
  if (office.inset.l !== l || office.inset.r !== r) office.setInset({ l, r });
  $("stage").style.setProperty("--l", l + "px"); $("stage").style.setProperty("--r", r + "px");
}

wide.addEventListener("change", layoutPanels);

export function goFloor(name) {
  if (name === state.project) return;
  state.project = name;
  state.selected = null; state.replay = null; state.detail = null; state.history = []; state.budgetFor = state.limitsFor = null; state.brakes = 200;
  office.setSelected(null);
  window.history.replaceState(null, "", location.search + "#" + encodeURIComponent(name));
  loadAll().catch(fail);
}

export function select(key, toggle = true) {
  state.selected = toggle && state.selected === key ? null : key;
  layoutPanels();
  office.setSelected(state.selected);
  renderTeams(); renderCard(); renderTimeline(); layoutPanels();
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

export const fail = (err) => { console.error(err); toast(err.message); };

export async function act(el, path, body) {
  el.disabled = true;
  try { await api(path, body); } catch (err) { fail(err); el.disabled = false; }
  loadAll().catch(fail);
}
