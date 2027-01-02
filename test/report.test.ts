// `agentreins report`: the numbers it finds in a history, and what it prints.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { stripVTControlCharacters } from "node:util";
import { STOPPED } from "../src/hooks/approvals.js";
import type { AgentEvent, EventType } from "../src/events/normalize.js";
import { read, report } from "../src/report.js";
import { Store } from "../src/store.js";
import { brakeText } from "../ui/lib/labels.js";
import { tempDir } from "./helpers.js";

const NOW = Date.now() / 1000, DAY = 86_400;
const ev = (ago: number, type: EventType, extra: Partial<AgentEvent> = {}): AgentEvent =>
  ({ v: 0, ts: NOW - ago, source: "claude-code", project: "shop", session_id: "s1", agent_id: "main", type, ...extra });

/** A history with two weeks of made-up work in "shop", and something else in "api". */
function history(): string {
  const path = join(tempDir(), "h.db"), store = new Store(path);
  const add = (e: AgentEvent, cwd: string | null = null) => { e.id = store.record(e, cwd); return e; };
  const brake = (e: AgentEvent, kind: "loop" | "limit" | "budget", mark: "right" | "wrong" | null) => store.markBrake(store.saveBrake(add(e), kind), mark);

  add(ev(20 * DAY, "prompt", { session_id: "old", summary: "long ago" }), "/work/shop-app");
  add(ev(20 * DAY - 60, "stop", { session_id: "old" }));

  add(ev(3000, "prompt", { summary: "fix the cart" }), "/work/shop-app");
  add(ev(2990, "agent_start", { agent_id: "a1", agent_type: "tester" }));
  brake(ev(2900, "tool_call", { agent_id: "a1", tool: "Bash", summary: "cargo test", decision: "advise", reason: "Same call 4 times" }), "loop", "right");
  brake(ev(2800, "tool_call", { tool: "Bash", summary: "cargo build", decision: "advise", reason: "Same call 4 times" }), "loop", "wrong");
  brake(ev(2700, "tool_call", { agent_id: "a1", tool: "Read", summary: "x.rs", decision: "deny", reason: "Reached its limit of 5 tool calls, asked to report" }), "limit", null);
  add(ev(2690, "agent_stop", { agent_id: "a1" }));
  add(ev(2600, "tool_call", { agent_id: "a2", tool: "Bash", summary: "ls", decision: "stop", reason: STOPPED }));
  add(ev(2599, "tool_call", { agent_id: "a2", tool: "Bash", summary: "ls", decision: "stop", reason: STOPPED })); // Codex is refused again and again
  add(ev(2500, "tool_call", { agent_id: "a1", tool: "Bash", summary: "ls", decision: "stop", reason: STOPPED }));
  add(ev(2400, "stop"));
  store.addCost({ session_id: "s1", agent_id: "main", cost_usd: 1.25, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_creation_tokens: 0 });

  add(ev(500, "prompt", { session_id: "c1", source: "codex", summary: "review" }), "/work/shop-app");
  store.setUsage({ session_id: "c1", agent_id: "main", cost_usd: 0.5, input_tokens: 1, output_tokens: 1, cache_read_tokens: 0, cache_creation_tokens: 0 });
  add(ev(400, "stop", { session_id: "c1", source: "codex" }));

  brake(ev(100, "tool_call", { project: "api", session_id: "x1", tool: "Bash", summary: "secret of another project", decision: "advise", reason: "Same call 4 times" }), "loop", "wrong");
  store.close();
  return path;
}

/** Run the command and return what it printed, without colors. */
function run(opts: Parameters<typeof report>[0]): { ok: boolean; text: string } {
  const lines: string[] = [], take = (...args: unknown[]) => void lines.push(args.join(" "));
  const mocks = [mock.method(console, "log", take), mock.method(console, "error", take)];
  try { return { ok: report(opts), text: stripVTControlCharacters(lines.join("\n")) }; } finally { mocks.forEach((m) => m.mock.restore()); }
}

