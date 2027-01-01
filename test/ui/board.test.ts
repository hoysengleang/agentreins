// The board's rules, and the demo that shows them off. No browser needed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cardsOf, repeating, seatsFor, worry } from "../../ui/board/columns.js";
import { way } from "../../ui/board/lines.js";
import { mouseAt, tap } from "../../ui/board/pointers.js";
import { LEAN, spring, trip } from "../../ui/board/trip.js";
import { DemoOffice } from "../../ui/demo.js";

const agent = (agent_id: string, status: string, extra: object = {}): any => ({ agent_id, status, started: 0, last_seen: 100, tool_calls: 1, limits: null, ...extra });
const team = (session_id: string, agents: any[], started = 0): any => ({ session_id, started, agents });
const keys = (cards: any[]) => cards.map((c) => c.key);
const limit = (used: number) => ({ limits: { usd: null, minutes: null, calls: 10 }, use: { usd: 0, minutes: 0, calls: used } });

test("each agent is in the column that fits its day", () => {
  const out = cardsOf([team("s", [
    agent("main", "running"), agent("busy", "running", limit(7)), agent("near", "running", limit(8)), agent("silent", "quiet"),
    agent("asks", "waiting", limit(9)), agent("idle", "idle"), agent("done", "done", limit(10)), agent("off", "stopped"),
  ])], [], 700);
  assert.deepEqual(keys(out.working), ["s:main", "s:busy"]);
  assert.deepEqual(out.look.map((c) => [c.key, c.why]), [["s:near", "80% of its limit used"], ["s:silent", "No news for 10 min"]]);
  assert.deepEqual(keys(out.needs), ["s:asks"], "a question comes before any other worry");
  assert.deepEqual(keys(out.done).sort(), ["s:done", "s:idle", "s:off"]);
});

test("cards keep their place while people work, the longest wait comes first, and the latest finish", () => {
  const out = cardsOf([
    team("late", [agent("main", "running")], 50),
    team("early", [agent("b", "running", { started: 2, last_seen: 999 }), agent("main", "running", { started: 1 }), agent("w1", "waiting", { last_seen: 90 }), agent("d1", "done", { last_seen: 10 })], 5),
    team("mid", [agent("w2", "waiting", { last_seen: 80 }), agent("d2", "done", { last_seen: 20 })], 20),
  ], [], 100);
  assert.deepEqual(keys(out.working), ["early:main", "early:b", "late:main"]);
  assert.deepEqual(keys(out.needs), ["mid:w2", "early:w1"]);
  assert.deepEqual(keys(out.done), ["mid:d2", "early:d1"]);
});

test("a repeated call is worth a look until the agent moves on", () => {
  const e = (tool: string, summary: string, extra: object = {}): any => ({ type: "tool_call", session_id: "s", agent_id: "a", tool, summary, ...extra });
  const warned = e("Bash", "npm test", { decision: "advise", reason: "Same call 4 times" });
  const after = (...later: any[]) => repeating([warned, ...later].reverse()).get("s:a") ?? null; // the page gets the newest first
  assert.equal(after(), "Same call 4 times");
  assert.equal(after(e("Bash", "npm test")), "Same call 4 times");
  assert.equal(after(e("Read", "a.ts")), "Same call 4 times", "one look around isn't moving on");
  assert.equal(after(e("Read", "a.ts"), e("Bash", "npm test"), e("Read", "b.ts")), "Same call 4 times");
  assert.equal(after(e("Read", "a.ts"), e("Read", "b.ts")), null);
  assert.equal(after(e("Edit", "a.ts")), null);
  assert.equal(after({ ...e("Bash", "npm test"), type: "approval", decision: "allow" }), null, "you said carry on");
  assert.equal(after({ ...e("Bash", "npm test"), type: "approval", decision: "deny" }), "Same call 4 times");
  assert.equal(repeating([{ ...e("Edit", "a.ts"), agent_id: "b" }, warned]).get("s:a"), "Same call 4 times", "a teammate's edit doesn't count");
  assert.equal(worry(agent("a", "done"), "Same call 4 times", 0), null, "nothing to worry about once it's finished");
});

