// The agents' pointers. At every step an arrow in the team's color taps the card, goes back to its edge, says whose it is
// and leaves again. A lead's goes ahead to the free place where someone new is about to sit down. Your own pointer comes
// first: near it, theirs would look like a second one of yours, so there they stay out of sight.
import { h } from "../lib/dom.js";

const SVG = "http://www.w3.org/2000/svg", ARROW = "M6 5.2 24.4 12.1 15.9 15.5 12.5 24Z";
/** Where the tip is in the drawing, in pixels. */
const TIP = { x: 5, y: 4 };
/** More arrows than this is a swarm. Those who did something last have them. */
export const MOST = 8;
/** An arrow stays this long after a step. */
const SHOWN_MS = 3400;
/** How far an arrow keeps from your own pointer, in pixels. */
const ROOM = 64;
const OUT = "cubic-bezier(.2, .8, .3, 1)", BOTH = "cubic-bezier(.6, 0, .25, 1)", SPRING = "cubic-bezier(.3, 1.4, .5, 1)";

/** `who` in bold, `doing` after it. `at`: how far along the edge of the card its place is. `stay`: it doesn't leave. */
export function pointer(who, doing, { at = 0, stay = false } = {}) {
  const svg = document.createElementNS(SVG, "svg");
  for (const name of ["rim", "ink"]) { const p = document.createElementNS(SVG, "path"); p.setAttribute("class", name); p.setAttribute("d", ARROW); svg.append(p); }
  return h("span", { class: "hand" + (stay ? " stay" : ""), "data-key": "hand", style: `--at:${at}`, "aria-hidden": "true" }, h("i", { class: "tap" }), svg, h("span", { class: "tag" }, h("b", {}, who), h("span", {}, doing)));
}

const busy = (el, id) => el.getAnimations().find((a) => a.id === id);

// ---------- making room for yours ----------

let mouse = null, asked = 0;
const paths = new WeakMap(); // an arrow on its way to another card -> the part of the page it crosses

/** Where your own pointer is, or null when it's somewhere else (or a finger). */
export function mouseAt(at) {
  mouse = at;
  makeRoom();
}
/** Hide the arrows that are close to yours, and let the others be seen. Also needed when the cards have moved. */
export function makeRoom() {
  asked ||= requestAnimationFrame(() => {
    asked = 0;
    for (const hand of document.querySelectorAll(".hand")) hand.classList.toggle("shy", isClose(paths.get(hand) ?? placeOf(hand)));
  });
}
/** A card, and around it: its arrow and tag hang below it, over the head of whoever sits there. */
function placeOf(hand) {
  const { left, top, right, bottom } = hand.parentElement.getBoundingClientRect();
  return { left: left - ROOM, top, right: right + ROOM, bottom: bottom + ROOM };
}
const isClose = (place) => Boolean(mouse) && mouse.x > place.left && mouse.x < place.right && mouse.y > place.top && mouse.y < place.bottom;

// ---------- what they do ----------

/** Show an arrow with its name for a while. One that's still there just stays longer. Says if it was. */
function show(hand, ms = SHOWN_MS) {
  const old = busy(hand, "shown"), up = old && Number(old.currentTime) < ms - 300;
  old?.cancel();
  hand.animate([{ opacity: up ? 1 : 0 }, { opacity: 1, offset: 160 / ms }, { opacity: 1, offset: 1 - 260 / ms, easing: "ease-in" }, { opacity: 0 }], { id: "shown", duration: ms });
  if (!up) hand.querySelector(".tag").animate([{ transform: "translate(-6px, -8px) scale(.7)" }, { transform: "none" }], { duration: 260, easing: SPRING });
  const card = hand.parentElement, over = { zIndex: 200 - [...card.parentElement.children].slice(0, 190).indexOf(card) };
  card.animate([over, over], { duration: ms }); // over the head of whoever sits below
  return up;
}

