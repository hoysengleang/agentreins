// Everyone on the page, alive. A place for a person is a <canvas data-who>, made by place(). Redrawing the page may move
// it, change what it says or remove it. Each frame this file looks who can be seen and what they are doing, has draw.js
// paint them all at once, and copies each to their place. When nobody can be seen, nothing runs.
import { hash } from "../lib/labels.js";
import { clamp, ease } from "./shape.js";
import { PARTS, build } from "./body.js";
import { Painter } from "./draw.js";
import { DESK, FRONT, blend, habit } from "./pose.js";

/** Ways to show someone: how many metres wide and high, and which height is in the middle. */
const VIEWS = {
  desk: { w: 1.2, h: 1.06, y: DESK + 0.33, card: { top: DESK, bottom: -0.6, left: -2, right: 2 } }, // behind a card
  feet: { w: 0.8, h: 0.46, y: 0.17, feet: true }, // what shows below a card that's being carried
  head: { w: 0.5, h: 0.5, y: 1.47 }, // a round portrait
};
const EDGE = 0.155; // from the bottom of the "desk" view up to the card's edge, in metres
/** Where the "head" view is in the "desk" view: how wide it is there, and how far down its middle, both as a part of the whole. */
export const HEAD = { w: VIEWS.head.w / VIEWS.desk.w, y: (VIEWS.desk.y + VIEWS.desk.h / 2 - VIEWS.head.y) / VIEWS.desk.h };

const calm = matchMedia("(prefers-reduced-motion: reduce)");
const places = new Map(); // canvas -> { seen, next: when to paint it again, sign: what it shows }
const people = new Map(); // key -> what someone was doing a moment ago, so a change of work is a movement and not a jump
let painter; // undefined: not tried yet; null: this browser can't
let ready = 0, raf = 0, dark = null;
const pointer = { x: 0, y: 0, at: -1e9 }, busy = new Set(); // busy: whoever is carrying a card right now

/** While someone carries a card, they are painted only there, not at the desk that waits for them. */
export function carrying(key, on) { if (on) busy.add(key); else busy.delete(key); again(); }

const night = () => document.documentElement.dataset.theme === "night";
const again = () => { raf ||= requestAnimationFrame(frame); };

/** Get ready to paint. False when this browser or computer can't, or there's no graphics card for it. */
export function canPaint() {
  if (painter === undefined) {
    painter = Painter.create();
    ready = 0;
    if (painter) {
      const add = (name, mesh) => { painter?.add(name, mesh); ready++; again(); }, names = Object.keys(PARTS), here = () => { const name = names.find((n) => !painter?.has(n)); if (name && painter) { add(name, build(name)); setTimeout(here, 15); } };
      try {
        const worker = new Worker(new URL("./builder.js", import.meta.url), { type: "module" });
        worker.onmessage = ({ data }) => add(data.name, data.mesh);
        worker.onerror = here;
      } catch { here(); }
    }
  }
  return !!painter;
}

const io = new IntersectionObserver((list) => { for (const { target, isIntersecting } of list) { const p = places.get(target); if (p) p.seen = isIntersecting; } again(); }, { rootMargin: "60px" });
new MutationObserver(() => {
  for (const el of document.querySelectorAll("canvas[data-who]")) if (!places.has(el)) { places.set(el, { seen: true, next: 0, sign: null }); io.observe(el); }
  for (const el of places.keys()) if (!el.isConnected) { io.unobserve(el); places.delete(el); }
  if (places.size) again();
}).observe(document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-do", "data-look"] });
addEventListener("pointermove", (e) => { pointer.x = e.clientX; pointer.y = e.clientY; pointer.at = performance.now(); }, { passive: true });
document.addEventListener("visibilitychange", again);
document.addEventListener("contextrestored", (e) => { const p = places.get(e.target); if (p) { p.sign = null; again(); } }, true); // the graphics card restarted: this place is empty now
new MutationObserver(again).observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });

/**
 * What a place for someone needs, as attributes for h("canvas"). `size` is in pixels per metre. The bottom of a "desk" view
 * hangs a little over the card, so hands can lie on its edge: `margin-bottom` says how far.
 */
export function place(key, look, doing, { view = "desk", size = 120, still = false, way = 0 } = {}) {
  const v = VIEWS[view], w = Math.round(v.w * size), h = Math.round(v.h * size), dots = Math.min(3, Math.max(1, devicePixelRatio || 1));
  return { class: "person p-" + view, width: Math.round(w * dots), height: Math.round(h * dots), style: `width:${w}px;height:${h}px` + (view === "desk" ? `;margin-bottom:${-Math.round(EDGE * size)}px` : ""), "data-who": key, "data-do": doing, "data-look": JSON.stringify(look), "data-view": view === "desk" ? null : view, "data-still": still, "data-way": way || null, "aria-hidden": "true" };
}

/** A copy of an element has empty canvases. Give each the picture of the one it was copied from. */
export function copyPictures(from, to) {
  const a = from.querySelectorAll("canvas[data-who]"), b = to.querySelectorAll("canvas[data-who]");
  b.forEach((c, i) => { if (a[i]?.width && a[i].dataset.view === c.dataset.view) c.getContext("2d").drawImage(a[i], 0, 0, c.width, c.height); });
}

const looks = new Map();
const lookOf = (text) => { let l = looks.get(text); if (!l) { if (looks.size > 400) looks.clear(); looks.set(text, l = JSON.parse(text)); } return l; };
const back = (t) => { const s = t - 1; return 1 + 2.4 * s * s * s + 1.4 * s * s; }; // a little too far, then right
/** Habits that start from the beginning, instead of being in the middle of something. */
const FRESH = new Set(["carry", "cheer"]);
const FAST = 1000 / 61, EASY = 1000 / 31, AWAY = 1000 / 16;
/** 2: painting costs next to nothing here. Where it does cost time (Firefox fetches each picture back from the graphics card), people get fewer dots, all in one go, and then fewer times a second. */
let effort = 2, cost = 0, painted = 0, beat = 0;