test("everyone keeps their seat when someone comes or goes", () => {
  const first = seatsFor([], ["a", "b", "c", "d", "e"], 2);
  assert.deepEqual(first, [["a", "c", "e"], ["b", "d"]]);
  assert.deepEqual(seatsFor(first, ["b", "c", "d", "e"], 2), [["c", "e"], ["b", "d"]], "only those below move up");
  assert.deepEqual(seatsFor(first, ["a", "b", "c", "d", "e", "new"], 2), [["a", "c", "e"], ["b", "d", "new"]]);
  assert.deepEqual(seatsFor(first, ["a", "c", "e"], 2), [["a", "c"], ["e"]], "the last one fills an empty stack");
  assert.deepEqual(seatsFor(first, ["a", "b", "c", "d", "e"], 1).flat().sort(), ["a", "b", "c", "d", "e"], "nobody is lost in a narrower window");
  assert.deepEqual(seatsFor([], [], 3), [[], [], []]);
});

test("a card leaves from where it was, lands where it belongs, and never jumps on the way", () => {
  for (const [dx, dy] of [[-900, 40], [320, -300], [12, 500], [0, 0]]) {
    const { frames, ms } = trip(dx, dy), far = Math.hypot(dx, dy);
    assert.deepEqual([frames[0].offset, frames[0].x, frames[0].y, frames.at(-1)!.offset, frames.at(-1)!.transform], [0, dx, dy, 1, "none"]);
    assert.ok(ms >= 700 && ms <= 1400, `${ms} ms for ${far} pixels`);
    for (let i = 1; i < frames.length; i++) {
      const a = frames[i - 1], b = frames[i];
      assert.ok(b.offset > a.offset && Math.abs(b.x) <= Math.abs(a.x) + 1e-9, "always closer");
      assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < far * 0.055 + 9, `a jump at frame ${i} of ${frames.length}`);
      assert.ok(Math.abs(b.tilt) <= LEAN && Math.abs(b.tilt - a.tilt) < 3, "it swings, it doesn't snap");
    }
  }
  assert.equal(trip(300, 0, { speed: 2 }).ms * 2, trip(300, 0).ms);
  const steps = spring(0.5).slice(7, -1).split(", ").map(Number);
  assert.ok(steps[0] === 0 && steps.at(-1) === 1 && Math.max(...steps) > 1.01, "a spring goes past the end and comes back");
});

test("a line runs beside the cards, not through them", () => {
  const box = (left: number, y: number) => ({ left, right: left + 200, y, low: y + 70 }), nums = (d: string) => d.match(/-?[\d.]+/g)!.map(Number);
  const below = nums(way(box(100, 100), box(100, 400))), beside = nums(way(box(100, 100), box(310, 220))), far = nums(way(box(100, 100), box(800, 300)));
  assert.deepEqual([below.slice(0, 2), below.slice(-2)], [[100, 100], [100, 400]]);
  assert.ok(below.filter((_, i) => i % 2 === 0).every((x) => x <= 100), "around the left");
  assert.deepEqual([beside.slice(0, 2), beside.slice(-2)], [[300, 100], [310, 220]]);
  assert.ok(beside.filter((_, i) => i % 2 === 0).every((x) => x >= 300 && x <= 310), "through the gap");
  assert.deepEqual([far.slice(0, 2), far.slice(-2)], [[300, 100], [800, 300]]);
  assert.ok(far.includes(170), "and below its own row to a column further off");
  assert.deepEqual(nums(way(box(800, 300), box(100, 300))).slice(0, 2), [800, 300], "to the left it leaves on the left");
});

