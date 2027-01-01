// How people move. A pose says where the hands, feet and head are; the arms and legs follow by themselves. Each kind of
// work has a habit: a function of time that gives a pose. Changing from one to another blends them, so nobody ever jumps.
import { clamp, ease, mix } from "./shape.js";
import { ARM, BONES, FORE, JOINT, REST_ARM, SHIN, THIGH } from "./body.js";

/** How high the desk is, in metres. On the board that's the top edge of a card. */
export const DESK = 1.02;
/** How far the front of the desk is from the middle of the body. */
export const FRONT = 0.28;
const SEAT = -0.1; // sitting down makes everyone this much lower

// ---------- a little geometry: a turn is nine numbers, row by row ----------

const turn = (yaw, pitch, roll) => {
  const a = Math.cos(yaw), b = Math.sin(yaw), c = Math.cos(pitch), d = Math.sin(pitch), e = Math.cos(roll), f = Math.sin(roll);
  return [a * e + b * d * f, -a * f + b * d * e, b * c, c * f, c * e, -d, -b * e + a * d * f, b * f + a * d * e, a * c];
};
const times = (m, n) => { const o = []; for (let r = 0; r < 9; r += 3) for (let c = 0; c < 3; c++) o.push(m[r] * n[c] + m[r + 1] * n[c + 3] + m[r + 2] * n[c + 6]); return o; };
const move = (m, [x, y, z]) => [m[0] * x + m[1] * y + m[2] * z, m[3] * x + m[4] * y + m[5] * z, m[6] * x + m[7] * y + m[8] * z];
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (a) => { const n = Math.hypot(...a) || 1; return [a[0] / n, a[1] / n, a[2] / n]; };
/** The shortest turn that points `a` the way of `b`. */
function between(a, b) {
  const c = dot(a, b), [x, y, z] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  if (c < -0.9995) { const by = unit(Math.abs(a[2]) < 0.7 ? [-a[1], a[0], 0] : [0, -a[2], a[1]]); return times(between(by, b), between(a, by)); } // opposite ways: halfway by something square to both
  const k = 1 / (1 + c);
  return [x * x * k + c, x * y * k - z, x * z * k + y, y * x * k + z, y * y * k + c, y * z * k - x, z * x * k - y, z * y * k + x, z * z * k + c];
}
/** A turn by `a` around the line `[x, y, z]`. */
function around([x, y, z], a) {
  const c = Math.cos(a), s = Math.sin(a), k = 1 - c;
  return [c + x * x * k, x * y * k - z * s, x * z * k + y * s, y * x * k + z * s, c + y * y * k, y * z * k - x * s, z * x * k - y * s, z * y * k + x * s, c + z * z * k];
}
/** The middle joint of an arm or a leg that reaches from `from` towards `to`, bending the way of `pole`. */
function bend(from, to, a, b, pole) {
  const d = sub(to, from), dir = unit(d), far = clamp(Math.hypot(...d), Math.abs(a - b) + 0.01, (a + b) * 0.998);
  const along = (a * a + far * far - b * b) / (2 * far), out = Math.sqrt(Math.max(0, a * a - along * along)), side = unit(sub(pole, dir.map((v) => v * dot(pole, dir))));
  return [add(from, dir.map((v, i) => v * along + side[i] * out)), add(from, dir.map((v) => v * far))];
}

// ---------- habits ----------

/** Sitting at the desk, hands on the keyboard. The other habits say what they do differently. */
const base = () => ({
  root: [0, SEAT, -0.12], yaw: 0, hips: [0.05, 0], chest: [0.1, 0, 0], head: [0.1, 0, 0],
  handL: [-0.085, DESK + 0.06, 0.11], handR: [0.085, DESK + 0.06, 0.11], pointL: [0.12, -0.32, 1], pointR: [-0.12, -0.32, 1], outL: [-0.8, -0.55, -0.25], outR: [0.8, -0.55, -0.25], twist: [0, 0],
  footL: [0, 0, 0.05], footR: [0, 0, 0.05], toes: [0, 0],
  // lids: 1 is shut; brow: up; frown: the inner ends up; smile, mouth: open; eyes: where they look; big: one eye, seen through a lens
  face: { lids: 0, brow: 0, frown: 0, smile: 0.7, mouth: 0, eyes: [0, -0.4], big: 0 },
  laptop: 1, book: 0, mug: 0, lens: 0, bookAt: [0, DESK + 0.14, 0.12], bookTurn: [0, -0.32, 0],
});
const wave = (t, speed, by = 0) => Math.sin(t * speed + by);
/** Comes and goes: 1 for about `share` of the time, with soft edges. */
const now = (t, every, share, by = 0) => { const p = (((t + by) % every) + every) % every / every; return ease(0, 0.08, p) * ease(share + 0.08, share, p); };
const press = (t, by) => Math.max(0, Math.sin(t * 15.5 + by) * Math.sin(t * 6.3 + by * 2.1)) * 0.022;

