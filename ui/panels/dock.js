// Below the office: the timeline with its replay buttons, and the searchable log.
import { h, icon, render, $ } from "../lib/dom.js";
import { lanesOf } from "../timeline/replay.js";
import { clock, roleName, teamTitle, toneOf, whatOf } from "../lib/labels.js";
import { state, serverNow } from "../state.js";
import { timeline } from "../stage.js";

const RANGES = [[300, "5 min"], [900, "15 min"], [3600, "1 hour"], [0, "All"]];

export function windowNow() {
  const now = serverNow(), first = state.history[0]?.ts ?? now - 60, span = Math.max(60, now - first + 5);
  return { t0: now - (state.range ? Math.min(state.range, span) : span), t1: now };
}

export function renderTimeline() {
  const { t0, t1 } = state.replay ?? windowNow();
  timeline.set({ lanes: lanesOf(state.history, serverNow(), state.detail?.quiet_after), t0, t1, at: state.replay?.at ?? null, selected: state.selected, names: state.names, titles: new Map((state.detail?.sessions ?? []).map((s) => [s.session_id, teamTitle(s)])) });
  render($("range"), RANGES.map(([sec, text]) => h("button", { type: "button", "data-act": "range", "data-sec": sec, "aria-pressed": String(state.range === sec) }, text)));
  render($("transport"),
    h("button", { type: "button", class: "btn sm play", "data-act": "play", disabled: !state.history.length }, icon(state.replay?.playing ? "pause" : "play"), state.replay?.playing ? "Pause" : state.replay ? "Play" : "Replay"),
    state.replay ? [h("button", { type: "button", class: "btn sm", "data-act": "speed", "aria-label": `Speed ${state.speed} times. Change speed` }, state.speed + "×"), h("output", {}, clock(state.replay.at)), h("button", { type: "button", class: "btn sm primary", "data-act": "live" }, "Back to live")] : null);
}

export function renderLog() {
  const q = $("logFind").value.trim().toLowerCase();
  const rows = (state.shown?.events ?? []).map((ev) => ({ ev, who: ev.agent_id === "main" ? "Lead" : `${roleName(ev)} ${state.names.get(ev.session_id + ":" + ev.agent_id) ?? ""}`, what: whatOf(ev), text: [ev.tool, ev.summary, ev.reason].filter(Boolean).join("  ") }))
    .filter((r) => !q || `${r.who} ${r.what} ${r.text}`.toLowerCase().includes(q)).slice(0, 300);
  render($("logRows"), rows.length ? rows.map(({ ev, who, what, text }) => h("tr", { "data-key": "l" + ev.id },
    h("td", {}, h("button", { type: "button", "data-act": "replayFrom", "data-ts": ev.ts, title: "Replay from here" }, clock(ev.ts))), h("td", {}, who), h("td", { class: toneOf(ev) }, what), h("td", {}, text)))
    : h("tr", {}, h("td", { colspan: "4", class: "quiet" }, q ? "Nothing matches that filter." : "No activity yet.")));
}
