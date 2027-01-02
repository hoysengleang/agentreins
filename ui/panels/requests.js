// Right side, first: agents waiting for an answer.
import { h, icon, render, $ } from "../lib/dom.js";
import { cautions } from "../lib/cautions.js";
import { ago, roleName, teamTitle } from "../lib/labels.js";
import { visible } from "../lib/visible.js";
import { state, serverNow, keyOf, nameOf } from "../state.js";
import { face } from "./parts.js";

export const settling = new Map(); // request id -> when its buttons start working
const SETTLE_MS = 500;
const reading = new Map(); // request id -> what its card says. Worked out once: cards are drawn again with every event, and a long command takes a moment

/** Buttons on a card that just appeared or moved wait half a second, so a click meant for one request can't approve another. */
export function setApprovals(next, openFloor, redraw = renderAsks) {
  const had = new Set(state.approvals.map((p) => p.id)), have = new Set(next.map((p) => p.id)), at = Date.now() + SETTLE_MS;
  const removed = state.approvals.some((p) => !have.has(p.id));
  for (const known of [settling, reading]) for (const id of [...known.keys()]) if (!have.has(id)) known.delete(id);
  for (const p of next) if (removed || !had.has(p.id)) settling.set(p.id, at);
  if (removed || next.some((p) => !had.has(p.id))) setTimeout(redraw, SETTLE_MS + 20);
  if (state.notify && document.hidden) for (const p of next) if (!had.has(p.id)) alertFor(p, openFloor);
  state.approvals = next;
}

function alertFor(p, openFloor) {
  const left = Math.round(p.expires - Date.now() / 1000 - state.liveOffset);
  const [title, body] = p.kind === "loop" ? [`${roleName(p)} is going in circles`, `The same ${p.tool} call ${p.times} times in ${p.project}. Answer within ${left}s.`]
    : [`${roleName(p)} needs your OK`, `${p.tool ?? "A tool"} in ${p.project}. It asks in the terminal in ${left}s.`];
  const n = new Notification(title, { body, tag: p.id });
  n.onclick = () => { window.focus(); openFloor(p.project); n.close(); };
}

/** In the office they line up on the right. On the board each one is on its agent's card, see board/board.js. */
export function renderAsks() {
  if (state.mode === "board") { render($("asks")); tick(); return; }
  // agents waiting on a question that went to the terminal (office closed, the wait ran out, or it can only be answered there)
  const held = new Set(state.approvals.map((p) => p.session_id + ":" + p.agent_id));
  const inTerminal = (state.detail?.sessions ?? []).filter((s) => !s.ended).flatMap((s) => s.agents.filter((a) => a.status === "waiting" && !held.has(keyOf(s, a))).map((a) => ({ s, a })));
  render($("asks"), state.approvals.map((p) => askCard(p)), inTerminal.map(({ s, a }) => terminalCard(s, a)));
  tick();
}

/** All there is to read about a request, and what's worth a second look. */
function readingOf({ id, tool, detail, more, preview, hidden }) {
  const known = reading.get(id);
  if (known) return known;
  const risks = [...(hidden ? [`${hidden.toLocaleString("en-US")} more characters that don't fit here`] : []), ...cautions(tool, detail, more)];
  const made = { text: visible([detail, more, preview].filter(Boolean).join("\n\n")), risks };
  reading.set(id, made);
  return made;
}

