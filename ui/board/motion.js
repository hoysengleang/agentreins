// How cards move on the board. A card that changes column is carried there by its agent: a copy of it travels above the
// columns while the real one waits, unseen, in its new place. Cards that only make room slide over. Nothing but position,
// size and opacity is animated, so the browser can do it without holding up the page.
import { HEAD, carrying, copyPictures } from "../crew/crew.js";
import { paper, spring, trip } from "./trip.js";

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const SOFT = "cubic-bezier(.2, .9, .25, 1)";
const springs = globalThis.CSS?.supports?.("transition-timing-function", "linear(0, 1)");
const SPRING = springs ? spring(0.3) : "cubic-bezier(.3, 1.3, .5, 1)", BOUNCE = springs ? spring(0.62) : "cubic-bezier(.3, 1.6, .5, 1)";
/** More cards in the air than this is a mess, not a show. The rest just appear. */
const MAX_FLIGHTS = 14;

export class Motion {
  /** `layer` lies over the columns and takes no clicks. */
  constructor(layer) {
    this.layer = layer;
    this.flights = new Map(); // card key -> { el: its copy, fly, hide: the two animations }
  }

  get still() { return calm.matches || document.hidden; }

  /** Where a card is seen right now, in the air or not. */
  rectOf(el) { return (this.flights.get(el.dataset.key)?.el ?? el).getBoundingClientRect(); }

  /** Put `copy` above the columns, in the box given. */
  put(copy, { left, top, width }) {
    const base = this.layer.getBoundingClientRect();
    copy.removeAttribute("data-key");
    copy.classList.add("flying");
    copy.style.cssText += `;left:${left - base.left}px;top:${top - base.top}px;width:${width}px`;
    this.layer.append(copy);
    return copy;
  }

  /** A copy of a card, exactly where it is. */
  copy(el, rect) { const copy = el.cloneNode(true); copyPictures(el, copy); return this.put(copy, rect); }

