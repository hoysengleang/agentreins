// The body everyone shares, standing with its arms a little out: its shapes, its joints, and which joint moves what.
// Metres; x to our right, y up, z towards us. Colors, faces and fuzz are painted on in draw.js.
import { both, clamp, ease, egg, join, limb, melt, mesh, mirror, mix, ring, slab } from "./shape.js";

export const BONES = ["hips", "chest", "head", "armL", "foreL", "handL", "armR", "foreR", "handR", "thighL", "shinL", "footL", "thighR", "shinR", "footR", "prop"];
const B = Object.fromEntries(BONES.map((name, i) => [name, i]));

const down = [0.616, -0.788]; // the way the arms hang while the body is built
export const ARM = 0.235, FORE = 0.215, THIGH = 0.375, SHIN = 0.38;
/** Where each joint is before anyone moves. "R" is on our right. */
export const JOINT = { hips: [0, 0.86, 0], waist: [0, 1.0, 0], neck: [0, 1.37, -0.012] };
for (const [side, s] of [["L", -1], ["R", 1]]) {
  JOINT["shoulder" + side] = [s * 0.176, 1.25, -0.005];
  JOINT["elbow" + side] = [s * (0.176 + down[0] * ARM), 1.25 + down[1] * ARM, -0.005];
  JOINT["wrist" + side] = [s * (0.176 + down[0] * (ARM + FORE)), 1.25 + down[1] * (ARM + FORE), -0.005];
  JOINT["hip" + side] = [s * 0.078, 0.84, 0];
  JOINT["knee" + side] = [s * 0.086, 0.465, 0.004];
  JOINT["ankle" + side] = [s * 0.088, 0.085, -0.008];
}
export const REST_ARM = { L: [-down[0], down[1], 0], R: [down[0], down[1], 0] };

const all = (k, ...shapes) => (x, y, z) => { let d = shapes[0](x, y, z); for (let i = 1; i < shapes.length; i++) d = melt(d, shapes[i](x, y, z), k); return d; };
/** Both halves of a shape that is drawn for our right side only. */
const twice = (f) => (x, y, z) => f(Math.abs(x), y, z);
const along = (from, t, dx = 0, dy = 0, dz = 0) => [from[0] + down[0] * t + dx, from[1] + down[1] * t + dy, from[2] + dz];

// ---------- the shapes ----------

const skull = egg(0, 1.568, -0.004, 0.139, 0.15, 0.147), jaw = egg(0, 1.497, 0.024, 0.11, 0.102, 0.112), cheek = twice(egg(0.055, 1.503, 0.078, 0.052, 0.046, 0.046));
const nose = egg(0, 1.529, 0.148, 0.019, 0.019, 0.024), ear = twice(egg(0.139, 1.534, -0.008, 0.019, 0.035, 0.028));
const neck = limb([0, 1.28, -0.012], [0, 1.45, -0.004], 0.058, 0.055);
const face = (x, y, z) => melt(melt(melt(melt(skull(x, y, z), jaw(x, y, z), 0.07), cheek(x, y, z), 0.05), nose(x, y, z), 0.022), ear(x, y, z), 0.014);
const head = (x, y, z) => melt(face(x, y, z), neck(x, y, z), 0.035);

const S = JOINT.shoulderR, EL = JOINT.elbowR, W = JOINT.wristR;
const sleeve = all(0.03, limb(S, EL, 0.063, 0.054), limb(EL, W, 0.055, 0.044), limb(along(W, -0.026), along(W, 0.004), 0.0475, 0.0455));
const trunk = all(0.09, egg(0, 0.965, 0, 0.152, 0.17, 0.112), egg(0, 1.16, -0.002, 0.166, 0.17, 0.12), limb([-0.125, 1.262, -0.008], [0.125, 1.262, -0.008], 0.068, 0.068));
const collar = ring(0, 1.322, -0.01, 0.064, 0.0235, 1.02);
/** Straight at the bottom, but the sleeves hang past it. */
const top = (hem, soft) => (x, y, z) => melt(both(trunk(x, y, z), hem - y, soft), sleeve(Math.abs(x), y, z), 0.05);
const jacket = top(0.81, 0.012), jumper = ((f) => (x, y, z) => melt(f(x, y, z), collar(x, y, z), 0.022))(top(0.835, 0.02));

