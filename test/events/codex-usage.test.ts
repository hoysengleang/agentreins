import { test } from "node:test";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { CodexUsage, Tally, estimate, findLog, readLog } from "../../src/events/codex-usage.js";
import { normalizeHook, type CostRecord } from "../../src/events/normalize.js";
import { Store } from "../../src/store.js";
import { tempDir } from "../helpers.js";

const LEAD = "01a2bd4a-c48e-78b2-90e6-7a70f29c141a", SUB = "01a2bd4b-03eb-7092-a221-9311c6c4fd15";
const usage = (input: number, cached: number, output: number, written = 0) =>
  ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: written, output_tokens: output, reasoning_output_tokens: 9, total_tokens: input + output });
const row = (type: string, payload: object) => JSON.stringify({ timestamp: "2026-12-28T15:35:34.188Z", type, payload }) + "\n";
const meta = (id: string, more = {}) => row("session_meta", { id, cwd: "/tmp/shop", ...more });
const turn = (turn_id: string, model: string) => row("event_msg", { type: "task_started", turn_id }) + row("turn_context", { turn_id, model });
const tokens = (last: object, total: object) => row("event_msg", { type: "token_count", info: { last_token_usage: last, total_token_usage: total }, rate_limits: {} });
const LEAD_TURN = "01a2bd4a-c614-77e3-8fcb-f2d90da0abc5", SUB_TURN = "01a2bd4b-0408-75f0-ba72-0df3b7ffa062";

function tally(text: string): Tally {
  const t = new Tally();
  for (const l of text.trimEnd().split("\n")) t.line(Buffer.from(l));
  return t;
}
const near = (a: number | null, b: number) => assert.ok(a != null && Math.abs(a - b) < 1e-9, `${a} is not ${b}`);

test("a request is priced by its fresh, cached, cache-written and output tokens", () => {
  near(estimate("gpt-5.6-luna", { input: 88_098, cached: 61_212, written: 0, output: 354 }), 0.00702624);
  near(estimate("gpt-5.6-sol", { input: 1000, cached: 200, written: 400, output: 10 }), (400 * 5 + 200 * 0.5 + 400 * 6.25 + 10 * 30) / 1e6);
  near(estimate("gpt-5.6-sol", { input: 272_000, cached: 0, written: 0, output: 100 }), (272_000 * 5 + 100 * 30) / 1e6);
  near(estimate("gpt-5.6-sol", { input: 272_001, cached: 0, written: 0, output: 100 }), (272_001 * 10 + 100 * 45) / 1e6);
  near(estimate("gpt-5.4-mini", { input: 300_000, cached: 0, written: 0, output: 0 }), 0.225);
  for (const m of ["gpt-reserve", "gpt-5.6-luna-next", "constructor", undefined]) assert.equal(estimate(m, { input: 9, cached: 0, written: 0, output: 9 }), null);
});

test("requests add up, and a count that's written twice is counted once", () => {
  const one = tokens(usage(17_158, 0, 155), usage(17_158, 0, 155));
  const t = tally(meta(LEAD) + turn(LEAD_TURN, "gpt-5.6-luna") + one + one
    + row("event_msg", { type: "token_count", info: null }) + tokens(usage(17_336, 17_155, 60), usage(34_494, 17_155, 215)));
  assert.deepEqual(t.sum, { input: 34_494, cached: 17_155, written: 0, output: 215 });
  near(t.usd, (17_339 * 0.2 + 17_155 * 0.02 + 215 * 1.2) / 1e6);
});

test("each request gets the price of the model it ran on; one unknown price means no dollars at all", () => {
  const a = meta(LEAD) + turn(LEAD_TURN, "gpt-5.6-luna") + tokens(usage(1000, 0, 0), usage(1000, 0, 0));
  near(tally(a + turn(SUB_TURN, "gpt-5.6-sol") + tokens(usage(1000, 0, 0), usage(2000, 0, 0))).usd, 0.0002 + 0.005);
  const mixed = tally(a + turn(SUB_TURN, "gpt-reserve") + tokens(usage(1000, 0, 5), usage(2000, 0, 5)));
  assert.equal(mixed.usd, 0);
  assert.equal(mixed.sum.input, 2000, "the tokens still count");
});

test("a forked sub-agent isn't charged for the parent's turns copied into its log", () => {
  const t = tally(meta(SUB, { forked_from_id: LEAD }) + meta(LEAD) + turn(LEAD_TURN, "gpt-5.6-sol") + tokens(usage(50_000, 0, 900), usage(50_000, 0, 900))
    + turn(SUB_TURN, "gpt-5.6-luna") + tokens(usage(50_000, 0, 900), usage(50_000, 0, 900)) + tokens(usage(1000, 0, 10), usage(51_000, 0, 910)));
  assert.deepEqual(t.sum, { input: 1000, cached: 0, written: 0, output: 10 });
  near(t.usd, (1000 * 0.2 + 10 * 1.2) / 1e6);
});

