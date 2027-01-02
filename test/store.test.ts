import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { chmodSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { Store } from "../src/store.js";
import type { AgentEvent, EventType } from "../src/events/normalize.js";
import { tempDir } from "./helpers.js";

let ts = 1_000;
function ev(type: EventType, extra: Partial<AgentEvent> = {}): AgentEvent {
  return { v: 0, ts: Date.now() / 1000 + ts++, source: "claude-code", project: "shop", session_id: "s1", agent_id: "main", type, ...extra };
}
const cost = (session_id: string, cost_usd: number, agent_id = "main") => ({
  session_id, agent_id, model: "claude-sonnet-5", cost_usd, input_tokens: 10, output_tokens: 2, cache_read_tokens: 1, cache_creation_tokens: 0,
});
const agent = (s: Store, agent_id = "main", session_id = "s1", now?: number) =>
  s.project("shop", 300, 0, now).sessions.find((x) => x.session_id === session_id)!.agents.find((a) => a.agent_id === agent_id)!;

test("recording events keeps session and agent rows up to date", () => {
  const s = new Store(":memory:");
  s.record(ev("prompt", { summary: "fix the cart" }), "/home/a/shop");
  s.record(ev("tool_call", { tool: "Bash", summary: "npm test" }), "/home/a/shop");
  s.record(ev("tool_call", { tool: "Read", summary: "src/cart.ts" }), "/home/a/shop");

  assert.equal(s.projectDir("shop"), "/home/a/shop");
  assert.equal(s.projectDir("nope"), null);
  const a = agent(s);
  assert.equal(a.status, "running");
  assert.equal(a.tool_calls, 2);
  assert.equal(a.last_tool, "Read");
  assert.equal(a.last_summary, "src/cart.ts");
  assert.equal(s.project("shop").events.length, 3);
  assert.deepEqual(s.projects().map((p) => [p.project, p.sessions, p.running_agents]), [["shop", 1, 1]]);
});

test("agent status follows its events", () => {
  const s = new Store(":memory:");
  s.record(ev("agent_start", { agent_id: "a1", agent_type: "tester" }), null);
  assert.equal(agent(s, "a1").status, "running");
  assert.equal(agent(s, "a1").agent_type, "tester");
  s.record(ev("permission", { agent_id: "a1", tool: "Bash" }), null);
  assert.equal(agent(s, "a1").status, "waiting");
  assert.equal(s.projects()[0].waiting_agents, 1);
  assert.equal(s.dismissWaiting("s1", "a1"), true);
  assert.equal(agent(s, "a1").status, "running");
  assert.equal(s.dismissWaiting("s1", "a1"), false);
  s.record(ev("agent_stop", { agent_id: "a1" }), null);
  assert.equal(agent(s, "a1").status, "done");
  s.record(ev("stop"), null);
  assert.equal(agent(s).status, "idle");
});

test("a result that arrives after a sub-agent finished doesn't wake it up", () => {
  const s = new Store(":memory:"), who = { agent_id: "a1", agent_type: "general-purpose" };
  s.record(ev("agent_start", { ...who, ts: 1_000 }), null);
  s.record(ev("tool_call", { ...who, ts: 1_060, tool: "SubagentHandback" }), null);
  s.record(ev("agent_stop", { ...who, ts: 1_120 }), null);
  for (const [type, ts] of [["tool_result", 1_121], ["tool_error", 1_500]] as const) {
    s.record(ev(type, { ...who, ts, tool: "SubagentHandback" }), null);
    assert.equal(agent(s, "a1").status, "done", type);
    assert.equal(agent(s, "a1").use.minutes, 2, "its clock stays stopped");
  }
  assert.equal(s.projects()[0].running_agents, 0);

  // sent back to work: that does wake it, and the time in between isn't counted
  s.record(ev("tool_call", { ...who, ts: 2_000, tool: "Read" }), null);
  assert.equal(agent(s, "a1", "s1", 2_001).status, "running");
  s.record(ev("agent_stop", { ...who, ts: 2_060 }), null);
  assert.equal(agent(s, "a1").use.minutes, 3);
});

// ---------- a sub-agent that goes silent ----------

const MIN = 60, who = { agent_id: "a1", agent_type: "Explore" };
/** A sub-agent that has worked for one minute; its last step is over. */
function silent(): Store {
  const s = new Store(":memory:");
  s.record(ev("prompt", { ts: 0 }), null);
  s.record(ev("agent_start", { ...who, ts: 0 }), null);
  s.record(ev("tool_call", { ...who, ts: 30, tool: "Read" }), null);
  s.record(ev("tool_result", { ...who, ts: MIN, tool: "Read" }), null);
  return s;
}
const at = (s: Store, now: number, id = "a1") => { const a = agent(s, id, "s1", now); return [a.status, a.use.minutes]; };

test("a sub-agent whose finish never arrives has no news, and its clock stands still", () => {
  const s = silent(); // SubagentStop is lost
  assert.deepEqual(at(s, 11 * MIN), ["running", 11], "ten quiet minutes are still work");
  assert.deepEqual(at(s, 11 * MIN + 1), ["quiet", 11]);
  assert.deepEqual(at(s, 24 * 60 * MIN), ["quiet", 11], "a day later");
  assert.equal(s.projects(11 * MIN)[0].running_agents, 2);
  assert.equal(s.projects(24 * 60 * MIN)[0].running_agents, 1, "only the lead");

  s.record(ev("agent_stop", { ...who, ts: 60 * MIN }), null); // the finish was only very late
  assert.deepEqual(at(s, 24 * 60 * MIN), ["done", 11]);
});

test("a long command has no news either, but its time counts once the result is in", () => {
  const s = silent();
  s.record(ev("tool_call", { ...who, ts: 2 * MIN, tool: "Bash", summary: "make" }), null);
  assert.deepEqual(at(s, 30 * MIN), ["quiet", 12]);
  s.record(ev("tool_result", { ...who, ts: 32 * MIN, tool: "Bash" }), null);
  assert.deepEqual(at(s, 32 * MIN), ["running", 32]);
});

test("a sub-agent that comes back is working again, and the silence isn't held against its limit", () => {
  const s = silent();
  assert.equal(s.agent("s1", "a1", "shop", 60 * MIN)!.use.minutes, 11, "what the limit is checked against as it returns");
  s.record(ev("tool_call", { ...who, ts: 60 * MIN, tool: "Read" }), null);
  assert.deepEqual(at(s, 62 * MIN), ["running", 13]);
});

test("only a working sub-agent can go quiet", () => {
  const s = silent(), day = 24 * 60 * MIN;
  assert.equal(at(s, day, "main")[0], "running", "a lead is silent for as long as its team works");
  s.record(ev("permission", { ...who, ts: 2 * MIN, tool: "Bash" }), null);
  assert.deepEqual(at(s, day), ["waiting", 2], "it's waiting for you, and that's news enough");
  s.markStopped("s1", "a1");
  assert.equal(at(s, day)[0], "stopped");
});

test("'stopped' sticks until a new prompt", () => {
  const s = new Store(":memory:");
  s.record(ev("tool_call"), null);
  s.markStopped("s1", "main");
  s.record(ev("tool_result"), null);
  assert.equal(agent(s).status, "stopped");
  s.record(ev("prompt"), null);
  assert.equal(agent(s).status, "running");
});

test("late events on a stopped agent keep its work clock frozen", () => {
  const s = new Store(":memory:"), who = { agent_id: "a1", agent_type: "Explore" };
  s.record(ev("agent_start", { ...who, ts: 1_000 }), null);
  s.record(ev("tool_call", { ...who, ts: 1_030, tool: "Bash", summary: "npm test" }), null);
  s.record(ev("tool_call", { ...who, ts: 1_060, tool: "Bash", summary: "npm test", decision: "stop" }), null);
  s.markStopped("s1", "a1");
  assert.deepEqual(at(s, 1_500), ["stopped", 1]);

  // In-flight tool_result arrives after stop (stop_requested is already 0 for Claude Code).
  s.record(ev("tool_result", { ...who, ts: 1_090, tool: "Bash" }), null);
  assert.deepEqual(at(s, 1_500), ["stopped", 1], "idle_since stays at stop time, clock doesn't resume");

  // Starting the agent again resumes its clock without counting the stopped interval.
  s.record(ev("agent_start", { ...who, ts: 2_000 }), null);
  assert.deepEqual(at(s, 2_060), ["running", 2], "1 min before stop + 1 min after restart");

  // A backwards clock event on an idle/stopped agent cannot make idle_s negative.
  s.record(ev("stop", { ...who, ts: 2_100 }), null);
  const idleBefore = agent(s, "a1", "s1", 2_100).idle_s;
  s.record(ev("tool_call", { ...who, ts: 2_050, tool: "Read" }), null);
  assert.equal(agent(s, "a1", "s1", 2_100).idle_s, idleBefore, "backwards delta clamped to 0");
});

test("incremental event fetches return oldest unseen events first with has_more", () => {
  const s = new Store(":memory:");
  for (let i = 1; i <= 5; i++) s.record(ev("tool_call", { tool: "Read", summary: `f${i}` }), null);
  const first = s.project("shop", 2, 0);
  assert.deepEqual(first.events.map((e: any) => e.summary), ["f5", "f4"]);
  assert.equal(first.has_more, false);

  const page1 = s.project("shop", 2, (first.events[0] as any).id - 4); // after f1
  assert.deepEqual(page1.events.map((e: any) => e.summary), ["f3", "f2"], "oldest unseen batch, newest-first");
  assert.equal(page1.has_more, true);

  const page2 = s.project("shop", 2, (page1.events[0] as any).id); // after f3
  assert.deepEqual(page2.events.map((e: any) => e.summary), ["f5", "f4"]);
  assert.equal(page2.has_more, true);

  const page3 = s.project("shop", 2, (page2.events[0] as any).id); // after f5
  assert.deepEqual(page3.events, []);
  assert.equal(page3.has_more, false);
});

test("a stopped tool call is not counted", () => {
  const s = new Store(":memory:");
  s.record(ev("tool_call", { tool: "Bash", summary: "rm -rf build", decision: "stop" }), null);
  assert.equal(agent(s).tool_calls, 0);
  assert.equal(agent(s).last_tool, null);
});

test("stops target one agent or the whole session", () => {
  const s = new Store(":memory:");
  s.record(ev("tool_call"), null);
  s.record(ev("agent_start", { agent_id: "a1" }), null);

  assert.equal(s.requestStop("nope"), false);
  assert.equal(s.requestStop("s1", "ghost"), false);

  assert.equal(s.requestStop("s1", "a1"), true);
  assert.equal(s.stopPending("s1", "a1"), true);
  assert.equal(s.stopPending("s1", "main"), false);
  s.clearStop("s1", "a1");
  assert.equal(s.stopPending("s1", "a1"), false);

  assert.equal(s.requestStop("s1"), true);
  assert.equal(s.stopPending("s1", "main"), true);
  assert.equal(s.stopPending("s1", "a1"), true);
  s.clearStop("s1");
  assert.equal(s.stopPending("s1", "main"), false);
  assert.equal(s.stopPending("s1", "a1"), false);
});

test("cost is added per agent, only for sessions seen through hooks", () => {
  const s = new Store(":memory:");
  assert.equal(s.addCost(cost("s1", 1)), false);
  s.record(ev("prompt"), null);
  assert.equal(s.addCost(cost("s1", 0.25)), true);
  assert.equal(s.addCost(cost("s1", 0.5, "a1")), true);
  assert.equal(s.addCost(cost("s1", 0.25)), true);
  assert.equal(s.session("s1")!.cost_usd, 1);
  assert.equal(agent(s).cost_usd, 0.5);
  assert.equal(agent(s).input_tokens, 20);
  assert.equal(agent(s, "a1").model, "claude-sonnet-5");
});

test("budgets: default per session, over-budget check, editable", () => {
  const s = new Store(":memory:", { defaultBudget: 1 });
  s.record(ev("prompt"), null);
  assert.equal(s.session("s1")!.budget_usd, 1);
  s.addCost(cost("s1", 0.99));
  assert.equal(s.overBudget("s1"), null);
  s.addCost(cost("s1", 0.01));
  assert.equal(s.overBudget("s1"), 1);
  assert.equal(s.setBudget("s1", 5), true);
  assert.equal(s.overBudget("s1"), null);
  assert.equal(s.setBudget("s1", null), true);
  assert.equal(s.overBudget("s1"), null);
  assert.equal(s.setBudget("nope", 5), false);
});

test("session_end marks the session ended; a later event reopens it", () => {
  const s = new Store(":memory:");
  s.record(ev("prompt"), null);
  s.record(ev("session_end"), null);
  assert.ok(s.session("s1")!.ended);
  assert.equal(s.projects()[0].running_agents, 0);
  s.record(ev("prompt"), null);
  assert.equal(s.session("s1")!.ended, null);
});

test("events older than 30 days are deleted at startup; sessions are kept", () => {
  const db = join(tempDir(), "nested", "agentreins.db");
  const day = 86400;
  const now = Date.now() / 1000;
  const first = new Store(db);
  first.record(ev("prompt", { ts: now - 31 * day, summary: "old" }), null);
  first.record(ev("prompt", { ts: now - 29 * day, summary: "recent" }), null);
  first.close();

  const second = new Store(db);
  assert.deepEqual(second.project("shop").events.map((e: any) => e.summary), ["recent"]);
  assert.ok(second.session("s1"));
  second.close();
});

test("the page gets the newest brakes, can ask for older ones, and always knows how many there are", () => {
  const s = new Store(":memory:"), ids: number[] = [];
  assert.deepEqual([s.project("shop").brakes_total, s.project("shop").brakes_unmarked], [0, 0]);
  for (let i = 0; i < 205; i++) {
    const e = ev("tool_call", { tool: "Bash", summary: `call ${i}`, decision: "advise", reason: "Same call 4 times" });
    e.id = s.record(e, null);
    ids.push(s.saveBrake(e, "loop"));
  }
  const d = s.project("shop");
  assert.deepEqual([d.brakes.length, d.brakes[0].summary, d.brakes_total, d.brakes_unmarked], [200, "call 204", 205, 205]);
  const all = s.project("shop", 300, 0, undefined, 400).brakes;
  assert.deepEqual([all.length, all.at(-1)!.summary], [205, "call 0"]);
  s.markBrake(ids[0], "right");
  assert.deepEqual([s.project("shop").brakes_total, s.project("shop").brakes_unmarked], [205, 204], "an old one that isn't sent counts too");
});

test("a sign of life is news about an agent at work, and nothing for the history", () => {
  const s = new Store(":memory:"), start = ev("prompt");
  s.record(start, null);
  for (const agent_id of ["a1", "a2"]) s.record(ev("agent_start", { agent_id, ts: start.ts }), null);
  s.record(ev("agent_stop", { agent_id: "a2", ts: start.ts + 1 }), null);
  const now = start.ts + 3000, lines = s.project("shop", 300, 0, now).events.length;
  assert.equal(agent(s, "a1", "s1", now).status, "quiet");
  for (const id of ["a1", "a2"]) s.touch("s1", id, now - 5);
  assert.deepEqual([agent(s, "a1", "s1", now).status, agent(s, "a2", "s1", now).status, agent(s, "a2", "s1", now).last_seen], ["running", "done", start.ts + 1], "whoever has finished stays finished");
  assert.equal(s.project("shop", 300, 0, now).events.length, lines);
  s.close();
});

test("only you can read the history, also one from an older version", { skip: process.platform === "win32" }, () => {
  const path = join(tempDir(), "new", "h.db"), rights = (file: string) => (statSync(file).mode & 0o777).toString(8);
  const open = () => { const s = new Store(path); s.record(ev("prompt", { summary: "secret plans" }), null); return s; };
  const check = (s: Store) => { for (const f of readdirSync(dirname(path))) assert.equal(rights(join(dirname(path), f)), "600", f); s.close(); };
  check(open());
  assert.equal(rights(dirname(path)), "700");
  chmodSync(path, 0o644);
  check(open());
});

test("two offices can share one history: the second waits its turn, and loses nothing", async () => {
  const path = join(tempDir(), "history.db"), s = new Store(path);
  s.record(ev("prompt"), null);
  // Another office that's in the middle of saving something.
  const other = spawn(process.execPath, ["--no-warnings", "-e", `
    const db = new (require("node:sqlite").DatabaseSync)(${JSON.stringify(path)});
    db.exec("BEGIN IMMEDIATE; UPDATE sessions SET last_seen = last_seen + 1");
    console.log("saving");
    setTimeout(() => { db.exec("COMMIT"); db.close(); }, 300);
  `], { stdio: ["ignore", "pipe", "inherit"] });
  await once(other.stdout, "data");
  s.record(ev("tool_call", { tool: "Bash" }), null);
  assert.equal(s.project("shop").events.length, 2);
  await once(other, "close");
  s.close();
});

test("no query numbers its parameters: node:sqlite can't bind ?1 on Node 22.13", () => {
  for (const file of ["store.ts", "report.ts"]) assert.doesNotMatch(readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8"), /\?\d/, file);
});