test("the numbers cover one project and one period", () => {
  const r = read(history(), "shop", 14);
  assert.deepEqual([r.sessions, r.subagents, r.usd, r.estimated], [2, 2, 1.25, 0.5]);
  assert.equal(r.calls, 2, "only calls that ran: a refused or stopped one didn't");
  assert.equal(Math.round(r.seconds), 600 + 300 + 1 + 100, "each agent's own working time, added up");
  assert.deepEqual(r.brakes.map((b) => [b.kind, b.mark]), [["limit", null], ["loop", "wrong"], ["loop", "right"]], "newest first");
  assert.deepEqual([r.stopped, r.unwarned], [2, 1], "a2 was stopped by hand before any brake had stepped in; a1 after one had");
  assert.equal(read(history(), "shop", 30).sessions, 3);
});

test("it says which brakes were wrong and which still need a mark", () => {
  const { ok, text } = run({ dbPath: history(), dir: "/work/shop-app", days: 14 });
  assert.equal(ok, true);
  assert.match(text, /shop, last 14 days/, "the folder's project, whatever it's called");
  assert.match(text, /Work +2 sessions, 2 sub-agents, 2 tool calls, 17m of work/);
  assert.match(text, /Cost +\$1\.25, and ~\$0\.500 for Codex \(an estimate\)/);
  assert.match(text, /Loop brake +2: 1 right, 1 wrong\n/);
  assert.match(text, /Limits +1: 1 not marked\n/);
  assert.doesNotMatch(text, /Budgets/);
  assert.match(text, /By hand +You stopped 2 agents, 1 of them before any brake stepped in/);
  assert.match(text, /Wrong\n.*Lead +Warned +Same call 4 times: Bash cargo build\n/);
  assert.match(text, /Not marked yet\n.*tester +Refused +Reached its limit of 5 tool calls, asked to report\n/);
  assert.doesNotMatch(text, /another project|cargo test/, "nothing from elsewhere, and no list of the right ones");
});

test("only a project that Claude Code works in hears how to track its cost", () => {
  const dbPath = join(tempDir(), "h.db"), store = new Store(dbPath);
  for (const [project, source] of [["free", "opencode"], ["paid", "claude-code"]]) store.record(ev(60, "prompt", { project, source, session_id: project }), null);
  store.close();
  assert.match(run({ dbPath, dir: ".", project: "free", days: 14 }).text, /Cost +None recorded\n/);
  assert.match(run({ dbPath, dir: ".", project: "paid", days: 14 }).text, /Cost +None recorded\. To track Claude Code: .*cost on\n/);
});

test("the report and the page describe a brake in the same words", () => {
  const dbPath = history(), { text } = run({ dbPath, dir: ".", project: "shop", days: 14 });
  for (const b of read(dbPath, "shop", 14).brakes.filter((b) => b.mark !== "right")) {
    const { what, why } = brakeText(b);
    assert.ok(text.split("\n").some((line) => line.includes(what) && line.endsWith(why)), `${what} ${why}`);
  }
});

test("a stop by hand counts as unwarned if the brake only stepped in later", () => {
  const path = join(tempDir(), "h.db"), store = new Store(path);
  const call = (ago: number, agent_id: string, extra: Partial<AgentEvent>) => { const e = ev(ago, "tool_call", { agent_id, tool: "Bash", summary: "ls", ...extra }); e.id = store.record(e, null); return e; };
  const stop = (ago: number, who: string) => call(ago, who, { decision: "stop", reason: STOPPED });
  const brake = (ago: number, who: string) => store.saveBrake(call(ago, who, { decision: "advise", reason: "Same call 4 times" }), "loop");
  stop(500, "first-stopped"); brake(400, "first-stopped"); // it came back, and only then went in circles
  stop(300, "first-stopped");
  brake(500, "first-warned"); stop(400, "first-warned");
  store.close();
  const r = read(path, "shop", 14);
  assert.deepEqual([r.stopped, r.unwarned], [2, 1]);
});

