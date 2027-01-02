// The Staff tab: custom sub-agents, and hiring one.
import { h, render, $ } from "../lib/dom.js";
import { canHire } from "../lib/tools.js";
import { state } from "../state.js";
import { api } from "../api.js";

export async function loadStaff() {
  state.staffFor = state.project;
  state.staff = state.project ? await api("/api/agents?project=" + encodeURIComponent(state.project)) : null;
  renderStaff();
  renderStaffTab();
}

/** The tab is only there where hiring helps. Someone who's filling in the form keeps it. */
export function renderStaffTab() {
  const here = state.hiring || canHire(state.detail?.sessions ?? [], state.staff);
  $("tabStaff").hidden = !here;
  if (!here && !$("staff").hidden) $("tabTeams").click();
}

export function renderStaff() {
  const box = $("staff");
  if (!state.staff) { render(box, h("p", { class: "quiet" }, "Connect a project first.")); return; }
  if (state.hiring) { render(box, hireForm()); return; }
  const all = [...state.staff.project, ...state.staff.personal];
  render(box,
    h("div", { class: "staff-head" }, h("p", {}, "Custom sub-agents for Claude Code."), h("button", { type: "button", class: "btn sm primary", "data-act": "hire" }, "Hire an agent")),
    state.hired ? h("p", { class: "note" }, `Hired ${state.hired.name}. Saved to ${state.hired.file}. Claude Code uses it when a task fits, or when you ask for it by name.`) : null,
    all.length ? h("ul", { class: "staff" }, all.map((d) => h("li", {}, h("h2", {}, d.name), h("p", {}, d.description),
      h("p", { class: "hint" }, [d.scope === "project" ? "This project" : "All your projects", d.model, d.tools].filter(Boolean).join(" · ")))))
      : h("p", { class: "quiet" }, "Nobody yet. Hire one, and Claude Code hands it work that fits its job."));
}

function hireForm() {
  const defaults = new Set(["Read", "Grep", "Glob"]);
  const field = (label, el, help) => h("label", { class: "field" }, h("span", {}, label), el, help ? h("small", {}, help) : null);
  return h("form", { class: "hire", "data-form": "hire", "data-key": "hire" },
    h("h2", {}, "Hire an agent"),
    field("Name", h("input", { name: "name", type: "text", placeholder: "test-writer", required: true, maxlength: "48", autocomplete: "off" }), "Lowercase letters, numbers and dashes"),
    field("Job", h("textarea", { name: "description", rows: "2", placeholder: "Writes and fixes unit tests. Use when code changes need tests.", maxlength: "400", required: true }), "When should Claude Code hand work to it?"),
    field("Instructions", h("textarea", { name: "prompt", rows: "5", placeholder: "You write focused unit tests that match the project's style. Run them and fix failures before you finish.", maxlength: "8000", required: true })),
    h("fieldset", {}, h("legend", {}, "Tools it may use"), h("div", { class: "chips" }, state.staff.tools.map((t) => h("label", { class: "chip" }, h("input", { type: "checkbox", name: "tools", value: t, checked: defaults.has(t) }), t)))),
    field("Model", h("select", { name: "model" }, state.staff.models.map((m) => h("option", { value: m }, m === "inherit" ? "Same as the lead" : m[0].toUpperCase() + m.slice(1))))),
    h("p", { class: "form-error", role: "alert" }),
    h("div", { class: "row" }, h("button", { class: "btn primary", type: "submit" }, "Hire"), h("button", { class: "btn", type: "button", "data-act": "hireCancel" }, "Cancel")),
    state.staff.projectDir ? h("p", { class: "hint" }, `Saved in ${state.staff.projectDir}/.claude/agents/`) : null);
}
