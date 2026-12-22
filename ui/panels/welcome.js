// What an empty office shows: how to connect a project.
import { h, render, $ } from "../lib/dom.js";
import { state } from "../state.js";
import { demo } from "../api.js";
import { office } from "../stage.js";
import { PORT, command } from "./parts.js";

export function renderWelcome() {
  const box = $("welcome"), empty = !state.replay && state.detail && !office.visibleSessions().length;
  box.hidden = !(empty || (!state.project && !demo));
  if (box.hidden) return;
  if (state.project) {
    render(box, h("h1", {}, "Everyone's gone home"), h("p", {}, `Start Claude Code or Codex in ${state.project} and the team will walk in.`));
    return;
  }
  render(box, h("h1", {}, "Your office is open"),
    h("p", {}, "Connect a project, then use Claude Code there as usual. Its agents will walk in."),
    h("ol", {}, h("li", {}, "In your project folder", command("npx agentreins-office init" + PORT)), h("li", {}, "Start Claude Code", command("claude")), h("li", {}, "Optional: show tokens and cost", command("npx agentreins-office cost on" + PORT))),
    h("p", { class: "welcome-foot" }, h("a", { class: "btn", href: "/?demo" }, "Look around a demo office")));
}
