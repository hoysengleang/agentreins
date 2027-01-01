// What an empty office shows: how to get the first agents in, or that everyone has gone home.
import { h, render, $ } from "../lib/dom.js";
import { state } from "../state.js";
import { demo } from "../api.js";
import { office } from "../stage.js";
import { connectList, host } from "./connect.js";

export function renderWelcome() {
  const box = $("welcome"), empty = !state.replay && state.detail && !office.visibleSessions().length;
  box.hidden = !(empty || (!state.project && !demo));
  if (box.hidden) return;
  if (state.project) {
    render(box, h("div", { class: "sheet" }, h("h1", {}, "Everyone's gone home"), h("p", {}, `Start an agent in ${state.project} and the team will walk in.`),
      h("p", { class: "welcome-foot" }, h("button", { type: "button", class: "btn", "data-act": "connect" }, "Connect an agent"))));
    return;
  }
  render(box, host(), h("div", { class: "sheet" }, h("h1", {}, "Your office is open"),
    h("p", {}, "Connect the agents you use, then work with them as usual. They walk in by themselves."),
    connectList(),
    h("p", { class: "welcome-foot" }, h("span", { class: "listening" }, "Waiting for the first one"), h("a", { class: "btn link", href: "/?demo" }, "Look around a demo office"))));
}