test("text in the conversation that looks like a count is ignored, and so are broken lines", () => {
  const said = JSON.stringify({ type: "token_count", info: { last_token_usage: usage(9, 0, 9) } });
  const t = tally(meta(LEAD) + turn(LEAD_TURN, "gpt-5.6-luna") + row("response_item", { type: "message", content: [{ text: said }], "token_count": 1 }) + '{"type":"event_msg","payload":{"type":"token_count"\n' + "null\n");
  assert.equal(t.sum.output, 0);
});

test("a log is read from where it was left, and never half a line", async () => {
  const file = join(tempDir(), "x.jsonl"), got: string[] = [], keep = (l: Buffer) => void got.push(l.toString());
  const long = "ö".repeat(1_500_000); // longer than one chunk
  writeFileSync(file, `one\n${long}\ntw`);
  let at = await readLog(file, 0, keep);
  assert.deepEqual(got.map((s) => s.length), [3, long.length]);
  assert.equal(got[1], long);
  appendFileSync(file, "o\nthree\n");
  at = await readLog(file, at, keep);
  assert.deepEqual(got.slice(2), ["two", "three"]);
  assert.equal(await readLog(file, at, keep), at);
});

test("a sub-agent's log is found next to its lead's, also when it began on another day", async () => {
  const root = join(tempDir(), "sessions"), began = new Date(parseInt(SUB.replaceAll("-", "").slice(0, 12), 16));
  const day = join(root, String(began.getFullYear()), String(began.getMonth() + 1).padStart(2, "0"), String(began.getDate()).padStart(2, "0")), before = join(root, "2026", "01", "02");
  mkdirSync(day, { recursive: true }); mkdirSync(before, { recursive: true });
  const lead = join(before, `rollout-2026-01-02T23-59-00-${LEAD}.jsonl`), sub = join(day, `rollout-2026-12-28T00-01-00-${SUB}.jsonl`);
  writeFileSync(lead, ""); writeFileSync(sub, "");
  assert.equal(await findLog(LEAD, [lead]), lead);
  assert.equal(await findLog(SUB, [lead]), sub);
  assert.equal(await findLog(SUB, [null]), null, "--ephemeral keeps no log");
  assert.equal(await findLog("../../etc/passwd", [lead]), null);
  assert.equal(await findLog(LEAD, ["/etc/passwd", "/etc/other.jsonl"]), null, "only Codex's own file names are opened");
});

test("the office follows a team's logs: totals per agent and per team, right after a restart too", async () => {
  const day = join(tempDir(), "2026", "12", "28"), store = new Store(":memory:"), saved: CostRecord[] = [];
  mkdirSync(day, { recursive: true });
  const lead = join(day, `rollout-2026-12-28T22-35-32-${LEAD}.jsonl`), sub = join(day, `rollout-2026-12-28T22-35-48-${SUB}.jsonl`);
  writeFileSync(lead, meta(LEAD) + turn(LEAD_TURN, "gpt-5.6-luna") + tokens(usage(88_098, 61_212, 354), usage(88_098, 61_212, 354)));
  writeFileSync(sub, meta(SUB, { parent_thread_id: LEAD }) + turn(SUB_TURN, "gpt-5.6-luna") + tokens(usage(33_975, 27_038, 110), usage(33_975, 27_038, 110)));
  const office = () => new CodexUsage((c) => { if (store.setUsage(c)) saved.push(c); }, { soon: 5, later: 20 });
  const say = (u: CodexUsage, hook_event_name: string, agent = {}) => {
    const raw = { session_id: LEAD, transcript_path: lead, cwd: "/tmp/shop", hook_event_name, tool_name: "Bash", ...agent }, ev = normalizeHook(raw, "codex");
    store.record(ev, null);
    u.seen(ev, raw);
  };
  const first = office();
  say(first, "PreToolUse");
  say(first, "SubagentStop", { agent_id: SUB, agent_type: "explorer" });
  await sleep(150);
  const team = () => store.project("shop").sessions[0];
  assert.equal(team().estimated, true);
  assert.deepEqual(team().agents.map((a) => [a.agent_id === SUB, a.model, a.input_tokens, a.cache_read_tokens, a.output_tokens, a.cost_usd.toFixed(6)]).sort(), [
    [false, "gpt-5.6-luna", 26_886, 61_212, 354, "0.007026"], [true, "gpt-5.6-luna", 6_937, 27_038, 110, "0.002060"],
  ]);
  near(team().cost_usd, 0.00702624 + 0.00206016);
  first.close();

  const again = office(), times = saved.length;
  say(again, "Stop");
  await sleep(150);
  assert.equal(saved.length, times, "reading it all again changes nothing");
  appendFileSync(lead, tokens(usage(1000, 0, 0), usage(89_098, 61_212, 354)));
  say(again, "UserPromptSubmit");
  await sleep(150);
  near(team().cost_usd, 0.00702624 + 0.00206016 + 0.0002);
  again.close();

  store.setBudget(LEAD, 0.001);
  assert.equal(store.overBudget(LEAD), null, "an estimate never stops a team");
  store.close();
});
