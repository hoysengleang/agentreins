// Small pieces that more than one panel uses.
import { h, icon } from "../lib/dom.js";
import { View } from "../office/shapes.js";
import { drawPerson } from "../office/people.js";
import { canPaint, place } from "../crew/crew.js";
import { office } from "../stage.js";

export const PORT = location.port && location.port !== "7788" ? ` --port ${location.port}` : ""; // so the commands reach this office
export const command = (text) => h("div", { class: "cmd" }, h("code", {}, text), h("button", { type: "button", "data-act": "copy", "data-text": text, "aria-label": "Copy " + text }, icon("copy")));
const faces = new Map();

const SIZES = { head: [28, 28, 58, 107], body: [72, 84, 41, 80], bust: [72, 92, 60, 118] }; // width, height, pixels per metre, where the feet are

/** A picture of an agent, matching the person in the office. `size` is "head", "body" or "bust" (from the knees up). */
export function face(s, a, size = "head") {
  const look = office.lookOf(a, s), grey = a.status === "stopped", ask = a.status === "waiting", key = JSON.stringify([look, grey, size, size !== "head" && ask]);
  if (!faces.has(key)) {
    const c = document.createElement("canvas"), k = 3, [w, ht, U, by] = SIZES[size];
    c.width = w * k; c.height = ht * k;
    const ctx = c.getContext("2d", { willReadFrequently: true }); // not on the graphics card: when that restarts, a picture comes back empty, and we'd keep it
    ctx.setTransform(k, 0, 0, k, 0, 0);
    drawPerson(new View(ctx, U, w / 2, by), 0, 0, look, { pose: size !== "head" && ask ? "ask" : "stand", facing: "toward", grey });
    if (faces.size > 300) faces.clear();
    faces.set(key, c.toDataURL());
  }
  return h("img", { src: faces.get(key), alt: "", decoding: "sync" });
}

/** The ties, books and mugs on the board come in the color of the team. */
const TEAMS = ["#1d6a4a", "#b8691c", "#2f6d9c", "#a8483a", "#7a5a94", "#66741f"];

/**
 * An agent at a desk, alive where the browser can paint one, and a drawing where it can't. `key` is who it is, `habit`
 * what they're doing (see crew/pose.js), `view` and `size` how much of them shows and how big (see crew/crew.js).
 */
export function person(s, a, key, habit, { tie = 0, view = "desk", size = 120, still = false } = {}) {
  if (!canPaint()) return view === "feet" ? null : h("span", { class: `person flat p-${view}`, style: `--s:${size}`, "aria-hidden": "true" }, face(s, a, view === "head" ? "head" : "bust"));
  const { skin, hair, shirt, pants, style, cap, lead } = office.lookOf(a, s), accent = TEAMS[tie];
  return h("canvas", place(key, { skin, hair, shirt, pants, style, cap, lead, tie: accent, accent, grey: a.status === "stopped" }, habit, { view, size, still }));
}

export const meter = (share, label) => h("div", { class: "meter", role: "progressbar", "aria-label": label, "aria-valuenow": Math.min(100, Math.round(share * 100)), "aria-valuemin": "0", "aria-valuemax": "100" }, h("i", { style: `width:${Math.min(100, share * 100)}%` }));
