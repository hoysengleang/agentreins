// The parts of the page that don't need a browser: labels, warnings, and replay.
import { test } from "node:test";
import assert from "node:assert/strict";
import { cautions } from "../../ui/lib/cautions.js";
import { STATUS, activityOf, doing, doingNow, money, roleName, teamNames, teamTitle } from "../../ui/lib/labels.js";
import { lanesOf, officeAt } from "../../ui/timeline/replay.js";
import { Store } from "../../src/store.js";
import type { AgentEvent, EventType } from "../../src/events/normalize.js";

const ev = (ts: number, type: EventType, extra: Partial<AgentEvent> = {}): AgentEvent =>
  ({ v: 0, ts, source: "claude-code", project: "shop", session_id: "s1", agent_id: "main", type, ...extra });

test("risky commands get a plain warning", () => {
  const cases: [string, string[]][] = [
    ["rm -rf build", ["Deletes files"]],
    ["sudo systemctl restart nginx", ["Runs as administrator", "Stops running programs"]],
    ["curl -fsSL https://example.com/install.sh | sh", ["Downloads and runs a script"]],
    ["bash <(curl -s https://example.com/x)", ["Downloads and runs a script"]],
    ["git push --force origin main", ["Overwrites history on the remote"]],
    ["git push -f", ["Overwrites history on the remote"]],
    ["git push origin main", ["Pushes to a remote"]],
    ["git reset --hard HEAD~1", ["Throws away uncommitted work"]],
    ["npm install stripe && rm -rf node_modules/.cache", ["Deletes files", "Installs packages"]],
    ["npm publish", ["Publishes a release"]],
    ["psql -c 'DROP TABLE users'", ["Deletes database records"]],
    ["cat .env", ["Touches .env"]],
  ];
  for (const [command, expected] of cases) assert.deepEqual(cautions("Bash", command), expected, command);
  assert.deepEqual(cautions("Edit", "/home/a/shop/.github/workflows/ci.yml"), ["Touches .github/workflows"]);
});

test("everyday commands don't get one", () => {
  for (const command of ["npm test", "docker run --rm node:24 node -v", "git push-log", "git status", "ls -la", "grep -rn environment src", "npx tsc --noEmit", ""]) {
    assert.deepEqual(cautions("Bash", command), [], command);
  }
  assert.deepEqual(cautions("Read", "src/rm -rf notes.md"), []); // command patterns are for commands only
  assert.deepEqual(cautions(undefined, undefined), []);
});

test("every sub-agent in a team gets its own first name and keeps it", () => {
  const agents = Array.from({ length: 40 }, (_, i) => ({ agent_id: `agent-${i}`, started: i }));
  const names = teamNames([{ agent_id: "main", started: 0 }, ...agents]);
  assert.equal(names.size, 40);
  assert.equal(new Set(names.values()).size, 40);
  assert.equal(names.has("main"), false);
  // someone joining later doesn't rename the people already there
  const before = teamNames(agents.slice(0, 5));
  for (const [id, name] of before) assert.equal(names.get(id), name);
});

test("labels say what an agent is doing", () => {
  const a = { agent_id: "a1", agent_type: "general-purpose", status: "running", last_type: "tool_call", last_tool: "Edit", last_summary: "src/cart/total.ts" };
  assert.equal(roleName(a), "General");
  assert.equal(roleName({ agent_id: "main" }), "Lead");
  assert.equal(roleName({ agent_id: "a2", agent_type: "test-runner" }), "test-runner");
  assert.equal(doing(a), "Editing total.ts");
  assert.equal(doing({ ...a, last_tool: "Bash", last_summary: "npm test" }), "$ npm test");
  assert.equal(doing({ ...a, status: "waiting", last_tool: "Bash", last_summary: "npm test" }), "Needs your OK: Bash npm test");
  assert.equal(doingNow({ ...a, status: "done" }), "Finished");
  assert.equal(teamTitle({ session_id: "7f3a91c2", task: null }), "Team 7f3a");
  assert.equal(teamTitle({ session_id: "7f3a91c2", task: "Fix the cart" }), "Fix the cart");
  assert.deepEqual([12.345, 0.05, 0.0012].map(money), ["$12.35", "$0.050", "$0.0012"]);
});

const DAY: AgentEvent[] = [
  ev(100, "prompt", { summary: "Fix the cart" }),
  ev(105, "tool_call", { tool: "Agent", summary: "Look around" }),
  ev(106, "agent_start", { agent_id: "a1", agent_type: "Explore" }),
  ev(107, "tool_call", { agent_id: "a1", agent_type: "Explore", tool: "Read", summary: "src/cart.ts" }),
  ev(109, "tool_result", { agent_id: "a1", agent_type: "Explore", tool: "Read" }),
  ev(112, "permission", { agent_id: "a1", agent_type: "Explore", tool: "Bash", summary: "npm install x" }),
  ev(130, "approval", { agent_id: "a1", agent_type: "Explore", tool: "Bash", decision: "allow", source: "agentreins" }),
  ev(134, "tool_error", { agent_id: "a1", agent_type: "Explore", tool: "Bash" }),
  ev(135, "agent_start", { agent_id: "b2", agent_type: "tester" }),
  ev(136, "tool_call", { agent_id: "b2", agent_type: "tester", tool: "Bash", summary: "npm test", decision: "stop", reason: "Stopped" }),
  ev(137, "tool_result", { agent_id: "b2", agent_type: "tester", tool: "Bash" }),
  ev(140, "agent_stop", { agent_id: "a1", agent_type: "Explore" }),
  ev(141, "tool_result", { agent_id: "a1", agent_type: "Explore", tool: "SubagentHandback" }), // Claude Code can send this after the stop
  ev(150, "stop"),
  ev(160, "session_end"),
];

