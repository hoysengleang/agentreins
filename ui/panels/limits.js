// Limits: for every sub-agent in a project, and for one agent on its card.
import { h } from "../lib/dom.js";
import { LIMITS, limitTone, limitsText } from "../lib/labels.js";
import { costIsOff, withoutDollars } from "../lib/tools.js";
import { state } from "../state.js";
import { demo } from "../api.js";
import { meter } from "./parts.js";

/** What every sub-agent on this floor may use, above the teams. */
export function projectLimits() {
  const l = state.detail.limits, edit = state.limitsFor === "project";
  return h("section", { class: "limits all", "data-key": "limits" },
    h("div", { class: "limits-head" }, h("span", {}, "Each sub-agent may use"), edit ? null : h("button", { type: "button", class: "btn sm link", "data-act": "limitsEdit", "data-for": "project" }, limitsText(l) ? "Change" : "Set limits")),
    edit ? limitsForm(l, null) : h("p", {}, h("b", {}, limitsText(l) ?? "No limits")));
}

/** One sub-agent's limits, on its card. */
export function agentLimits(s, a, key, active) {
  if (a.agent_id === "main" || !a.limits) return null;
  if (state.limitsFor === key) return h("section", { class: "limits" }, h("h3", {}, "Limits for this agent"), limitsForm({ usd: a.limit_usd, minutes: a.limit_minutes, calls: a.limit_calls }, { s, a }));
  const rows = LIMITS.filter(({ key: k }) => a.limits[k]);
  return h("section", { class: "limits" },
    h("div", { class: "limits-head" }, h("h3", {}, "Limits"), active ? h("button", { type: "button", class: "btn sm link", "data-act": "limitsEdit", "data-for": key }, rows.length ? "Change" : "Set limits") : null),
    rows.length ? rows.map(({ key: k, label, text, used }) => {
      const share = a.use[k] / a.limits[k];
      return h("div", { class: "gauge " + limitTone(share) }, h("span", {}, label), h("b", {}, `${k === "usd" && a.estimated && a.use.usd ? "~" : ""}${used(a.use[k])} of ${text(a.limits[k])}`), meter(share, label + " used"));
    }) : h("p", { class: "hint" }, "None. It works until it's done, or you stop it."));
}

/** `one` is the agent being edited, or null for the whole project. Blank means "use the default", 0 means no limit. */
function limitsForm(l, one) {
  const teams = one ? [one.s] : state.detail.sessions, estimated = teams.some((s) => s.estimated), silent = withoutDollars(teams);
  return h("form", { class: "limits-form", "data-form": "limits", "data-session": one?.s.session_id, "data-id": one?.a.agent_id },
    LIMITS.map(({ key, label, step, example }) => h("label", {}, label, h("input", { type: "number", name: key, min: "0", step, inputmode: "decimal", value: l[key] ?? "", placeholder: one ? state.detail.limits[key] || "None" : example }))),
    h("p", { class: "hint" }, one ? "Leave blank to use the project's limit. 0 means no limit." : "Leave blank for no limit. At 80% it's told to wrap up. At the limit it's told to report, then stopped."),
    estimated ? h("p", { class: "hint" }, "Codex dollars are estimates: at 80% an agent is told to wrap up, but never stopped for them.") : null,
    costIsOff(teams) && !demo ? h("p", { class: "hint" }, "Claude Code's dollars need cost tracking: npx agentreins-office cost on") : null,
    silent.length ? h("p", { class: "hint" }, `No dollars from ${silent.join(", ")}. Minutes and tool calls work for every agent.`) : null,
    h("div", { class: "row" }, h("button", { class: "btn sm primary", type: "submit" }, "Set"), h("button", { class: "btn sm", type: "button", "data-act": "limitsCancel" }, "Cancel")));
}