test("the demo has a card for every column, and its sub-agents finish and are replaced", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const demo: any = new DemoOffice(() => {});
  try {
    const shop = async () => (await demo.request("/api/project?name=demo-shop&events=300")) as any;
    const before = await shop(), cols: any = cardsOf(before.sessions, before.events, before.now);
    for (const id of ["working", "look", "needs", "done"]) assert.ok(cols[id].length, `${id} is empty`);
    for (const s of before.sessions) for (const a of s.agents) if (a.agent_id !== "main") assert.ok(a.task, `${a.agent_id} has no task`);

    const [key, w] = [...demo.workers].find(([k]: any) => k.endsWith(":d00d0004"))!, had = before.sessions.flatMap((s: any) => s.agents).length;
    demo.finish(key, w);
    assert.equal(demo.agent(w.sid, w.aid).status, "done");
    t.mock.timers.tick(17000);
    const agents = (await shop()).sessions.flatMap((s: any) => s.agents);
    assert.equal(agents.length, had + 1);
    assert.equal(agents.filter((a: any) => a.status === "running" && a.task).some((a: any) => !before.sessions.flatMap((s: any) => s.agents).some((b: any) => b.agent_id === a.agent_id)), true);
  } finally { demo.close(); }
});

test("an agent's arrow taps left of the Stop button, without its name, and not while it's away at another card", () => {
  const moves: { what: string; frames: any[] }[] = [], record = (what: string) => (frames: any[]) => { moves.push({ what, frames }); return {}; };
  const card = { parentElement: { children: [] }, animate() {}, getBoundingClientRect: () => ({ left: 0, top: 0, right: 234, bottom: 120, width: 234 }), querySelector: (what: string) => (what === ".card-stop" ? { offsetLeft: 157 } : null) };
  const hand = (busy: string[]) => ({ parentElement: card, offsetLeft: 8, offsetTop: 111, classList: { contains: () => false, remove() {} }, getAnimations: () => busy.map((id) => ({ id })), querySelector: (what: string) => ({ animate: record(what) }), animate: record("arrow") });
  Object.assign(globalThis, { document: { createRange: () => ({ selectNodeContents() {}, getBoundingClientRect: () => ({ right: 230, top: 70, height: 14 }) }) } }); // a line as wide as the card
  tap(hand([]) as any, {} as any);
  const along = moves.filter((m) => m.what === "arrow").flatMap((m) => m.frames).map((f) => parseFloat(f.translate) || 0);
  assert.ok(Math.max(...along) > 60 && 8 + Math.max(...along) + 25 <= 157, `it goes ${Math.max(...along)} px to the right`);
  assert.match(moves.filter((m) => m.what === ".tag").at(-1)!.frames[1].transform, /scale\(0\)/);
  moves.length = 0;
  tap(hand(["out"]) as any, {} as any);
  assert.deepEqual(moves, []);
});

test("there's only one pointer near yours: an agent's arrow hides while you're at its card", () => {
  const card = (left: number) => ({ getBoundingClientRect: () => ({ left, top: 100, right: left + 200, bottom: 220 }) });
  const hands = [card(0), card(210), card(600)].map((parentElement) => { const names = new Set<string>(); return { parentElement, names, classList: { toggle: (name: string, on: boolean) => { if (on) names.add(name); else names.delete(name); } } }; });
  Object.assign(globalThis, { document: { querySelectorAll: () => hands }, requestAnimationFrame: (draw: () => void) => { draw(); return 0; } });
  const hidden = (at: { x: number; y: number } | null) => { mouseAt(at); return hands.map((x) => x.names.has("shy")); };
  assert.deepEqual(hidden(null), [false, false, false]);
  assert.deepEqual(hidden({ x: 20, y: 150 }), [true, false, false], "on a card");
  assert.deepEqual(hidden({ x: 205, y: 150 }), [true, true, false], "between two cards");
  assert.deepEqual(hidden({ x: 700, y: 270 }), [false, false, true], "just below one, where its arrow hangs");
  assert.deepEqual(hidden({ x: 700, y: 400 }), [false, false, false]);
  assert.deepEqual(hidden(null), [false, false, false], "and all are back when yours leaves the board");
});
