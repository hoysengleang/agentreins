import { test } from "node:test";
import assert from "node:assert/strict";
import { LimitTalk, LoopWatch, NO_LIMITS, coreCommand, describeLimits, limitStep, loopStep, loopText, mergeLimits, nearestLimit } from "../../src/hooks/guard.js";

const use = (usd = 0, minutes = 0, calls = 0) => ({ usd, minutes, calls });

test("an agent's own limit wins over the project's; 0 means no limit", () => {
  const project = { usd: 0.5, minutes: 10, calls: 40 };
  assert.deepEqual(mergeLimits({ usd: 2, minutes: null, calls: 0 }, project), { usd: 2, minutes: 10, calls: 0 });
  assert.deepEqual(mergeLimits(undefined, project), project);
  assert.equal(nearestLimit(use(9, 9, 99), { usd: 0, minutes: 0, calls: 0 }), null);
  assert.equal(nearestLimit(use(9, 9, 99), NO_LIMITS), null);
  assert.equal(describeLimits(project), "$0.50, 10 minutes, 40 tool calls");
  assert.equal(describeLimits(NO_LIMITS), "");
});

test("whichever limit is closest counts", () => {
  const near = nearestLimit(use(0.1, 9, 10), { usd: 0.5, minutes: 10, calls: 40 });
  assert.deepEqual(near, { share: 0.9, text: "10 minutes" });
});

test("a sub-agent is told to wrap up, then to report, and only then stopped", () => {
  const limits = { ...NO_LIMITS, calls: 10 };
  assert.equal(limitStep(use(0, 0, 7), limits, LimitTalk.nothing, null, 100), null);

  const wrapUp = limitStep(use(0, 0, 8), limits, LimitTalk.nothing, null, 100)!;
  assert.deepEqual([wrapUp.do, wrapUp.stage], ["advise", LimitTalk.wrapUp]);
  assert.match(wrapUp.text, /80%.*10 tool calls/);
  assert.equal(limitStep(use(0, 0, 9), limits, LimitTalk.wrapUp, 100, 105), null, "said once, not on every call");

  const report = limitStep(use(0, 0, 10), limits, LimitTalk.wrapUp, 100, 110)!;
  assert.deepEqual([report.do, report.stage], ["deny", LimitTalk.reportNow]);
  assert.equal(limitStep(use(0, 0, 10), limits, LimitTalk.reportNow, 110, 111)!.do, "deny", "calls sent off together get the same answer");
  const last = limitStep(use(0, 0, 10), limits, LimitTalk.reportNow, 110, 115)!;
  assert.deepEqual([last.do, last.stage], ["deny", LimitTalk.lastChance], "it read that and tried another tool: one more chance to report");
  assert.match(last.text, /One more tool call/);
  assert.equal(limitStep(use(0, 0, 10), limits, LimitTalk.lastChance, 115, 120)!.do, "stop");
});

test("the same call again and again is counted, whatever happens in between", () => {
  const w = new LoopWatch(8), call = (tool: string, input: object) => w.count("s:a", tool, input);
  for (let i = 1; i <= 5; i++) {
    assert.equal(call("Bash", { command: "npm test", description: `Try ${i}` }), i, "the description doesn't matter");
    call("Read", { file_path: "a.ts" });
  }
  assert.equal(call("Bash", { command: "npm test -- cart" }), 1);
  assert.equal(w.count("s:b", "Bash", { command: "npm test" }), 1, "agents are counted apart");
});

test("editing a file is progress, so testing after each edit is not a loop", () => {
  const w = new LoopWatch(8), call = (tool: string, input: object) => w.count("a", tool, input);
  for (let i = 0; i < 20; i++) {
    call("Edit", { file_path: "a.ts", new_string: String(i) });
    assert.equal(call("Bash", { command: "npm test" }), 1);
  }
  for (const write of ["sed -i s/a/b/ x.ts", "cat > y.ts <<'E'\n1\nE", "echo hi >> log.txt", "git checkout -- a.ts", "mv a b"]) {
    call("Bash", { command: "npm test" });
    call("Bash", { command: write });
    assert.equal(call("Bash", { command: "npm test" }), 1, write);
  }
  for (const read of ["npm test -- cart 2>&1", "npm test > /dev/null", "ls 2>/dev/null", "git log"]) {
    const before = call("Bash", { command: "npm test" });
    call("Bash", { command: read });
    assert.equal(call("Bash", { command: "npm test" }), before + 1, read);
  }
});

