// What someone sees who has no key: how to get in.
import { h, render, $ } from "../lib/dom.js";
import { keyIn } from "../key.js";
import { PORT, command } from "./parts.js";

/** `stranger`: another program has taken this address since the office closed. */
export function renderLock(stranger = false) {
  const box = $("welcome");
  box.hidden = false;
  document.body.classList.add("bare", "locked");
  $("conn").textContent = "Locked";
  render(box, h("div", { class: "sheet" }, h("h1", {}, stranger ? "This isn't your office any more" : "This office is locked"),
    h("p", {}, stranger ? "It has closed, and another program answers at its address now. Your key wasn't sent there. Close that program, then open the office again. This page finds it by itself."
      : "So nobody else on this computer can look in. Run this in your terminal, also if the office is already open, and click the link it shows. Your browser remembers it."),
    command("npx agentreins-office" + PORT),
    h("form", { class: "unlock", "data-form": "unlock" }, h("input", { type: "text", name: "key", required: true, autocomplete: "off", spellcheck: "false", placeholder: "Or paste the link here", "aria-label": "The link from your terminal" }), h("button", { class: "btn primary" }, "Open")),
    h("p", { class: "form-error", role: "alert" }),
    h("p", { class: "welcome-foot" }, h("a", { class: "btn link", href: "/?demo" }, "Look around a demo office"))));
}

export function unlock(form, text) {
  const key = keyIn(text);
  if (!key) { form.parentElement.querySelector(".form-error").textContent = "That isn't the link. It ends in #key= and some letters."; return; }
  location.hash = "key=" + key; // the page starts again with this one, see app.js
}
