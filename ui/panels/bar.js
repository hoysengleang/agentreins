// The top bar: projects, totals, day or night, alerts. And the strip that says "Replay" or "Demo".
import { h, icon, render, $ } from "../lib/dom.js";
import { clock, spent } from "../lib/labels.js";
import { state } from "../state.js";
import { demo } from "../api.js";

export function renderBar() {
  render($("floors"), state.projects.length ? state.projects.map((p) => h("button", { class: "floor", "data-key": p.project, "data-act": "floor", "data-floor": p.project, "aria-current": String(p.project === state.project) },
    p.project,
    p.waiting_agents ? h("span", { class: "n warn" }, p.waiting_agents === 1 ? "1 needs you" : `${p.waiting_agents} need you`)
      : p.running_agents ? h("span", { class: "n", title: "Agents working" }, p.running_agents) : null)) : null);
  render($("modes"), [["office", "Office"], ["board", "Board"]].map(([mode, text]) => h("button", { type: "button", "data-act": "mode", "data-mode": mode, "aria-pressed": String(state.mode === mode), title: `${text} (press B to switch)` }, icon(mode), h("span", {}, text))));
  $("modes").dataset.on = state.mode;
  const live = (state.detail?.sessions ?? []).filter((s) => !s.ended), agents = live.flatMap((s) => s.agents);
  const working = agents.filter((a) => a.status === "running").length, teams = state.detail?.sessions ?? [];
  const spend = teams.reduce((n, s) => n + (s.cost_usd || 0), 0), estimated = teams.some((s) => s.estimated && s.cost_usd);
  render($("sum"), state.detail ? [h("span", {}, h("b", {}, working), " working"), spend > 0 ? h("span", { title: "Spent by the teams listed here" + (estimated ? ". Codex's part is an estimate." : "") }, h("b", {}, spent(spend, estimated)), " spent") : null] : null);
  const night = document.documentElement.dataset.theme === "night";
  render($("themeBtn"), icon(night ? "sun" : "moon"));
  $("themeBtn").setAttribute("aria-label", night ? "Switch to day" : "Switch to night");
  render($("notifyBtn"), icon(state.notify ? "bell" : "bellOff"));
  $("notifyBtn").setAttribute("aria-label", state.notify ? "Turn off desktop alerts" : "Alert me on the desktop when an agent needs me");
  $("notifyBtn").title = state.notify ? "Desktop alerts are on" : "Desktop alerts are off";
  $("notifyBtn").setAttribute("aria-pressed", String(state.notify));
  const waiting = state.projects.reduce((n, p) => n + (p.waiting_agents || 0), 0);
  document.title = (waiting ? `(${waiting}) ` : "") + "agentreins" + (state.project ? " · " + state.project : "");
  const mark = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32' fill='none' stroke-linecap='round'><rect width='32' height='32' rx='7' fill='#143a2b'/><circle cx='13' cy='17' r='6.5' stroke='#f0bf62' stroke-width='3.4'/><path d='M20 9v10.5c0 3 1.6 4.4 4.5 3.8' stroke='#dfe9dd' stroke-width='3.4'/>${waiting ? "<circle cx='25' cy='7' r='6.5' fill='#ffb52e' stroke='#143a2b' stroke-width='2'/>" : ""}</svg>`;
  const href = "data:image/svg+xml," + encodeURIComponent(mark);
  if ($("favicon").getAttribute("href") !== href) $("favicon").setAttribute("href", href);
}

export function renderBanner() {
  const b = $("banner");
  b.hidden = !demo && !state.replay;
  b.classList.toggle("replay", !!state.replay);
  if (state.replay) render(b, h("span", {}, "Replay of ", h("b", {}, clock(state.replay.at))), h("button", { type: "button", "data-act": "live" }, "Back to live"));
  else if (demo) render(b, h("span", {}, "Demo office with made-up agents"), h("a", { href: "/" }, "Leave the demo"));
}