/** A point of the hand: so far from the wrist, so far to the side of the thumb. */
const palmAt = (far, side, z = 0) => [W[0] + down[0] * far + down[1] * side, W[1] + down[1] * far - down[0] * side, W[2] + z];
const hand = all(0.011,
  all(0.02, limb(palmAt(0.012, 0.004), palmAt(0.062, 0.012), 0.024, 0.0215, 0.72), limb(palmAt(0.012, -0.004), palmAt(0.058, -0.013), 0.024, 0.0205, 0.72)),
  ...[[0.026, 0.108, 0.032], [0.0095, 0.116, 0.0115], [-0.0075, 0.112, -0.0095], [-0.0235, 0.1, -0.03]].map(([from, far, to]) => limb(palmAt(0.062, from), palmAt(far, to, 0.004), 0.0102, 0.0088)),
  limb(palmAt(0.02, 0.018, 0.004), palmAt(0.064, 0.052, 0.012), 0.0135, 0.0102));

const legs = twice(all(0.03, limb([0.078, 0.82, 0], [0.086, 0.465, 0.004], 0.083, 0.061), limb([0.086, 0.465, 0.004], [0.088, 0.1, -0.008], 0.06, 0.05)));
const trousers = (x, y, z) => both(melt(legs(x, y, z), egg(0, 0.87, 0, 0.148, 0.095, 0.11)(x, y, z), 0.05), 0.072 - y, 0.01);
const shoe = twice(all(0.03, limb([0.088, 0.055, -0.03], [0.096, 0.042, 0.1], 0.047, 0.043), limb([0.088, 0.06, -0.012], [0.088, 0.115, -0.012], 0.038, 0.037)));
const shoes = (x, y, z) => both(shoe(x, y, z), 0.004 - y, 0.012);

/** Hair stops at a line: low at the back, over the ears, and across the forehead at `front(x)`. */
const cut = (f, front, soft = 0.022) => (x, y, z) => both(f(x, y, z), mix(1.45, front(x), ease(-0.07, 0.1, z)) - y, soft);
const cap = egg(0, 1.6, -0.016, 0.158, 0.145, 0.165);
const swept = all(0.045, limb([-0.098, 1.652, 0.082], [0.03, 1.703, 0.114], 0.026, 0.037), limb([0.03, 1.703, 0.114], [0.122, 1.665, 0.062], 0.037, 0.022), egg(0.025, 1.734, 0.03, 0.098, 0.044, 0.095));
const HAIR = {
  short: (x, y, z) => melt(cut(cap, (v) => 1.634 + v * 0.24)(x, y, z), swept(x, y, z), 0.045),
  // parted in the middle, behind the shoulders and down both sides
  long: (x, y, z) => melt(melt(cut(egg(0, 1.6, -0.022, 0.156, 0.142, 0.162), (v) => 1.69 - Math.abs(v) * 0.7)(x, y, z), egg(0, 1.42, -0.088, 0.138, 0.21, 0.066)(x, y, z), 0.05),
    twice(all(0.035, limb([0.012, 1.722, 0.062], [0.108, 1.648, 0.082], 0.021, 0.025), limb([0.108, 1.648, 0.082], [0.15, 1.52, 0.032], 0.027, 0.027), limb([0.15, 1.52, 0.032], [0.136, 1.29, 0.036], 0.028, 0.021)))(x, y, z), 0.022),
  bun: (x, y, z) => melt(cut(egg(0, 1.594, -0.016, 0.149, 0.14, 0.159), (v) => 1.664 - v * v * 3.4)(x, y, z), egg(0.006, 1.772, -0.045, 0.062, 0.056, 0.062)(x, y, z), 0.026),
  cap: (x, y, z) => both(cut(egg(0, 1.575, -0.022, 0.15, 0.13, 0.158), () => 1.64)(x, y, z), y - 1.64, 0.02),
};
const crown = (x, y, z) => melt(both(egg(0, 1.624, -0.014, 0.159, 0.13, 0.168)(x, y, z), 1.632 - y - (z < 0 ? z * 0.18 : 0), 0.012), egg(0, 1.754, -0.016, 0.014, 0.01, 0.014)(x, y, z), 0.01);
const brim = (x, y, z) => egg(0, 1.648 - (z - 0.15) * 0.06 - x * x * 1.1, 0.158, 0.116, 0.0135, 0.104)(x, y, z);
const hat = (x, y, z) => melt(crown(x, y, z), brim(x, y, z), 0.012);

