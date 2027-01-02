// Left side: each team, its people and its budget.
import { h, icon, render, $ } from "../lib/dom.js";
import { ago, allTokens, clock, doingNow, limitShare, limitTone, money, roleName, spent, teamTitle, tokens } from "../lib/labels.js";
import { costIsOff, needsCostOn, toolName } from "../lib/tools.js";
import { state, keyOf, nameOf } from "../state.js";
import { demo } from "../api.js";
import { PORT, command, face, person as portrait } from "./parts.js";
import { projectLimits } from "./limits.js";

export function renderTeams() {
  if (state.mode === "board" && !state.teamsPanel) return; // nobody sees it
  const sessions = state.shown?.sessions ?? [];
  if (!sessions.length) { render($("teams"), h("p", { class: "quiet" }, "No teams yet.")); return; }
  const now = state.shown.now;
  // newest team first, and nothing moves while you reach for a button
  const open = sessions.filter((s) => !s.ended).slice(0, 8).sort((a, b) => b.started - a.started), closed = sessions.filter((s) => s.ended);
  render($("teams"), state.replay ? null : projectLimits(), open.map((s) => teamBlock(s, now)),
    closed.length ? h("details", { class: "closed", "data-key": "closed" }, h("summary", {}, `${closed.length} closed ${closed.length === 1 ? "team" : "teams"}`), closed.slice(0, 8).map((s) => teamBlock(s, now))) : null,
    !state.replay && !demo && costIsOff(sessions) ? h("div", { class: "note", "data-key": "cost" }, h("p", {}, "To see Claude Code's tokens, cost and budgets here, run this and restart it:"), command("npx agentreins-office cost on" + PORT)) : null);
}

function teamBlock(s, now) {
  const busy = s.agents.filter((a) => a.status === "running" || a.status === "waiting").length;
  const agents = [...s.agents].sort((a, b) => Number(b.agent_id === "main") - Number(a.agent_id === "main") || a.started - b.started);
  const on = agents.filter((a) => a.agent_id === "main" || a.status !== "done"), done = agents.filter((a) => !on.includes(a));
  return h("section", { class: "team" + (s.ended ? " ended" : ""), "data-key": s.session_id },
    h("h2", { title: `Team ${s.session_id.slice(0, 8)}` }, teamTitle(s)),
    h("p", { class: "team-sub" }, h("b", {}, toolName(s.source)), " · ", s.ended ? `Closed ${ago(now - s.ended)}` : busy ? `${busy} working, started ${ago(now - s.started)}` : `On a break since ${clock(s.last_seen)}`),
    state.replay ? null : moneyRow(s),
    h("ul", { class: "roster" }, on.map((a) => person(s, a, now))),
    done.length ? h("details", { class: "done" }, h("summary", {}, `${done.length} finished`), h("ul", { class: "roster" }, done.map((a) => person(s, a, now)))) : null,
    !state.replay && !s.ended && busy ? h("div", { class: "team-foot" }, s.stop_requested
      ? [h("span", { class: "pending" }, "Stopping at each agent's next step"), h("button", { type: "button", class: "btn sm", "data-act": "unstop", "data-session": s.session_id }, "Cancel")]
      : h("button", { type: "button", class: "btn sm danger", "data-act": "stop", "data-session": s.session_id, title: "Every agent in this team stops at its next step" }, icon("stop"), "Stop team")) : null);
}

function moneyRow(s) {
  // no dollars yet from someone who may never say: a model without a known price, or one on your own computer
  if (!s.cost_usd && (s.ended || !needsCostOn(s.source))) {
    const used = s.agents.reduce((n, a) => n + allTokens(a), 0);
    return used ? h("div", { class: "money" }, h("span", {}, h("b", {}, tokens(used)), " tokens")) : null;
  }
  const over = s.budget_usd != null && s.cost_usd >= s.budget_usd, pct = s.budget_usd ? Math.min(100, (s.cost_usd / s.budget_usd) * 100) : over ? 100 : 0;
  if (state.budgetFor === s.session_id) {
    return h("form", { class: "budget-form", "data-form": "budget", "data-session": s.session_id },
      h("label", {}, s.estimated ? "Warn me at $" : "Stop this team at $", h("input", { type: "number", name: "usd", min: "0", step: "any", inputmode: "decimal", value: s.budget_usd ?? "", placeholder: "5.00" })),
      h("button", { class: "btn sm primary", type: "submit" }, "Set"), h("button", { class: "btn sm", type: "button", "data-act": "budgetCancel" }, "Cancel"),
      s.budget_usd != null ? h("button", { class: "btn sm link", type: "button", "data-act": "budgetClear", "data-session": s.session_id }, "Remove limit") : null);
  }
  return h("div", { class: "money" + (over ? " over" : "") },
    h("span", {}, h("b", {}, spent(s.cost_usd, s.estimated)), s.budget_usd != null ? ` of ${money(s.budget_usd)}` : " spent", over ? (s.estimated ? ", over budget" : ", stopped at the limit") : null),
    s.ended ? null : h("button", { type: "button", class: "btn sm link", "data-act": "budgetEdit", "data-session": s.session_id }, s.budget_usd != null ? "Change" : "Set a budget"),
    s.budget_usd != null ? h("div", { class: "meter", role: "progressbar", "aria-label": "Budget spent", "aria-valuenow": Math.round(pct), "aria-valuemin": "0", "aria-valuemax": "100" }, h("i", { style: `width:${pct}%` })) : null);
}

function person(s, a, now) {
  const key = keyOf(s, a), share = state.replay || !["running", "waiting", "quiet"].includes(a.status) ? null : limitShare(a), active = !state.replay && !s.ended && ["running", "waiting", "quiet"].includes(a.status), stopping = a.stop_requested || s.stop_requested;
  return h("li", { "data-key": key },
    h("button", { type: "button", class: "who " + a.status, "data-act": "pick", "data-agent": key, "aria-pressed": String(state.selected === key) },
      h("span", { class: "face" }, state.mode === "board" ? portrait(s, a, key, "done", { view: "head", size: 52, still: true }) : face(s, a)),
      h("span", { class: "who-text" },
        h("span", { class: "who-name" }, h("b", {}, roleName(a)), nameOf(s, a), a.status === "waiting" ? h("em", {}, "needs you") : null),
        h("span", { class: "who-doing" }, active && stopping ? "Stopping at the next step" : doingNow(a, now)),
        share ? h("span", { class: "leash " + limitTone(share), title: `${Math.round(share * 100)}% of its limit used` }, h("i", { style: `width:${Math.min(100, share * 100)}%` })) : null)),
    active && !stopping ? h("button", { type: "button", class: "stop-one", "data-act": "stop", "data-session": s.session_id, "data-id": a.agent_id, "aria-label": `Stop ${roleName(a)} ${nameOf(s, a) ?? ""}`.trim(), title: "Stop at the next step" }, icon("stop")) : null);
}
