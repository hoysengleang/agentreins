// Start here: opens the live connection, sets the timers and draws the page for the first time.
import { h, icon, render, $ } from "./lib/dom.js";
import { state } from "./state.js";
import { demo } from "./api.js";
import { key } from "./key.js";
import { office } from "./stage.js";
import { renderWelcome } from "./panels/welcome.js";
import { renderTeams } from "./panels/teams.js";
import { tick } from "./panels/requests.js";
import { renderTimeline } from "./panels/dock.js";
import { loadAll, loadTools, showsTools, refreshSoon, renderAll, layoutPanels, goFloor, goLive, setMode, fail } from "./page.js";
import { renderBoard } from "./board/board.js";
import { setTheme } from "./actions.js";

function connect() {
  const conn = $("conn"), set = (text, on) => { conn.textContent = text; conn.classList.toggle("on", on); };
  if (demo) { set("Demo", true); return; }
  const es = new EventSource("/stream?key=" + key); // it can't send the key any other way
  es.onopen = () => { set("Live", true); state.history = []; refreshSoon(); }; // the office may have been restarted: start over
  es.onerror = () => set(document.body.classList.contains("locked") ? "Locked" : "Reconnecting", false);
  es.onmessage = (m) => {
    try { if (JSON.parse(m.data).kind === "agents") state.staffFor = undefined; } catch { /* ignore */ }
    refreshSoon();
  };
}

window.addEventListener("hashchange", () => { if (location.hash.startsWith("#key=")) return location.reload(); const name = decodeURIComponent(location.hash.slice(1)); if (name) goFloor(name); });

let lastStep = 0;
setInterval(() => {
  const now = performance.now(), dt = Math.min(0.5, (now - lastStep) / 1000);
  lastStep = now;
  if (!state.replay?.playing) return;
  state.replay.at += dt * state.speed;
  const next = state.history.find((e) => e.ts > state.replay.at);
  if (next && next.ts - state.replay.at > 12) state.replay.at = next.ts - 1; // nothing happened for a while: skip ahead
  if (!next || state.replay.at >= state.replay.t1) { goLive(); return; }
  renderAll();
}, 120);

setInterval(() => { tick(); if (!state.replay && !document.hidden && state.detail && state.view === "timeline") renderTimeline(); }, 1000);

// people go home, and go quiet, on a timer: nothing new has to happen. Offline, the top bar already says so.
setInterval(() => { if (state.detail && !state.replay) loadAll().catch(() => { office.relayout(); renderTeams(); renderBoard(); renderWelcome(); }); }, 15000);

// someone may run `init` in a terminal while the list of agents is on the screen
setInterval(() => { if (!document.hidden && !demo && showsTools()) loadTools().catch(() => {}); }, 3000);

render($("foldBtn"), icon("down"));
render($("connectBtn"), icon("plus"), h("span", {}, "Connect an agent"));
render($("hideTeams"), icon("close"));
setTheme(document.documentElement.dataset.theme);
setMode(state.mode === "board" ? "board" : "office", { still: true });
layoutPanels();
loadAll().catch(fail);
connect();
