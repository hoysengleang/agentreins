// Right side, below the requests: the selected agent, and its wardrobe.
import { h, icon, render, $ } from "../lib/dom.js";
import { STATUS, ago, clock, doing, lasted, roleName, spent, teamTitle, tokens, whatOf, toneOf } from "../lib/labels.js";
import { needsCostOn, toolName } from "../lib/tools.js";
import { baseLook, SKINS, HAIRS, SHIRTS, STYLES } from "../office/people.js";
import { state, find, keyOf, nameOf } from "../state.js";
import { face, person } from "./parts.js";
import { agentLimits } from "./limits.js";

export function renderCard() {
  const found = find(state.shown, state.selected);
  if (!found) { render($("card")); return; }
  const { s, a, key } = found, quiet = a.status === "quiet", active = !state.replay && !s.ended && (quiet || a.status === "running" || a.status === "waiting"), stopping = a.stop_requested || s.stop_requested;
  const fact = (k, v) => h("div", {}, h("dt", {}, k), h("dd", {}, v));
  const steps = state.shown.events.filter((e) => e.session_id === s.session_id && e.agent_id === a.agent_id && e.type !== "tool_result").slice(0, 12);
  const full = [a.last_tool, a.last_summary].filter(Boolean).join("  ");
  render($("card"), h("article", { class: "agent", "data-key": key },
    h("header", {}, h("span", { class: "portrait" }, state.mode === "board" ? person(s, a, key, state.habits.get(key)?.habit ?? "done", { size: 176, tie: state.habits.get(key)?.tie }) : face(s, a, "body")),
      h("div", {}, h("h2", {}, [nameOf(s, a), roleName(a)].filter(Boolean).join(", ")), h("p", { class: "status " + a.status }, STATUS[a.status] ?? a.status), h("p", {}, a.agent_id === "main" ? teamTitle(s) : a.task ?? `Sub-agent ${a.agent_id.slice(0, 8)}`)),
      h("button", { type: "button", class: "tool", "data-act": "closeCard", "aria-label": "Close" }, icon("close"))),
    quiet || a.status === "running" || a.status === "waiting" ? h("p", { class: "now" }, h("b", {}, quiet ? "Last step" : a.status !== "waiting" ? "Now" : a.last_type === "loop" ? "Going in circles" : "Waiting for you"), h("code", {}, full || doing(a, state.shown.now))) : null,
    h("dl", {}, fact("Runs in", toolName(s.source)), fact("Tool calls", a.tool_calls), state.replay ? null : [fact("Spent", a.cost_usd ? spent(a.cost_usd, a.estimated) : a.output_tokens ? "No price known" : needsCostOn(s.source) ? "Not tracked" : "It doesn't say"), a.output_tokens ? [fact("Tokens in", tokens(a.input_tokens)), fact("Tokens out", tokens(a.output_tokens)), fact("From cache", tokens(a.cache_read_tokens))] : null, a.model ? fact("Model", a.model) : null],
      quiet ? fact("Last news", ago(state.shown.now - a.last_seen)) : fact(active ? "Here for" : "Was here", lasted((active ? state.shown.now : a.last_seen) - a.started))),
    !state.replay && a.estimated && a.cost_usd ? h("p", { class: "hint" }, "An estimate: its tokens at OpenAI's API prices. A ChatGPT plan isn't billed this way.") : null,
    state.replay ? null : agentLimits(s, a, key, active),
    // below the limits: coming and going above them would rebuild the form while someone types in it
    quiet ? h("p", { class: "hint" }, "It may be busy with a long command, or its finish never reached the office. Its clock stands still until it's heard from.") : null,
    active ? h("div", { class: "row" }, stopping
      ? [h("span", { class: "pending" }, "Stopping at the next step"), h("button", { type: "button", class: "btn", "data-act": "unstop", "data-session": s.session_id, "data-id": s.stop_requested ? null : a.agent_id }, "Cancel")]
      : h("button", { type: "button", class: "btn danger", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id }, icon("stop"), a.agent_id === "main" ? "Stop the lead" : "Stop this agent")) : null,
    state.replay ? h("p", { class: "hint" }, "This is how things were. Go back to live to stop anyone.") : null,
    steps.length ? [h("h3", {}, "Recent steps"), h("ol", { class: "steps" }, steps.map((e) => h("li", { class: toneOf(e), "data-key": "e" + e.id },
      h("button", { type: "button", "data-act": "replayFrom", "data-ts": e.ts, title: "Replay from here" }, clock(e.ts)), h("span", {}, e.type === "tool_call" && !e.decision ? e.tool : whatOf(e)), h("code", { title: e.summary }, (e.type !== "approval" && e.reason) || e.summary || ""))))] : null,
    h("details", { class: "looks" }, h("summary", {}, `Change how ${roleName(a) === "Lead" ? "leads look" : `${roleName(a)} agents look`}`), wardrobeEditor(s, a))));
}

function wardrobeEditor(s, a) {
  const role = roleName(a), isLead = a.agent_id === "main", cur = { ...baseLook(isLead ? s.session_id : a.agent_id, isLead), ...(state.wardrobe[role] ?? {}) };
  const set = (part, i) => ({ type: "button", "data-act": "look", "data-part": part, "data-i": i, "data-role": role, "data-agent": keyOf(s, a) });
  const swatches = (part, colors, extra = []) => h("div", { class: "swatches" }, [...extra, ...colors.map((c, i) => [i, c])].map(([i, c]) =>
    h("button", { ...set(part, i), class: "swatch", style: `background:${c}`, "aria-label": `${part} ${i + 1}`, "aria-pressed": String(cur[part] === i) })));
  return h("div", { class: "wardrobe" },
    h("span", {}, "Hair"), swatches("hair", HAIRS),
    h("span", {}, "Style"), h("div", { class: "seg" }, STYLES.map((st, i) => h("button", { ...set("style", i), "aria-pressed": String(cur.style % STYLES.length === i) }, st[0].toUpperCase() + st.slice(1)))),
    h("span", {}, "Skin"), swatches("skin", SKINS),
    h("span", {}, "Outfit"), swatches("shirt", SHIRTS, isLead ? [[-1, "#2e3a33"]] : []),
    h("p", { class: "hint" }, "Saved in this browser. ", state.wardrobe[role] ? h("button", { type: "button", class: "btn link sm", "data-act": "lookReset", "data-role": role }, "Reset") : null));
}