const HABITS = {
  type(t, by) {
    const p = base(), go = 1 - now(t, 7.5, 0.22, by), glance = now(t, 11, 0.12, by + 3);
    p.handL[0] += wave(t, 2.6, by) * 0.024 * go; p.handR[0] += wave(t, 2.2, by + 2) * 0.026 * go;
    p.handL[1] += press(t, by) * go; p.handR[1] += press(t, by + 1.9) * go;
    p.head = [0.13 - glance * 0.14 + wave(t, 1.3, by) * 0.018, wave(t, 0.7, by) * 0.05 + glance * 0.18, wave(t, 0.9, by) * 0.025];
    p.chest = [0.1 + go * 0.03, wave(t, 0.8, by) * 0.03, wave(t, 2.4, by) * 0.008 * go];
    p.face.eyes = [wave(t, 1.9, by) * 0.35, -0.55 + glance * 0.8];
    return p;
  },
  read(t, by) {
    const p = base(), flip = now(t, 5.2, 0.1, by), u = (t * 0.55 + by) % 1, line = u < 0.84 ? u / 0.84 : 1 - ease(0.84, 1, u); // along the line, and back to the start of the next
    p.laptop = 0; p.book = 1;
    p.bookAt = [0, DESK + 0.135 + wave(t, 1.1, by) * 0.004, 0.13]; p.bookTurn = [wave(t, 0.6, by) * 0.05, -0.3, 0];
    p.handL = [-0.165, DESK + 0.075, 0.12]; p.handR = [0.165 - flip * 0.2, DESK + 0.075 + flip * 0.09, 0.12 + flip * 0.02];
    p.pointL = [0.35, 0.7, 0.45]; p.pointR = [-0.35, 0.7, 0.45];
    p.head = [0.17 + line * 0.05, (line - 0.5) * 0.17, wave(t, 0.5, by) * 0.05]; p.chest = [0.04, 0, 0];
    p.face.eyes = [(line - 0.5) * 1.5, -0.7]; p.face.smile = 0.35;
    return p;
  },
  search(t, by) {
    const p = base(), over = wave(t, 0.9, by);
    p.lens = 1; p.face.big = 1;
    p.chest = [0.16, over * 0.1, over * 0.03]; p.head = [0.06, over * 0.22, -0.06 + over * 0.05];
    p.handR = [0.2 + over * 0.05, 1.3, 0.13]; p.pointR = [-0.5, 0.72, 0.42]; p.outR = [1, -0.7, 0.1];
    p.handL = [-0.09, DESK + 0.06, 0.11];
    p.face.eyes = [over * 0.8, -0.25]; p.face.brow = 0.45; p.face.smile = 0.2;
    return p;
  },
  web(t, by) {
    const p = base(), swipe = (t * 0.8 + by) % 1;
    chin(p, "L", t, by);
    p.handR = [0.07, DESK + 0.055 + ease(0.5, 0.75, swipe) * ease(1, 0.75, swipe) * 0.02, 0.09 + (0.5 - Math.abs(swipe - 0.5)) * 0.06];
    p.face.eyes = [wave(t, 1.3, by) * 0.6, -0.35 - ease(0, 0.5, swipe) * 0.4]; p.head[0] += 0.04;
    return p;
  },
  think(t, by) {
    const p = base(), up = now(t, 6, 0.6, by);
    chin(p, "R", t, by);
    p.handL = [-0.1, DESK + 0.05, 0.09]; p.head[0] -= up * 0.17; p.head[1] -= 0.13 * up;
    p.face.eyes = [-0.75 * up, mix(-0.3, 0.85, up)]; p.face.brow = 0.5 * up; p.face.smile = 0.15;
    return p;
  },
  plan(t, by) { // writes in a notebook that lies on the desk
    const p = base(), look = now(t, 6.5, 0.22, by);
    p.laptop = 0; p.book = 1; p.bookAt = [0, DESK + 0.055, 0.12]; p.bookTurn = [0, -1.02, 0];
    p.handL = [-0.2, DESK + 0.065, 0.1]; p.handR = [0.085 + wave(t, 1.1, by) * 0.05, DESK + 0.115 + Math.abs(wave(t, 9)) * 0.008, 0.1 + wave(t, 7.2) * 0.008]; p.pointR = [-0.3, -0.5, 0.8];
    p.head = [mix(0.27, -0.06, look), wave(t, 0.9, by) * 0.05 + look * 0.24, 0.06]; p.chest = [0.14, 0.05, 0];
    p.face.eyes = [look * 0.6, mix(-0.7, 0.7, look)]; p.face.brow = look * 0.4; p.face.smile = 0.25;
    return p;
  },
  talk(t, by) { // hands a task over
    const p = base(), a = wave(t, 2.3, by), b = wave(t, 1.7, by + 1);
    p.laptop = 1; p.root[1] += 0.03;
    p.handR = [0.27 + a * 0.05, 1.22 + b * 0.05, 0.14]; p.pointR = [0.45, 0.5 + a * 0.2, 0.75]; p.handL = [-0.24 - b * 0.03, 1.15 + a * 0.04, 0.12]; p.pointL = [-0.4, 0.45, 0.8];
    p.head = [0.0 + b * 0.05, 0.3 * wave(t, 0.8, by), a * 0.05]; p.chest = [0.03, 0.12 * wave(t, 0.8, by), 0];
    p.face.mouth = 0.25 + 0.6 * Math.abs(wave(t, 9, by) * wave(t, 3.7)); p.face.eyes = [wave(t, 0.8, by) * 0.8, 0.1]; p.face.brow = 0.35; p.face.smile = 0.8;
    return p;
  },
  /** Needs you: on their feet, one arm up. */
  wave(t, by) {
    const p = base(), a = wave(t, 7.4, by), hop = Math.abs(wave(t, 3.7, by));
    p.laptop = 0; p.root[1] = -0.02 + hop * 0.012;
    p.handR = [0.345 + a * 0.08, 1.7 - Math.abs(a) * 0.02, 0.05]; p.pointR = [0.12 + a * 0.55, 1, 0.12]; p.outR = [1, -0.35, 0.05]; p.twist = [0, Math.PI];
    p.handL = [-0.2, DESK + 0.032, 0.262]; p.pointL = [0.05, -1, 0.34]; p.outL = [-1, -0.25, -0.35];
    p.chest = [-0.02, 0.05, -0.05 + a * 0.015]; p.head = [-0.05, wave(t, 1.2, by) * 0.08, -0.09 - a * 0.03];
    p.face.eyes = [0, 0.12]; p.face.brow = 0.85; p.face.mouth = 0.42; p.face.smile = 0.9;
    return p;
  },
  /** No news: asleep on folded arms. */
  sleep(t, by) {
    const p = base(), breath = wave(t, 1.15, by);
    p.laptop = 0; p.root = [0, SEAT - 0.02, -0.2]; p.hips = [0.2, 0]; p.chest = [0.5 + breath * 0.02, 0, 0.06]; p.head = [-0.36 - breath * 0.012, 0.12, 1.0];
    p.handL = [0.1, DESK + 0.05, 0.13]; p.handR = [-0.09, DESK + 0.062, 0.2]; p.pointL = [1, -0.1, 0.12]; p.pointR = [-1, -0.05, 0.05]; p.outL = [-1, -0.1, 0.5]; p.outR = [1, -0.1, 0.5];
    p.face.lids = 1; p.face.smile = 0.1; p.face.mouth = 0.12 + breath * 0.08; p.face.brow = -0.2;
    return p;
  },
  /** Your turn: coffee. */
  rest(t, by) {
    const p = base(), sip = now(t, 8.5, 0.2, by), look = wave(t, 0.45, by);
    p.laptop = 0; p.mug = 1; p.chest = [0.02 - sip * 0.05, look * 0.06, 0.02];
    p.handR = [mix(0.15, 0.085, sip), mix(DESK + 0.1, 1.335, sip), mix(0.16, 0.115, sip)]; p.pointR = [mix(-0.75, -0.6, sip), mix(0.05, 0.25, sip), 0.6]; p.outR = [1, -0.6, -0.1];
    p.handL = [-0.13, DESK + 0.045, 0.16]; p.pointL = [1, -0.12, 0.35]; p.outL = [-1, -0.3, 0];
    p.head = [mix(0.02, -0.12, sip), look * 0.24 * (1 - sip), look * 0.05]; p.face.lids = sip * 0.85; p.face.eyes = [look * 0.7, 0.1]; p.face.smile = 0.9; p.face.brow = 0.15;
    return p;
  },
  cheer(t, by) {
    const p = base(), a = wave(t, 11, by), up = Math.abs(wave(t, 5.5, by));
    p.laptop = 0; p.root[1] = up * 0.075;
    p.handL = [-0.27 + a * 0.02, 1.76 + up * 0.03, 0.04]; p.handR = [0.27 + a * 0.02, 1.76 + up * 0.03, 0.04]; p.pointL = [-0.25, 1, 0.1]; p.pointR = [0.25, 1, 0.1]; p.outL = [-1, -0.25, 0.1]; p.outR = [1, -0.25, 0.1]; p.twist = [Math.PI, Math.PI];
    p.chest = [-0.07, 0, a * 0.02]; p.head = [-0.1, 0, a * 0.05]; p.face.eyes = [0, 0.1]; p.face.mouth = 0.85; p.face.smile = 1; p.face.brow = 0.8; p.face.lids = 0.25;
    return p;
  },
  /** Finished, and pleased with it: arms folded on the desk. */
  done(t, by) {
    const p = base(), look = wave(t, 0.5, by);
    p.laptop = 0; p.chest = [0.1, look * 0.04, 0]; p.head = [-0.02, look * 0.2, 0.05 + look * 0.05];
    p.handL = [0.06, DESK + 0.05, 0.17]; p.handR = [-0.06, DESK + 0.075, 0.2]; p.pointL = [1, -0.08, 0.1]; p.pointR = [-1, -0.05, 0.05]; p.outL = [-1, -0.3, 0.3]; p.outR = [1, -0.3, 0.3];
    p.face.smile = 1; p.face.eyes = [look * 0.6, 0.12]; p.face.brow = 0.2;
    return p;
  },
  /** Stopped: hands down, head down. */
  stop(t, by) {
    const p = base();
    p.laptop = 0; p.chest = [0.17 + wave(t, 1.2, by) * 0.008, 0, 0]; p.head = [0.3, 0, 0];
    p.handL = [-0.15, DESK + 0.045, 0.16]; p.handR = [0.15, DESK + 0.045, 0.16]; p.pointL = [0.9, -0.15, 0.4]; p.pointR = [-0.9, -0.15, 0.4];
    p.face.lids = 0.5; p.face.eyes = [0, -0.6]; p.face.smile = -0.6; p.face.frown = 0.6;
    return p;
  },
  /** Going in circles: a hand in the hair. */
  scratch(t, by) {
    const p = base(), a = wave(t, 13, by) * now(t, 3.6, 0.5, by), look = wave(t, 0.7, by);
    p.handR = [0.205 + a * 0.012, 1.475 + a * 0.016, 0.045]; p.pointR = [-0.62, 0.8, 0.02]; p.outR = [1, -0.15, 0.25]; p.twist = [0, 1.2];
    p.chest = [0.1, 0.05, -0.05]; p.head = [0.08, look * 0.1, -0.16 + a * 0.02];
    p.face.eyes = [look * 0.8, -0.3]; p.face.brow = 0.25; p.face.frown = 0.35; p.face.smile = -0.25;
    return p;
  },
  /** Close to a limit: both hands on the head. */
  stress(t, by) {
    const p = base(), shake = wave(t, 6.2, by) * now(t, 4.2, 0.4, by);
    p.handL = [-0.21, 1.47, 0.04]; p.handR = [0.21, 1.47, 0.04]; p.pointL = [0.6, 0.8, 0.02]; p.pointR = [-0.6, 0.8, 0.02]; p.outL = [-1, -0.1, 0.35]; p.outR = [1, -0.1, 0.35]; p.twist = [-1.2, 1.2];
    p.chest = [0.12, 0, 0]; p.head = [0.12, shake * 0.16, 0];
    p.face.eyes = [shake * 0.5, -0.45]; p.face.brow = 0.75; p.face.frown = 0.8; p.face.smile = -0.45; p.face.mouth = 0.14;
    return p;
  },
  /** Up, and off to another column with the desk. `way` is -1 for left, 1 for right; `speed` from 0 to 1. */
  carry(t, by, { way = 1, speed = 1 } = {}) {
    const p = base(), f = t * 14.5, step = Math.abs(Math.sin(f));
    p.laptop = 0; p.yaw = way * 0.62 * speed; p.root = [0, SEAT + 0.03 + step * 0.032 * speed, -0.1]; p.hips = [0.1 * speed, 0];
    p.chest = [0.06, -way * 0.3 * speed, wave(f, 1) * 0.03 * speed]; p.head = [-0.02 - step * 0.03, -way * 0.08 * speed, -way * 0.05 * speed];
    p.handL = [-0.215, DESK + 0.032, 0.262]; p.handR = [0.215, DESK + 0.032, 0.262]; p.pointL = [0.05, -1, 0.34]; p.pointR = [-0.05, -1, 0.34]; p.outL = [-1, -0.25, -0.35]; p.outR = [1, -0.25, -0.35];
    const run = (by2) => [0, Math.max(0, Math.sin(f + by2)) * 0.19 * speed, 0.04 + Math.cos(f + by2) * 0.25 * speed];
    p.footL = run(0); p.footR = run(Math.PI); p.toes = [Math.max(-0.3, Math.sin(f + 0.6)) * 0.8 * speed, Math.max(-0.3, Math.sin(f + 0.6 + Math.PI)) * 0.8 * speed];
    p.face.eyes = [way * 0.7 * speed, 0.05]; p.face.brow = 0.3; p.face.smile = 0.8; p.face.mouth = 0.18;
    return p;
  },
};

