// Below the office: the timeline with its replay buttons, the searchable log, and the brakes to judge.
import { h, icon, render, $ } from "../lib/dom.js";
import { lanesOf } from "../timeline/replay.js";
import { brakeText, clock, roleName, teamTitle, toneOf, whatOf } from "../lib/labels.js";
import { state, serverNow } from "../state.js";
import { timeline } from "../stage.js";

const who = (x) => (x.agent_id === "main" ? "Lead" : `${roleName(x)} ${state.names.get(x.session_id + ":" + x.agent_id) ?? ""}`);
const RANGES = [[300, "5 min"], [900, "15 min"], [3600, "1 hour"], [0, "All"]];

export function windowNow() {
  const now = serverNow(), first = state.history[0]?.ts ?? now - 60, span = Math.max(60, now - first + 5);
  return { t0: now - (state.range ? Math.min(state.range, span) : span), t1: now };
}

export function renderTimeline() {
  const { t0, t1 } = state.replay ?? windowNow();
  if (!state.folded[state.mode]) timeline.set({ lanes: lanesOf(state.history, serverNow(), state.detail?.quiet_after), t0, t1, at: state.replay?.at ?? null, selected: state.selected, names: state.names, titles: new Map((state.detail?.sessions ?? []).map((s) => [s.session_id, teamTitle(s)])) });
  render($("range"), RANGES.map(([sec, text]) => h("button", { type: "button", "data-act": "range", "data-sec": sec, "aria-pressed": String(state.range === sec) }, text)));
  render($("transport"),
    h("button", { type: "button", class: "btn sm play", "data-act": "play", disabled: !state.history.length }, icon(state.replay?.playing ? "pause" : "play"), state.replay?.playing ? "Pause" : state.replay ? "Play" : "Replay"),
    state.replay ? [h("button", { type: "button", class: "btn sm", "data-act": "speed", "aria-label": `Speed ${state.speed} times. Change speed` }, state.speed + "×"), h("output", {}, clock(state.replay.at)), h("button", { type: "button", class: "btn sm primary", "data-act": "live" }, "Back to live")] : null);
}

export function renderLog() {
  const q = $("logFind").value.trim().toLowerCase();
  const rows = (state.shown?.events ?? []).map((ev) => ({ ev, who: who(ev), what: whatOf(ev), text: [ev.tool, ev.summary, ev.reason].filter(Boolean).join("  ") }))
    .filter((r) => !q || `${r.who} ${r.what} ${r.text}`.toLowerCase().includes(q)).slice(0, 300);
  render($("logRows"), rows.length ? rows.map(({ ev, who, what, text }) => h("tr", { "data-key": "l" + ev.id },
    h("td", {}, h("button", { type: "button", "data-act": "replayFrom", "data-ts": ev.ts, title: "Replay from here" }, clock(ev.ts))), h("td", {}, who), h("td", { class: toneOf(ev) }, what), h("td", {}, text)))
    : h("tr", {}, h("td", { colspan: "4", class: "quiet" }, q ? "Nothing matches that filter." : "No activity yet.")));
}

const day = (ts) => new Date(ts * 1000).toLocaleDateString([], { day: "numeric", month: "short" });
/** Today's brakes show the time, older ones the day too. */
const when = (ts) => (day(ts) === day(serverNow()) ? "" : day(ts) + " ") + clock(ts);
const MARKS = [["right", "Right", "It needed that"], ["wrong", "Wrong", "It was doing fine"]];

/** One row per brake, however many steps it took. The tab counts the ones you haven't judged yet. */
export function renderBrakes() {
  const brakes = state.detail?.brakes ?? [], open = state.detail?.brakes_unmarked ?? 0, older = (state.detail?.brakes_total ?? 0) - brakes.length;
  render($("tabBrakes"), "Brakes", open ? h("span", { class: "count", title: `${open} not marked right or wrong yet` }, open) : null);
  if (state.view !== "brakes") return;
  render($("brakeRows"), brakes.length ? [brakes.map((b) => {
    const { what, why } = brakeText(b), name = who(b);
    return h("tr", { "data-key": "b" + b.id },
      h("td", {}, state.history[0]?.ts <= b.ts ? h("button", { type: "button", "data-act": "replayFrom", "data-ts": b.ts, title: "Replay from here" }, when(b.ts)) : when(b.ts)), h("td", {}, name), h("td", { class: b.step === "deny" || b.step === "stop" ? "bad" : "wait" }, what),
      h("td", {}, h("div", { class: "seg", role: "group", "aria-label": `Was it right? ${name}, ${what}` }, MARKS.map(([mark, text, title]) => h("button", { type: "button", "data-act": "mark", "data-id": b.id, "data-mark": mark, "aria-pressed": String(b.mark === mark), title }, text)))),
      h("td", {}, why));
  }), older > 0 ? h("tr", { "data-key": "older" }, h("td", { colspan: "5", class: "quiet" }, h("button", { type: "button", "data-act": "olderBrakes" }, `Show older (${older} more)`))) : null] : h("tr", {}, h("td", { colspan: "5", class: "quiet" }, "No brake has stepped in yet.")));
}