  /**
   * Carry the card `el` from the box `from` to where it is now. `copy` is what travels: the card as it looks in someone's
   * hands. `small`: it starts at this size; `tall`: its plate was this high, and folds up. `then` runs when it lands, with the card, or null if that's out of sight.
   */
  carry(el, copy, from, { delay = 0, speed = 1, small = 1, tall = 0, then } = {}) {
    const key = el.dataset.key;
    this.land(key);
    if (this.flights.size >= MAX_FLIGHTS) { this.rise(el, delay); then?.(null); return; }
    const list = el.closest(".cards").getBoundingClientRect(), to = el.getBoundingClientRect(), under = to.top > list.bottom - 60; // it lands below the fold: to the column's edge, and fade
    const top = under ? list.bottom - 60 : to.top, dx = from.left + from.width / 2 - to.left - to.width / 2, dy = from.top - top;
    const way = dx > 4 ? -1 : 1, { frames, ms } = trip(dx, dy, { small, speed });
    for (const c of copy.querySelectorAll("canvas[data-who]")) { c.dataset.do = "carry"; c.dataset.way = way; }
    copyPictures(el, copy);
    this.put(copy, { left: to.left, top, width: to.width });
    const flight = { el: copy, key };
    this.flights.set(key, flight);
    carrying(key, true);
    // the card itself keeps its place but isn't seen; an animation, because redrawing the board resets attributes
    flight.hide = el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: ms + delay });
    flight.fly = copy.animate(frames.map(({ offset, transform }) => ({ offset, transform, ...(small < 1 ? { opacity: Math.min(1, offset * 7) } : null), ...(under ? { opacity: Math.min(1, (1 - offset) * 6) } : null) })), { duration: ms, delay, fill: "both" });
    if (tall) copy.querySelector(".plate")?.animate([{ minHeight: tall + "px" }, { minHeight: "0px" }], { duration: 260, delay, easing: SOFT, fill: "backwards" });
    copy.querySelector(".plate")?.animate([{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1, offset: 0.7 }, { opacity: 0 }], { duration: ms, delay, fill: "both", pseudoElement: "::before" }); // its shadow falls further away
    copy.querySelector(".whois")?.animate([{ opacity: small < 1 ? 0 : 1 }, { opacity: 0 }], { duration: 140, delay, fill: "both" }); // over other text a name would only be in the way
    flight.fly.onfinish = () => { if (this.flights.get(key) === flight) { copyPictures(copy, el); this.land(key); then?.(under ? null : el); } };
  }

  /** Take a card out of the air. */
  land(key) {
    const f = this.flights.get(key);
    if (!f) return;
    this.flights.delete(key);
    carrying(key, false);
    f.fly.onfinish = null;
    f.fly.cancel(); f.hide?.cancel(); f.el.remove();
  }
  landAll() { for (const key of [...this.flights.keys()]) this.land(key); }

  /** Shrink a copy into the point { x, y }, on its way back to the office. */
  shrink(copy, { x, y }, delay = 0) {
    const r = copy.getBoundingClientRect();
    copy.animate([{ transform: "none", opacity: 1 }, { offset: 0.65, opacity: 0.9 }, { transform: `translate(${x - r.left - r.width / 2}px, ${y - r.top - r.height / 2}px) scale(.08)`, opacity: 0 }],
      { duration: 480, delay, easing: "cubic-bezier(.5, 0, .2, 1)", fill: "both" }).onfinish = () => copy.remove();
  }

  /**
   * A desk is put away: `old`, a copy of the card as it was at `from`, turns into the slim row `el`, and whoever sat there
   * into its round picture. All of it moves like the cards below that move up, so nothing runs into anything.
   */
  fold(el, old, from) {
    this.put(old, from);
    const to = el.getBoundingClientRect(), time = { duration: 640, easing: SPRING, fill: "both" }, fade = (part, ...steps) => part?.animate(steps.map(([opacity, offset]) => ({ opacity, offset })), { duration: 640, fill: "both" });
    const plate = old.querySelector(".plate"), box = plate.getBoundingClientRect(), who = old.querySelector("canvas[data-who]"), picture = el.querySelector(".round canvas");
    for (const part of old.querySelectorAll(".whois, .plate > *, .seal, .person.flat")) fade(part, [1, 0], [0, part.className === "seal" ? 0.07 : 0.18], [0, 1]);
    plate.animate([{ transform: "none", clipPath: "inset(-40px -40px -40px -40px round 20px)" }, { transform: `translateY(${to.top - box.top}px)`, clipPath: `inset(0px 0px ${Math.max(0, box.height - to.height)}px 0px round 20px)` }], time).onfinish = () => old.remove();
    fade(plate, [1, 0], [1, 0.25], [0, 0.7], [0, 1]);
    el.animate([{ opacity: 0 }, { opacity: 0, offset: 0.12 }, { opacity: 1, offset: 0.65 }, { opacity: 1 }], { duration: 640 });
    if (!who || !picture) return;
    const r = who.getBoundingClientRect(), small = picture.getBoundingClientRect(), scale = small.width / (r.width * HEAD.w), y = r.height * HEAD.y, dx = small.left + small.width / 2 - r.left - r.width / 2, dy = small.top + small.height / 2 - r.top - y;
    who.dataset.do = el.dataset.is === "stopped" ? "stop" : "done";
    who.style.transformOrigin = `50% ${y}px`;
    who.animate([{ transform: "none", clipPath: `circle(${r.height}px at 50% ${y}px)` }, { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, clipPath: `circle(${small.width / 2 / scale}px at 50% ${y}px)` }], time);
    fade(who, [1, 0], [1, 0.82], [0, 1]);
    picture.animate([{ opacity: 0 }, { opacity: 0, offset: 0.76 }, { opacity: 1, offset: 0.86 }, { opacity: 1 }], { duration: 640 });
  }

  /** Slide a card from where it was to where it is, to make room. `i` cards moved before it. */
  slide(el, from, i = 0) {
    for (const old of el.getAnimations()) if (old.id === "slide") old.cancel();
    const to = el.getBoundingClientRect(), dx = from.left - to.left, dy = from.top - to.top;
    if (Math.abs(dx) + Math.abs(dy) < 1) return;
    el.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }], { id: "slide", duration: 640, delay: Math.min(120, i * 18), easing: SPRING, fill: "backwards" });
  }

  /** A card that wasn't there before. */
  rise(el, delay = 0) { el.animate([{ opacity: 0, transform: "translateY(22px) scale(.96)" }, { opacity: 1, transform: "none" }], { duration: 560, delay, easing: SPRING, fill: "backwards" }); }

  /** What's on a card opens up once it has been put down. `most` is how high it was in someone's hands. */
  unfold(plate, most = 74) {
    const tall = plate?.offsetHeight ?? 0;
    plate?.closest(".card").querySelector(".whois")?.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300 });
    if (tall <= most + 6) return;
    plate.animate([{ clipPath: `inset(-40px -40px ${tall - most}px -40px round 24px)` }, { clipPath: "inset(-40px -40px -40px -40px round 24px)" }], { duration: 420, easing: SOFT });
    for (const [i, part] of [...plate.querySelectorAll(".ask > :not(header)")].entries()) part.animate([{ opacity: 0, transform: "translateY(-10px)" }, { opacity: 1, transform: "none" }], { duration: 380, delay: 60 + i * 45, easing: SOFT, fill: "backwards" });
  }

  /** Something small that has just changed, like a count or what someone is doing: the new one comes up from below. */
  swap(el) { el?.animate([{ opacity: 0, transform: "translateY(55%)" }, { opacity: 1, transform: "none" }], { duration: 420, easing: SPRING }); }
  /** Something small that has just appeared. */
  pop(el, delay = 0) { el?.animate([{ opacity: 0, transform: "scale(.4)" }, { opacity: 1, transform: "none" }], { duration: 520, delay, easing: BOUNCE, fill: "backwards" }); }

  /** Paper in the air for work that's finished, from the point { x, y } on the page. */
  cheer({ x, y }) {
    const base = this.layer.getBoundingClientRect(), n = 26;
    for (let i = 0; i < n; i++) {
      const bit = document.createElement("i"), { frames, ms } = paper(i, n);
      bit.className = "bit b" + (i % 5);
      bit.style.cssText = `left:${x - base.left}px;top:${y - base.top}px`;
      this.layer.append(bit);
      bit.animate(frames, { duration: ms }).onfinish = () => bit.remove();
    }
  }
}