/** One hand under the chin, the elbow on the desk. */
function chin(p, side, t, by) {
  const s = side === "L" ? -1 : 1;
  p.chest = [0.17, s * 0.06, s * -0.05]; p.head = [0.05 + wave(t, 0.8, by) * 0.02, -s * 0.06, s * 0.13];
  p["hand" + side] = [s * 0.095, 1.262, 0.085]; p["point" + side] = [-s * 0.3, 0.9, 0.12]; p["out" + side] = [s * 0.55, -0.9, 0.5];
}

/** Which habit goes with which kind of work (see activityOf in lib/labels.js). */
export const HABIT = { terminal: "type", write: "type", tool: "type", read: "read", search: "search", web: "web", delegate: "talk", plan: "plan", think: "think", wait: "wave", quiet: "sleep", stop: "stop", idle: "rest", done: "done" };

export function habit(name, t, by, more) {
  const p = (HABITS[name] ?? HABITS.type)(t, by, more);
  // everyone breathes and blinks
  p.root[1] += wave(t, 1.7, by) * 0.0035; p.chest[0] += wave(t, 1.7, by) * 0.009;
  const beat = 3.1 + (by % 1.7), at = (t + by * 7) % beat;
  if (at < 0.15) p.face.lids = Math.max(p.face.lids, 1 - Math.abs(at / 0.075 - 1));
  return p;
}