/** Everything that can throw a soft shade on something else. */
const near = (x, y, z) => Math.min(head(x, y, z), trunk(x, y, z), sleeve(Math.abs(x), y, z), legs(x, y, z), collar(x, y, z), cap(x, y, z));

// ---------- which joint moves what ----------

const pair = (a, b, t) => [[a, 1 - t], [b, t]];
const headBones = (x, y) => pair(B.chest, B.head, ease(1.33, 1.42, y));
const armAt = (x, y) => (Math.abs(x) - S[0]) * down[0] + (y - S[1]) * down[1]; // how far down the arm, from the shoulder
function topBones(x, y, z) {
  const s = x < 0 ? "L" : "R", t = armAt(x, y), out = sleeve(Math.abs(x), y, z) - trunk(x, y, z);
  const arm = ease(-0.045, 0.055, t) * ease(0.05, -0.03, out), fore = ease(ARM - 0.045, ARM + 0.045, t), low = ease(1.08, 0.92, y);
  return [[B["arm" + s], arm * (1 - fore)], [B["fore" + s], arm * fore], [B.chest, (1 - arm) * (1 - low)], [B.hips, (1 - arm) * low]];
}
function legBones(x, y) {
  const s = x < 0 ? "L" : "R", thigh = ease(0.86, 0.75, y), shin = ease(0.51, 0.42, y);
  return [[B.hips, 1 - thigh], [B["thigh" + s], thigh * (1 - shin)], [B["shin" + s], thigh * shin]];
}
const only = (name) => () => [[B[name], 1]];

// ---------- things to hold; each is built around the middle of the desk edge ----------

const lean = (deg, px, py, pz) => { const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180); return ([x, y, z]) => [x + px, y * c - z * s + py, y * s + z * c + pz]; };
const laptop = () => join(slab(0, 0.008, 0, 0.33, 0.014, 0.22, 0.006), slab(0, 0.115, 0, 0.33, 0.22, 0.011, 0.0052, lean(14, 0, 0.012, 0.108)));
const book = () => join(slab(-0.082, 0, 0, 0.16, 0.225, 0.016, 0.006, (p) => turnY(p, 0.3)), slab(0.082, 0, 0, 0.16, 0.225, 0.016, 0.006, (p) => turnY(p, -0.3)));
const turnY = ([x, y, z], a) => [x * Math.cos(a) + z * Math.sin(a), y, -x * Math.sin(a) + z * Math.cos(a)];
const mug = (x, y, z) => {
  const r = Math.hypot(x, z), cup = Math.max(r - 0.036, Math.abs(y) - 0.044), hollow = Math.max(r - 0.0295, -(y + 0.034)), handle = Math.hypot(Math.hypot(x - 0.041, y) - 0.022, z) - 0.0062;
  return melt(Math.max(cup, -hollow), handle, 0.006);
};
const lens = (x, y, z) => Math.min(Math.hypot(Math.hypot(x, y) - 0.062, z) - 0.0085, limb([0.047, -0.047, 0], [0.118, -0.118, 0], 0.0085, 0.013)(x, y, z));

const pairOf = (m) => join(m, mirror(m));
const HEAD_BOX = [-0.24, 1.18, -0.24, 0.24, 1.9, 0.24];
/**
 * The parts, each built when it's needed: `make` gives triangles, `bones` the joints that move a point, `paint` says how
 * draw.js colors it, and `fuzz` how long its wool or hair is, in metres.
 */