test("a sleep, an echo or a cd to the same folder doesn't make it a new call", () => {
  const same = (command: string) => assert.equal(coreCommand(command, "/w/app"), coreCommand("./check.sh", "/w/app"), command);
  for (const c of [
    "sleep 20 && ./check.sh", "sleep 60; cd /w/app && ./check.sh", "cd /w/app && sleep 5; ./check.sh", 'cd "/w/app"; ./check.sh', "cd ../app && ./check.sh",
    './check.sh; echo "EXIT=$?"', "./check.sh 2>&1; echo $?", "echo 'run 3'; ./check.sh", "./check.sh || echo failed", "sleep 1m\n./check.sh ;", "./check.sh && sleep 2",
  ]) same(c);

  const w = new LoopWatch(8), call = (command: string) => w.count("a", "Bash", { command }, "/w/app");
  assert.deepEqual(["./check.sh", "sleep 20 && ./check.sh", "sleep 30 && ./check.sh", './check.sh; echo "EXIT=$?"'].map(call), [1, 2, 3, 4]);
});

test("calls that really differ stay apart", () => {
  const key = (command: string) => coreCommand(command, "/w/app");
  const all = [
    "npm test", "cd packages/a && npm test", "cd packages/b && npm test", "cd ~/x && npm test", "cd $DIR && npm test", "npm test -- cart", "npm test | tail -5", "npm test | tail -50",
    "head -100 a.log", "head -200 a.log | tail -100", "echo $(date); npm test", "echo hi > a.txt; npm test", "npm test; echo hi >> a.txt", "sleep 5", "sleep 6", "echo a", "echo b", "sleep 5 & npm test", "",
  ];
  assert.equal(new Set(all.map(key)).size, all.length);
  assert.notEqual(coreCommand("npm test", "/w/a"), coreCommand("npm test", "/w/b"));
});

test("an odd or huge command is compared quickly", () => {
  const start = Date.now();
  for (const c of [" ".repeat(1e6) + "x", "echo " + "a ".repeat(990), "; echo".repeat(330), "sleep 1;".repeat(240), " ".repeat(1900) + "x", 'echo "' + "$?".repeat(900), "x" + " ".repeat(1900) + "y"]) coreCommand(c, "/w");
  assert.ok(Date.now() - start < 500);
});

test("the advice counts in plain English", () => {
  assert.deepEqual([2, 3, 4, 11, 12, 21].map((n) => /the (\S+) time/.exec(loopText(n))![1]), ["2nd", "3rd", "4th", "11th", "12th", "21st"]);
});

test("the same failing edit over and over is still a loop", () => {
  const w = new LoopWatch(8);
  let n = 0;
  for (let i = 0; i < 6; i++) n = w.count("a", "Edit", { file_path: "a.ts", old_string: "not there", new_string: "x" });
  assert.equal(n, 6);
});

test("tools that wait for something may be called as often as needed, and 0 turns counting off", () => {
  const w = new LoopWatch(8), off = new LoopWatch(0);
  for (let i = 0; i < 9; i++) {
    assert.equal(w.count("a", "TaskOutput", { id: 1 }), 0);
    assert.equal(off.count("a", "Bash", { command: "ls" }), 0);
  }
});

test("a repeated call gets advice, then a question, then a no, then a stop", () => {
  const steps = Array.from({ length: 12 }, (_, i) => loopStep(i + 1, 8));
  assert.deepEqual(steps, [null, null, null, "advise", null, null, null, "ask", "deny", "deny", "stop", "stop"]);
  assert.equal(loopStep(50, 0), null);
  assert.deepEqual([1, 2, 3].map((n) => loopStep(n, 2)), [null, "ask", "deny"], "nobody is warned about their first call");
});

test("the count starts afresh when told to", () => {
  const w = new LoopWatch(8), call = (who: string) => w.count(who, "Bash", { command: "ls" });
  call("s1:a"); call("s1:b"); call("s2:a");
  w.forget("s1:");
  assert.deepEqual([call("s1:a"), call("s1:b"), call("s2:a")], [1, 1, 2]);
});