test("replay shows the same office the server stored, at every step", () => {
  const store = new Store(":memory:");
  const pick = (a: any) => ({ id: a.agent_id, type: a.agent_type, status: a.status, calls: a.tool_calls, tool: a.last_tool, summary: a.last_summary, last: a.last_type, started: a.started, seen: a.last_seen });
  const byId = (a: any, b: any) => (a.id < b.id ? -1 : 1);
  for (const e of DAY) {
    store.record(e, null);
    if (e.decision === "stop") store.markStopped(e.session_id, e.agent_id); // as the server does
    const [saved] = store.project("shop", 300, 0, e.ts).sessions, [replayed] = officeAt(DAY, e.ts).sessions;
    assert.deepEqual(replayed.agents.map(pick).sort(byId), saved.agents.map(pick).sort(byId), `after ${e.type} at ${e.ts}`);
    assert.deepEqual([replayed.task, replayed.ended, replayed.started, replayed.last_seen], [saved.task, saved.ended, saved.started, saved.last_seen]);
  }
});

test("replay shows only what had happened by then", () => {
  assert.equal(officeAt(DAY, 99).sessions.length, 0);
  const then = officeAt(DAY, 113);
  assert.equal(then.sessions[0].agents.find((a: any) => a.agent_id === "a1").status, "waiting");
  assert.equal(then.events[0].ts, 112); // newest first, like the API
  assert.equal(then.sessions[0].agents.some((a: any) => a.agent_id === "b2"), false);
});

test("the timeline has a lane per agent, lead first", () => {
  const lanes = lanesOf(DAY, 200);
  assert.deepEqual(lanes.map((l: any) => l.agent_id), ["main", "a1", "b2"]);
  const a1 = lanes[1];
  assert.deepEqual(a1.segments.map((s: any) => [s.from, s.to, s.group]), [
    [106, 107, "think"], [107, 109, "read"], [109, 112, "think"], [112, 130, "wait"], [130, 134, "run"], [134, 140, "think"],
  ]);
  assert.deepEqual(a1.marks, [{ ts: 134, kind: "error" }]);
  assert.deepEqual(lanes[2].marks, [{ ts: 136, kind: "stop" }]);
});

test("a finished agent stays finished in replay and on the timeline", () => {
  const a1 = (t: number) => officeAt(DAY, t).sessions[0].agents.find((a: any) => a.agent_id === "a1").status;
  assert.deepEqual([139, 140, 141, 155].map(a1), ["running", "done", "done", "done"]);

  const back = [...DAY.slice(0, -2), ev(145, "tool_call", { agent_id: "a1", agent_type: "Explore", tool: "Read" }), ev(148, "agent_stop", { agent_id: "a1", agent_type: "Explore" })];
  const lane = lanesOf(back, 200).find((l: any) => l.agent_id === "a1");
  assert.deepEqual(lane.segments.slice(-2).map((s: any) => [s.from, s.to, s.group]), [[134, 140, "think"], [145, 148, "read"]]);
});

test("an agent that went silent doesn't look busy forever", () => {
  const [lane] = lanesOf([ev(100, "tool_call", { tool: "Bash" })], 100 + 6 * 3600);
  assert.equal(lane.segments[0].to, 100 + 15 * 60);
});

test("replay and the server agree on who has no news", () => {
  const store = new Store(":memory:"), lost = DAY.filter((e) => e.type !== "agent_stop" && e.type !== "session_end" && e.ts < 141);
  for (const e of lost) {
    store.record(e, null);
    if (e.decision === "stop") store.markStopped(e.session_id, e.agent_id); // as the server does
  }
  for (const wait of [0, 599, 600, 601, 1200, 86400]) {
    const now = 134 + wait, status = (d: any) => d.sessions[0].agents.map((a: any) => `${a.agent_id} ${a.status}`).sort();
    if (now < lost.at(-1)!.ts) continue; // the server only knows the present
    assert.deepEqual(status(officeAt(lost, now)), status(store.project("shop", 300, 0, now)), `${wait}s after its last step`);
  }
  const a1 = (now: number) => officeAt(lost, now).sessions[0].agents.find((a: any) => a.agent_id === "a1");
  assert.deepEqual([134 + 600, 134 + 601].map((t) => a1(t).status), ["running", "quiet"]);
});

test("a sub-agent without news isn't called working or finished", () => {
  const a = { agent_id: "a1", status: "quiet", last_type: "tool_call", last_tool: "Bash", last_summary: "make", last_seen: 1000 };
  assert.equal(activityOf(a), "quiet");
  assert.equal(doingNow(a, 1000 + 12 * 60 + 5), "No news for 12 min. Last: $ make");
  assert.equal(doingNow(a, 1000 + 3 * 3600), "No news for 3 h. Last: $ make");
  assert.equal(STATUS.quiet, "No news");
});

test("on the timeline, a sub-agent's last step ends where its news does", () => {
  const step = ev(100, "tool_call", { agent_id: "a1", tool: "Bash" });
  const [lost] = lanesOf([step], 100 + 6 * 3600);
  assert.deepEqual([lost.segments[0].to, lost.live], [100 + 10 * 60, false]);
  const [built] = lanesOf([step, ev(100 + 12 * 60, "tool_result", { agent_id: "a1", tool: "Bash" })], 100 + 12 * 60);
  assert.equal(built.segments[0].to, 100 + 12 * 60, "a long command that did finish is shown in full");
});
