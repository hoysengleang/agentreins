// Small pieces that more than one panel uses.
import { h, icon } from "../lib/dom.js";
import { View } from "../office/shapes.js";
import { drawPerson } from "../office/people.js";
import { office } from "../stage.js";

export const PORT = location.port && location.port !== "7788" ? ` --port ${location.port}` : ""; // so the commands reach this office
export const command = (text) => h("div", { class: "cmd" }, h("code", {}, text), h("button", { type: "button", "data-act": "copy", "data-text": text, "aria-label": "Copy " + text }, icon("copy")));
const faces = new Map();

/** A picture of an agent, matching the person in the office. `size` is "head" or "body". */
export function face(s, a, size = "head") {
  const look = office.lookOf(a, s), grey = a.status === "stopped", ask = a.status === "waiting", key = JSON.stringify([look, grey, size, size === "body" && ask]);
  if (!faces.has(key)) {
    const c = document.createElement("canvas"), k = 3, [w, ht, U, by] = size === "head" ? [28, 28, 58, 107] : [72, 84, 41, 80];
    c.width = w * k; c.height = ht * k;
    const ctx = c.getContext("2d");
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPerson(new View(ctx, U, w / 2, by), 0, 0, look, { pose: size === "body" && ask ? "ask" : "stand", facing: "toward", grey });
    if (faces.size > 300) faces.clear();
    faces.set(key, c.toDataURL());
  }
  return h("img", { src: faces.get(key), alt: "" });
}

export const meter = (share, label) => h("div", { class: "meter", role: "progressbar", "aria-label": label, "aria-valuenow": Math.min(100, Math.round(share * 100)), "aria-valuemin": "0", "aria-valuemax": "100" }, h("i", { style: `width:${Math.min(100, share * 100)}%` }));