export function askCard(p) {
  const s = state.detail?.sessions.find((x) => x.session_id === p.session_id), a = s?.agents.find((x) => x.agent_id === p.agent_id) ?? p;
  const loop = p.kind === "loop", { text, risks } = readingOf(p), wait = (settling.get(p.id) ?? 0) > Date.now();
  const btn = (choice, cls, text, title) => h("button", { type: "button", class: "btn " + cls, "data-act": "decide", "data-id": p.id, "data-choice": choice, "aria-disabled": wait ? "true" : null, title }, text);
  return h("article", { class: "ask", "data-key": p.id, tabindex: "-1", "aria-label": loop ? `${roleName(a)} is going in circles` : `${roleName(a)} asks to use ${p.tool ?? "a tool"}` },
    h("header", {}, s ? h("span", { class: "face" }, face(s, a)) : null,
      h("div", {}, h("h2", {}, h("span", { class: "ask-who" }, `${roleName(a)} ${s ? nameOf(s, a) ?? "" : ""}`.trim() + (loop ? " is " : " ")), loop ? "going in circles" : "needs your OK"),
        h("p", {}, p.project !== state.project ? h("button", { type: "button", class: "btn link", "data-act": "floor", "data-floor": p.project }, `In ${p.project}`) : s ? teamTitle(s) : p.project))),
    h("p", { class: "ask-tool" }, loop ? [h("b", {}, `The same ${p.tool} call, ${p.times} times`), ", without a new edit in between:"] : ["Use ", h("b", {}, p.tool ?? "a tool"), " to run or open:"]),
    h("pre", { tabindex: "0" }, text || "(no details)"),
    h("p", { class: "hint more", hidden: true }, "There's more. Scroll to read all of it."), // tick() shows it if that's so
    risks.length ? h("ul", { class: "risks", "aria-label": "Worth checking" }, risks.map((r) => h("li", {}, icon("warn"), r))) : null,
    loop ? h("div", { class: "row" }, btn("deny", "primary", "Try something else"), btn("allow", "", "Carry on"), h("button", { type: "button", class: "btn danger slim", "data-act": "stop", "data-session": p.session_id, "data-id": p.agent_id }, "Stop"))
      : h("div", { class: "row" }, btn("allow", "primary", "Approve"), btn("deny", "danger", "Deny"), btn("terminal", "link", "Answer in terminal")),
    h("input", { type: "text", class: "reason", "data-reason": p.id, placeholder: loop ? "What should it try? (optional)" : "If you deny, say why (optional)", "aria-label": loop ? "What it should try instead" : "Reason, if you deny", maxlength: "500" }),
    p.always ? h("p", { class: "always" }, btn("always", "sm", "Always allow"), h("code", {}, visible(p.always.label))) : null,
    h("div", { class: "fuse", "data-expires": p.expires, "data-created": p.created, "data-then": loop ? "then it's told to try something else" : "then it asks in your terminal" }, h("i", {}), h("span", {})));
}

export function terminalCard(s, a) {
  const age = state.detail.now - a.last_seen, stale = age > 600;
  return h("article", { class: "ask quiet-ask", "data-key": "t:" + keyOf(s, a), tabindex: "-1" },
    h("header", {}, h("span", { class: "face" }, face(s, a)),
      h("div", {}, h("h2", {}, stale ? "Probably answered already" : "Answer this one in your terminal"), h("p", {}, `${roleName(a)} ${nameOf(s, a) ?? ""} asked ${ago(age)}`))),
    a.last_summary ? h("pre", { tabindex: "0" }, [a.last_tool, a.last_summary].filter(Boolean).join(" ")) : null,
    h("p", { class: "hint" }, stale ? "If it's been dealt with, dismiss it." : "It's waiting in the terminal, or wherever this agent runs."),
    h("div", { class: "row" }, h("button", { type: "button", class: "btn", "data-act": "dismiss", "data-session": s.session_id, "data-id": a.agent_id }, "Dismiss"),
      h("button", { type: "button", class: "btn danger", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id }, "Stop agent")));
}

/** Once a second, and after every drawing: countdowns, and whether a request is longer than its box. */
export function tick() {
  for (const more of document.querySelectorAll(".ask .more")) more.hidden = more.previousElementSibling.scrollHeight - more.previousElementSibling.clientHeight < 4;
  const now = serverNow();
  for (const el of document.querySelectorAll("[data-expires]")) {
    const end = Number(el.dataset.expires), left = Math.max(0, Math.round(end - now));
    el.style.setProperty("--left", String(Math.max(0, Math.min(1, (end - now) / (end - Number(el.dataset.created)))).toFixed(4)));
    el.lastElementChild.textContent = left ? `${left}s left, ${el.dataset.then}` : "Time's up";
  }
}