function poseOf(key, doing, way, t, el) {
  let p = people.get(key);
  if (!p) people.set(key, p = { by: (hash(key) % 628) / 100, doing, since: t, born: doing === "carry" ? -9 : t + (hash(key) % 260) / 1000, from: null, now: null, gaze: [0, 0, 0], at: 0 });
  if (p.at === t) return p.now; // the same person in two places does the same
  if (p.doing !== doing) { p.from = p.now; p.since = t; p.doing = doing; }
  const since = t - p.since;
  let q = habit(doing, FRESH.has(doing) ? since : t, p.by, { way, speed: ease(0, 0.22, since) });
  if (p.from) { const fade = doing === "carry" ? 0.2 : 0.42; if (since < fade) q = blend(p.from, q, ease(0, fade, since)); else p.from = null; }
  const up = clamp((t - p.born) / 0.6); // new here: up from behind the desk
  if (up < 1) { const low = (1 - back(up)) * 0.85; for (const v of [q.root, q.handL, q.handR, q.bookAt]) v[1] -= low; q.laptop *= ease(0.5, 1, up); }
  // eyes follow the pointer when it comes near
  let want = [0, 0, 0];
  if (performance.now() - pointer.at < 2600 && doing !== "sleep" && doing !== "carry") {
    const r = el.getBoundingClientRect(), dx = (pointer.x - r.left - r.width / 2) / 190, dy = (pointer.y - r.top - r.height * 0.42) / 190, pull = clamp(1.5 - Math.hypot(dx, dy)) * 0.9;
    want = [clamp(dx * 1.8, -1, 1), clamp(-dy * 1.8, -1, 1), pull];
  }
  const g = p.gaze, step = clamp((t - p.at) * 9);
  g.forEach((v, i) => { g[i] = v + (want[i] - v) * step; });
  if (g[2] > 0.01) { const f = q.face, e = f.eyes; f.eyes = [e[0] + (g[0] - e[0]) * g[2], e[1] + (g[1] - e[1]) * g[2]]; q.head = [q.head[0] - g[1] * 0.12 * g[2], q.head[1] + g[0] * 0.26 * g[2], q.head[2]]; f.brow += 0.35 * g[2]; f.smile += (0.95 - f.smile) * 0.6 * g[2]; }
  p.at = t; p.now = q;
  return q;
}

function frame(ms) {
  raf = 0;
  if (!places.size || document.hidden || !canPaint()) return;
  if (painter.lost) { painter = undefined; again(); return; }
  if (!ready) return; // the shapes are still being built; the first one calls again
  const still = calm.matches, t = ms / 1000, goal = night() ? 1 : 0, was = dark ?? goal;
  dark = still || dark == null || Math.abs(goal - was) < 0.02 ? goal : was + (goal - was) * 0.12;
  const list = [], pace = effort && document.hasFocus() ? EASY : AWAY, now = ms >= beat;
  if (now) beat = ms + pace - 4;
  let moving = false;
  for (const [el, p] of places) {
    if (!p.seen || !el.width) continue;
    const { who, do: doing, look, view = "desk", way } = el.dataset, frozen = still || el.dataset.still != null;
    if (busy.has(who) && doing !== "carry") { moving = true; continue; }
    if (frozen) {
      const sign = [doing, look, el.width, el.height, dark, ready].join();
      if (p.sign === sign) continue;
      p.sign = sign;
    } else {
      moving = true;
      const person = people.get(who), quick = doing === "carry" || (person && t - Math.max(person.since, person.born) < 0.7);
      if (effort < 2 ? !now : ms < p.next - 2) continue;
      p.next = Math.max(p.next + (quick ? FAST : pace), ms);
    }
    list.push({ el, who, doing, look, view, way: Number(way) || 1, frozen });
  }
  if (list.length) {
    const began = performance.now();
    paint(list, t);
    if (++painted > 12) cost += (performance.now() - began - cost) * 0.08; // the first few are slow everywhere
    if (effort && cost > 7) { effort--; cost = 0; }
  }
  if (moving || dark !== goal) again();
  if (people.size > 200) for (const [key, p] of people) if (t - p.at > 60) people.delete(key);
}

function paint(list, t) {
  const fine = effort < 2 ? 1.2 : devicePixelRatio >= 1.75 ? 1.5 : 2; // painted larger than shown, then made smaller: that's what makes edges smooth
  let x = 0, y = 0, row = 0;
  for (const p of list) {
    p.w = Math.round(p.el.width * fine); p.h = Math.round(p.el.height * fine);
    if (x + p.w > 2048) { x = 0; y += row; row = 0; }
    p.x = x; p.y = y; x += p.w; row = Math.max(row, p.h);
  }
  painter.begin(2048, y + row, dark);
  for (const p of list) {
    const v = VIEWS[p.view], pose = p.frozen ? habit(p.doing, 1.45, (hash(p.who) % 628) / 100) : poseOf(p.who, p.doing, p.way, t, p.el), scale = p.w / v.w;
    painter.person(p, { scale, x: 0, y: v.y }, lookOf(p.look), pose, { card: v.card, feet: v.feet });
  }
  const picture = painter.end();
  for (const p of list) {
    const ctx = p.el.getContext("2d");
    ctx.globalCompositeOperation = "copy";
    ctx.drawImage(picture, p.x, p.y, p.w, p.h, 0, 0, p.el.width, p.el.height);
  }
  picture.close();
}