export const PARTS = {
  head: { paint: "skin", make: () => mesh(head, [-0.19, 1.24, -0.19, 0.19, 1.75, 0.2], 0.0155), bones: headBones },
  hands: { paint: "skin", make: () => pairOf(mesh(hand, [0.39, 0.76, -0.05, 0.57, 0.93, 0.05], 0.008)), bones: (x) => [[x < 0 ? B.handL : B.handR, 1]] },
  jumper: { paint: "wool", fuzz: 0.015, make: () => mesh(jumper, [-0.55, 0.78, -0.18, 0.55, 1.39, 0.18], 0.021), bones: topBones },
  jacket: { paint: "suit", make: () => mesh(jacket, [-0.55, 0.76, -0.18, 0.55, 1.39, 0.18], 0.021), bones: topBones },
  trousers: { paint: "cloth", make: () => mesh(trousers, [-0.2, 0.04, -0.16, 0.2, 1.0, 0.16], 0.024), bones: legBones },
  shoes: { paint: "shoe", make: () => pairOf(mesh(shoes, [0.02, -0.02, -0.11, 0.18, 0.18, 0.18], 0.0165)), bones: (x) => [[x < 0 ? B.footL : B.footR, 1]] },
  short: { paint: "hair", fuzz: 0.02, make: () => mesh(HAIR.short, HEAD_BOX, 0.018), bones: only("head") },
  long: { paint: "hair", fuzz: 0.014, make: () => mesh(HAIR.long, HEAD_BOX, 0.018), bones: (x, y) => pair(B.chest, B.head, ease(1.22, 1.46, y)) },
  bun: { paint: "hair", fuzz: 0.0095, make: () => mesh(HAIR.bun, HEAD_BOX, 0.0165), bones: only("head") },
  cap: { paint: "hair", fuzz: 0.015, make: () => mesh(HAIR.cap, HEAD_BOX, 0.018), bones: only("head") },
  hat: { paint: "cloth", make: () => mesh(hat, [-0.2, 1.56, -0.22, 0.2, 1.81, 0.3], 0.0115), bones: only("head") },
  laptop: { paint: "laptop", make: laptop, bones: only("prop") },
  book: { paint: "book", make: book, bones: only("prop") },
  mug: { paint: "mug", make: () => mesh(mug, [-0.06, -0.06, -0.05, 0.08, 0.06, 0.05], 0.0085), bones: only("prop") },
  lens: { paint: "lens", make: () => mesh(lens, [-0.09, -0.15, -0.03, 0.15, 0.09, 0.03], 0.0085), bones: only("prop") },
};

/** One part, ready for the graphics card: each point with its joints, their weights, and how much light reaches it. */
export function build(name) {
  const { make, bones, paint } = PARTS[name], { pos, normal, index } = make(), n = pos.length / 3, prop = !["skin", "wool", "suit", "cloth", "shoe", "hair"].includes(paint);
  const joints = new Uint8Array(n * 4), weights = new Uint8Array(n * 4), open = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const [x, y, z] = [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]], [nx, ny, nz] = [normal[i * 3], normal[i * 3 + 1], normal[i * 3 + 2]];
    const w = bones(x, y, z), sum = w.reduce((t, [, v]) => t + v, 0) || 1;
    let left = 255;
    w.forEach(([bone, v], j) => { joints[i * 4 + j] = bone; const part = j === w.length - 1 ? left : Math.min(left, Math.round((v / sum) * 255)); weights[i * 4 + j] = part; left -= part; });
    let shut = 0; // something close by, straight out from here, keeps the light away
    if (!prop) for (const [far, much] of [[0.025, 0.9], [0.06, 0.55], [0.13, 0.35]]) shut += much * clamp((far - near(x + nx * far, y + ny * far, z + nz * far)) / far);
    open[i] = Math.round(255 * clamp(1 - shut * 0.62, 0.12, 1));
  }
  return { pos: new Float32Array(pos), normal: new Float32Array(normal), index: new Uint16Array(index), joints, weights, open, count: index.length };
}