test("brakes are listed by when they first stepped in, and show that time", () => {
  const path = join(tempDir(), "h.db"), store = new Store(path);
  const step = (ago: number, agent_id: string, times: number, known?: number) => {
    const e = ev(ago, "tool_call", { agent_id, agent_type: agent_id, tool: "Bash", summary: "ls", decision: "advise", reason: `Same call ${times} times` });
    e.id = store.record(e, null);
    return store.saveBrake(e, "loop", known);
  };
  const early = step(3 * DAY, "early", 4);
  step(2 * DAY, "late", 4);
  step(1 * DAY, "early", 8, early); // goes further after the other one stepped in
  store.close();
  const day = (ago: number) => new Date((NOW - ago) * 1000).toLocaleString("en-GB", { day: "numeric", month: "short" });
  const listed = run({ dbPath: path, dir: ".", project: "shop", days: 14 }).text.split("\n").filter((l) => l.includes("Same call"));
  assert.deepEqual(listed.map((l) => [l.trim().split(",")[0], /early|late/.exec(l)![0], /\d+ times/.exec(l)![0]]), [[day(2 * DAY), "late", "4 times"], [day(3 * DAY), "early", "8 times"]]);
});

test("an agent's words can't steer the terminal", () => {
  const path = join(tempDir(), "h.db"), store = new Store(path);
  const e = ev(10, "tool_call", { project: "shop", agent_id: "a1", agent_type: "x\x1b[2J", tool: "Bash", summary: "echo \x1b]0;owned\x07 \r\x9b31m\u202e", decision: "advise", reason: "Same call 4 times" });
  e.id = store.record(e, null);
  store.saveBrake(e, "loop");
  store.close();
  const lines: string[] = [], log = mock.method(console, "log", (line = "") => void lines.push(line));
  try { report({ dbPath: path, dir: ".", project: "shop", days: 14 }); } finally { log.mock.restore(); }
  const line = lines.find((l) => l.includes("owned"))!;
  assert.doesNotMatch(line.replace(/\x1b\[\d+m/g, ""), /[\x00-\x1f\x7f-\x9f\u202e]/, "only our own colors are left");
});

test("a project is found by its folder, its folder's name, or --project", () => {
  const dbPath = history();
  assert.match(run({ dbPath, dir: "/anywhere/api", days: 14 }).text, /api, last 14 days/);
  assert.match(run({ dbPath, dir: "/work/shop-app", project: "api", days: 14 }).text, /api, last 14 days/);
  assert.match(run({ dbPath, dir: "/work/api/../shop-app/", days: 14 }).text, /shop, last 14 days/);
  if (process.platform === "win32") assert.match(run({ dbPath, dir: "\\WORK\\Shop-App", days: 14 }).text, /shop, last 14 days/, "Windows doesn't care about case or slashes");
  const none = run({ dbPath, dir: "/work/nothing-here", days: 14 });
  assert.equal(none.ok, false);
  assert.match(none.text, /nothing-here[^]*api, shop[^]*--project/);
});

test("quiet periods, missing histories and older ones get a plain answer", () => {
  const dbPath = history();
  const old = new DatabaseSync(dbPath);
  old.prepare("UPDATE sessions SET last_seen = ? WHERE project = 'api'").run(NOW - 20 * DAY);
  old.close();
  assert.match(run({ dbPath, dir: ".", project: "api", days: 14 }).text, /No agent worked in api in the last 14 days/);

  const missing = join(tempDir(), "none.db");
  const gone = run({ dbPath: missing, dir: ".", days: 14 });
  assert.equal(gone.ok, false);
  assert.match(gone.text, /No history yet/);
  assert.equal(existsSync(missing), false, "looking doesn't create one");

  const before = new DatabaseSync(dbPath);
  before.exec("DROP TABLE brakes");
  before.close();
  const older = run({ dbPath, dir: ".", project: "shop", days: 14 });
  assert.equal(older.ok, false);
  assert.match(older.text, /older version[^]*npx agentreins-office/);
});

test("reading changes nothing, and works while the office has the history open", () => {
  const dbPath = history(), folder = join(dbPath, "..");
  assert.equal(run({ dbPath, dir: ".", project: "shop", days: 14 }).ok, true);
  assert.deepEqual(readdirSync(folder), ["h.db"], "no files left behind");
  const office = new Store(dbPath);
  office.record(ev(1, "prompt", { session_id: "live", summary: "just now" }), null);
  assert.equal(read(dbPath, "shop", 14).sessions, 3, "it sees what was just written");
  office.close();
});