/** There and back, on a curve: sideways and up each have their own pace. `press` is when it taps, as a part of `ms`. */
function go(hand, x, y, { ms, press = 0.4, leave = 0.56 }) {
  const across = [{ translate: "0 0", easing: OUT }, { translate: `${x}px 0`, offset: press - 0.05 }, { translate: `${x}px 0`, offset: leave, easing: BOTH }, { translate: "0 0" }];
  const up = (size) => `translateY(${y}px) scale(${size})`;
  hand.animate(across, { duration: ms });
  hand.querySelector(".tap").animate([{ opacity: 0.95, transform: "scale(.15)" }, { opacity: 0, transform: "scale(1)" }], { duration: 520, delay: ms * press, easing: "ease-out" });
  return hand.animate([{ transform: "none", easing: BOTH }, { transform: up(1), offset: press - 0.05 }, { transform: up(0.82), offset: press }, { transform: up(1), offset: press + 0.08 }, { transform: up(1), offset: leave + 0.02, easing: OUT }, { transform: "none" }], { id: "go", duration: ms });
}

/** A step: up to the end of the line that says what they're doing, a tap, and back to the edge of the card. The arrow goes alone: a name over the card would cover its Stop button. */
export function tap(hand, line) {
  if (!hand || hand.classList.contains("stay") || busy(hand, "out") || isClose(placeOf(hand))) return;
  hand.classList.remove("shy");
  const up = show(hand), open = { transform: "none" }, folded = { transform: "translate(-8px, -10px) scale(0)" };
  if (!line || busy(hand, "go")) return; // still on its way for the last one
  const range = document.createRange(), card = hand.parentElement, { left, top, width } = card.getBoundingClientRect(), room = (card.querySelector(".card-stop")?.offsetLeft ?? width) - 26;
  range.selectNodeContents(line);
  const text = range.getBoundingClientRect(), x = Math.min(text.right - left + 2, room) - hand.offsetLeft - TIP.x, y = text.top + text.height * 0.6 - top - hand.offsetTop - TIP.y;
  go(hand, x, y, { ms: 1300 });
  hand.querySelector(".tag").animate([up ? open : folded, { ...folded, offset: 0.1 }, { ...folded, offset: 0.82, easing: SPRING }, open], { duration: 1300 });
}

/** Work is handed on: the arrow on `lead`'s card flies to where `card` will be, taps there and comes home. `layer` lies over the columns. */
export function send(layer, lead, card, doing) {
  const hand = lead?.querySelector(".hand"), col = card.closest(".cards")?.getBoundingClientRect();
  if (!hand || !col) return;
  const base = layer.getBoundingClientRect(), a = lead.getBoundingClientRect(), b = card.getBoundingClientRect(), from = { x: a.left + hand.offsetLeft, y: a.top + hand.offsetTop }, to = { x: b.left + b.width * 0.3, y: b.top + b.height * 0.62 };
  if (to.y > col.bottom - 40 || from.y < col.top || from.y > col.bottom) return; // out of sight
  const path = { left: Math.min(from.x, to.x) - ROOM, top: Math.min(from.y, to.y) - ROOM, right: Math.max(from.x, to.x) + 260, bottom: Math.max(from.y, to.y) + ROOM };
  if (isClose(path)) return;
  const copy = hand.cloneNode(true), far = Math.hypot(to.x - from.x, to.y - from.y), ms = 1500 + Math.min(900, far * 1.1);
  copy.classList.add("stay", "away");
  paths.set(copy, path);
  copy.querySelector(".tag > span").textContent = doing;
  copy.style.cssText += `;left:${from.x - base.left}px;top:${from.y - base.top}px;--point:${getComputedStyle(lead).getPropertyValue("--point")}`;
  layer.append(copy);
  hand.animate([{ opacity: 0 }, { opacity: 0 }], { id: "out", duration: ms }); // it can't be in two places
  go(copy, to.x - from.x, to.y - from.y, { ms, press: 0.42, leave: 0.55 }).onfinish = () => copy.remove();
}
