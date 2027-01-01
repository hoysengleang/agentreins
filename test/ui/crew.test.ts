// The people on the board: their joints stay together, they move without jumps, and their shapes are whole.
import { test } from "node:test";
import assert from "node:assert/strict";
import { ARM, BONES, FORE, JOINT, PARTS, build } from "../../ui/crew/body.js";
import { HABIT, blend, habit, skeleton } from "../../ui/crew/pose.js";

const joints: any = JOINT, HABITS = [...new Set([...Object.values(HABIT), "cheer", "scratch", "stress", "carry"])];
/** Where the joint `at` ends up when it moves along with `bone`. */
const seen = (m: Float32Array, bone: string, at: string) => { const i = BONES.indexOf(bone) * 12, [x, y, z] = joints[at]; return [0, 4, 8].map((r) => m[i + r] * x + m[i + r + 1] * y + m[i + r + 2] * z + m[i + r + 3]); };
const apart = (a: number[], b: number[]) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test("whatever someone does, their arms and legs stay on", () => {
  const m = new Float32Array(BONES.length * 12);
  for (const name of HABITS) for (let t = 0; t < 12; t += 0.23) {
    skeleton(habit(name, t, 2.1, {}), m);
    assert.ok(m.every(Number.isFinite), `${name} at ${t}`);
    const same = (a: string, b: string, at: string) => assert.ok(apart(seen(m, a, at), seen(m, b, at)) < 1e-3, `${name}: ${at} comes apart at ${t.toFixed(2)} s`);
    same("chest", "head", "neck"); same("hips", "chest", "waist");
    for (const s of ["L", "R"]) {
      same("chest", "arm" + s, "shoulder" + s); same("arm" + s, "fore" + s, "elbow" + s); same("fore" + s, "hand" + s, "wrist" + s);
      same("hips", "thigh" + s, "hip" + s); same("thigh" + s, "shin" + s, "knee" + s); same("shin" + s, "foot" + s, "ankle" + s);
      assert.ok(apart(seen(m, "arm" + s, "shoulder" + s), seen(m, "hand" + s, "wrist" + s)) <= ARM + FORE + 1e-4, `${name}: a stretched arm`);
    }
  }
});

test("nobody jumps: not while they work, and not when they start something else", () => {
  const m = new Float32Array(BONES.length * 12), n = m.slice(), arms = BONES.slice(0, BONES.indexOf("thighL"));
  for (const name of HABITS) for (let t = 0; t < 16; t += 1 / 60) {
    const a = habit(name, t, 1.3, {}), b = habit(name, t + 1 / 60, 1.3, {});
    skeleton(a, m); skeleton(b, n);
    for (const bone of arms) { const i = BONES.indexOf(bone) * 12; assert.ok([0, 1, 2].every((c) => Math.hypot(...[0, 4, 8].map((r) => m[i + r + c] - n[i + r + c])) < 0.16), `${name}: ${bone} spins at ${t.toFixed(2)} s`); }
    for (const hand of ["handL", "handR"]) assert.ok(apart(a[hand], b[hand]) < 0.035, `${name}: ${hand} at ${t.toFixed(2)} s`);
    assert.ok(apart(a.head, b.head) < 0.07, `${name}: head at ${t.toFixed(2)} s`);
  }
  const a = habit("type", 1, 0, {}), b = habit("wave", 1, 0, {}), half = blend(a, b, 0.5);
  assert.deepEqual(blend(a, b, 0), a);
  assert.deepEqual(blend(a, b, 1), b);
  assert.ok(Math.abs(half.handR[1] - (a.handR[1] + b.handR[1]) / 2) < 1e-9);
});

test("every shape is whole, and each point of it belongs to a joint", () => {
  for (const name of Object.keys(PARTS)) {
    const m = build(name), n = m.pos.length / 3, sides = new Map<string, number>();
    assert.ok(n > 40 && n < 65536 && m.count === m.index.length && m.count % 3 === 0, name);
    assert.ok(m.index.every((i) => i < n), `${name}: a corner that isn't there`);
    for (let i = 0; i < n; i++) {
      assert.equal(m.weights[i * 4] + m.weights[i * 4 + 1] + m.weights[i * 4 + 2] + m.weights[i * 4 + 3], 255, `${name}: point ${i}`);
      assert.ok(Math.abs(Math.hypot(m.normal[i * 3], m.normal[i * 3 + 1], m.normal[i * 3 + 2]) - 1) < 1e-3, `${name}: normal ${i}`);
    }
    if (["laptop", "book"].includes(name)) continue; // boxes: six sides that only touch
    for (let i = 0; i < m.count; i += 3) for (const [a, b] of [[0, 1], [1, 2], [2, 0]]) { const [p, q] = [m.index[i + a], m.index[i + b]], key = Math.min(p, q) + "-" + Math.max(p, q); sides.set(key, (sides.get(key) ?? 0) + (p < q ? 1 : -1)); }
    const holes = [...sides].filter(([, v]) => v !== 0).map(([key]) => m.pos[Number(key.split("-")[0]) * 3 + 1]);
    assert.ok(holes.every((y) => name === "head" && y < 1.26), `${name} has a hole`); // only the neck, inside the collar
  }
});