/** Between two poses. `t` from 0 to 1. */
export function blend(a, b, t) {
  if (t >= 1) return b;
  if (typeof a === "number") return a + (b - a) * t;
  if (Array.isArray(a)) return a.map((v, i) => blend(v, b[i], t));
  return Object.fromEntries(Object.keys(b).map((k) => [k, blend(a[k], b[k], t)]));
}

// ---------- from a pose to the joints ----------

/** The way each half of a leg points before anyone moves. */
const LEG = Object.fromEntries(["L", "R"].map((s) => [s, [unit(sub(JOINT["knee" + s], JOINT["hip" + s])), unit(sub(JOINT["ankle" + s], JOINT["knee" + s]))]]));

/** Fill `out` with three rows of four numbers for every joint: how it turns and moves the points it carries. */
export function skeleton(p, out) {
  const set = (name, m, from, to) => { // the joint that was at `from` is now at `to`, turned by `m`
    const i = BONES.indexOf(name) * 12, shift = sub(to, move(m, from));
    for (let r = 0; r < 3; r++) { out[i + r * 4] = m[r * 3]; out[i + r * 4 + 1] = m[r * 3 + 1]; out[i + r * 4 + 2] = m[r * 3 + 2]; out[i + r * 4 + 3] = shift[r]; }
  };
  const heading = turn(p.yaw, 0, 0), hips = times(heading, turn(0, p.hips[0], p.hips[1])), at = add(JOINT.hips, p.root);
  const from = (m, joint, pivot, place) => add(place, move(m, sub(joint, pivot)));
  set("hips", hips, JOINT.hips, at);
  const waist = from(hips, JOINT.waist, JOINT.hips, at), chest = times(hips, turn(p.chest[1], p.chest[0], p.chest[2]));
  set("chest", chest, JOINT.waist, waist);
  set("head", times(chest, turn(p.head[1], p.head[0], p.head[2])), JOINT.neck, from(chest, JOINT.neck, JOINT.waist, waist));
  for (const s of ["L", "R"]) {
    const shoulder = from(chest, JOINT["shoulder" + s], JOINT.waist, waist), rest = move(chest, REST_ARM[s]);
    const [elbow, wrist] = bend(shoulder, p["hand" + s], ARM, FORE, p["out" + s]);
    const upper = unit(sub(elbow, shoulder)), arm = times(between(rest, upper), chest);
    set("arm" + s, arm, JOINT["shoulder" + s], shoulder);
    set("fore" + s, times(between(upper, unit(sub(wrist, elbow))), arm), JOINT["elbow" + s], elbow); // turned from the upper arm, so a sleeve never twists
    const point = unit(p["point" + s]);
    set("hand" + s, times(around(point, p.twist[s === "L" ? 0 : 1]), times(between(rest, point), chest)), JOINT["wrist" + s], wrist);
    const hip = from(hips, JOINT["hip" + s], JOINT.hips, at), foot = add(add(JOINT["ankle" + s], p["foot" + s]), [0, p.root[1], p.root[2]]);
    const [knee, ankle] = bend(hip, move(heading, foot), THIGH, SHIN, move(heading, [0, 0.1, 1]));
    set("thigh" + s, times(between(move(hips, LEG[s][0]), unit(sub(knee, hip))), hips), JOINT["hip" + s], hip);
    set("shin" + s, times(between(move(heading, LEG[s][1]), unit(sub(ankle, knee))), heading), JOINT["knee" + s], knee);
    set("foot" + s, times(heading, turn(0, p.toes[s === "L" ? 0 : 1], 0)), JOINT["ankle" + s], ankle);
  }
  return out;
}

/** Where a thing in someone's hands is, as three rows of four numbers. `size` goes to 0 when it's put away. */
export function place(p, thing) {
  const row = (m, [x, y, z], size) => [m[0] * size, m[1] * size, m[2] * size, x, m[3] * size, m[4] * size, m[5] * size, y, m[6] * size, m[7] * size, m[8] * size, z];
  const grip = (d) => add(p.handR, unit(p.pointR).map((v) => v * d));
  if (thing === "laptop") return row(turn(0, 0, 0), [0, DESK, 0.15], p.laptop);
  if (thing === "book") return row(turn(...p.bookTurn), p.bookAt, p.book);
  if (thing === "mug") return row(turn(2.6, clamp((p.handR[1] - 1.2) * 4.5) * 0.9, 0), add(grip(0.075), [-0.028, 0.022, 0.018]), p.mug);
  return row(turn(0, 0.05, 0.35), add(grip(0.07), [-0.09, 0.085, 0.03]), p.lens);
}
