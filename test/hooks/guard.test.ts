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

test("estimated dollars only warn, once; the other limits still hold", () => {
  const limits = { usd: 1, minutes: null, calls: 10 };
  const step = (usd: number, calls: number, stage: number) => limitStep(use(usd, 0, calls), limits, stage, null, 100, true);
  assert.equal(step(0.7, 1, LimitTalk.nothing), null);
  const warned = step(5, 1, LimitTalk.nothing)!;
  assert.deepEqual([warned.do, warned.stage], ["advise", LimitTalk.wrapUp]);
  assert.match(warned.text, /^By an estimate, you have used 500% of the limit/);
  assert.equal(step(50, 1, LimitTalk.wrapUp), null, "never refused or stopped, however far past it");
  assert.equal(step(5, 10, LimitTalk.wrapUp)!.do, "deny", "tool calls are counted, not guessed");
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
  for (const write of ["sed -i s/a/b/ x.ts", "cat > y.ts <<'E'\n1\nE", "echo hi >> log.txt", "git checkout -- a.ts", "mv a b", "apply_patch <<'E'\n*** Begin Patch\n*** Update File: x.ts\n@@\n-1\n+2\n*** End Patch\nE"]) {
    call("Bash", { command: "npm test" });
    call("Bash", { command: write });
    assert.equal(call("Bash", { command: "npm test" }), 1, write);
  }
  w.forget("a");
  for (const read of ["npm test -- cart 2>&1", "npm test > /dev/null", "ls 2>/dev/null", "git log", "git stash list", "git stash show", 'npm test --filter "x>0"', 'echo "a > b"']) {
    const before = call("Bash", { command: "npm test" });
    call("Bash", { command: read });
    assert.equal(call("Bash", { command: "npm test" }), before + 1, read);
  }
  for (const write of ["git stash", "git stash pop", "git stash -u", "git stash -m wip"]) {
    call("Bash", { command: "npm test" });
    call("Bash", { command: write });
    assert.equal(call("Bash", { command: "npm test" }), 1, write);
  }
});

test("comments, PowerShell, reordered keys, and alternating A-B loops are handled", () => {
  const w = new LoopWatch(8);
  assert.equal(coreCommand("./check.sh # retry 2", "/w/app"), coreCommand("./check.sh", "/w/app"));
  assert.notEqual(coreCommand('echo "# keep"', "/w/app"), coreCommand("echo", "/w/app"));
  assert.notEqual(coreCommand("curl https://example.com#frag", "/w/app"), coreCommand("curl https://example.com", "/w/app"));
  assert.deepEqual([1, 2].map((i) => w.count("p", "PowerShell", { command: i === 1 ? "npm test" : "sleep 2; npm test" }, "/w/app")), [1, 2]);
  assert.deepEqual([w.count("k", "Read", { a: 1, b: 2 }), w.count("k", "Read", { b: 2, a: 1 })], [1, 2]);
  const ab: number[] = [];
  for (let i = 0; i < 8; i++) ab.push(w.count("ab", "Bash", { command: i % 2 ? "echo b" : "echo a" }));
  assert.deepEqual(ab, [1, 1, 2, 2, 3, 3, 4, 4]);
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

test("a lead may test after every sub-agent's edit; a stuck sub-agent is still caught while the others edit", () => {
  const w = new LoopWatch(8), lead = () => w.count("s:main", "Bash", { command: "cargo test" });
  const edit = (who: string, text: string) => w.count(who, "Edit", { file_path: "a.rs", new_string: text }, undefined, "s:main");
  for (let i = 0; i < 20; i++) {
    edit("s:coder", String(i));
    assert.equal(lead(), 1);
    assert.equal(w.count("s:stuck", "Bash", { command: "./check.sh" }, undefined, "s:main"), i + 1, "a teammate's edit is not its own progress");
  }
  assert.equal(w.count("s:coder", "Bash", { command: "sed -i s/a/b/ a.rs" }, undefined, "s:main"), 1);
  assert.equal(lead(), 1, "a command that writes counts too");
  assert.equal(edit("s:coder", "x"), 1);
  assert.equal(lead(), 1);
  assert.equal(edit("s:coder", "x"), 2);
  assert.equal(lead(), 2, "the same failing edit again is not progress for anyone");
  assert.equal(w.count("s:coder", "Read", { file_path: "a.rs" }, undefined, "s:main"), 1);
  assert.equal(lead(), 3, "reading changes nothing");
});

test("cargo commands that change files count as edits, but only checking doesn't", () => {
  const between = (command: string) => { // how often `cargo test` has been made once `command` has run in between
    const w = new LoopWatch(8), run = (c: string) => w.count("a", "Bash", { command: c });
    run("cargo test");
    run("cargo test");
    run(command);
    return run("cargo test");
  };
  for (const c of ["cargo add serde --features derive", "cargo remove serde", "cargo rm serde", "cargo update -p tokio", "cargo fmt", "cargo fmt --all", "cargo +nightly fmt", "cargo -q fmt", "cargo fix --allow-dirty", "cargo clippy --fix --allow-dirty", "cd app && cargo fmt && git diff --stat", "rustfmt src/main.rs"]) {
    assert.equal(between(c), 1, c);
  }
  for (const c of ["cargo fmt --check", "cargo fmt --all -- --check", "rustfmt --check src/main.rs", "cargo clippy", "cargo clippy -- -D warnings", "cargo build", "cargo add serde --dry-run", "cargo tree", "echo 'cargo fmt'"]) {
    assert.equal(between(c), 3, c);
  }
});

test("adding one crate after another is progress; formatting and testing for ever isn't", () => {
  const w = new LoopWatch(8), run = (command: string) => w.count("a", "Bash", { command });
  for (const crate of ["serde", "tokio", "anyhow", "clap", "tracing"]) {
    run(`cargo add ${crate}`);
    assert.equal(run("cargo test"), 1, crate);
  }
  let times = 0;
  for (let i = 0; i < 8; i++) { run("cargo fmt"); times = run("cargo test"); }
  assert.equal(times, 8, "the same cargo fmt again and again isn't a new edit");
});

test("a huge command full of cargo is still compared quickly", () => {
  const started = performance.now(), w = new LoopWatch(8);
  for (const c of ["cargo fmt ".repeat(40_000) + "--check", "cargo -".repeat(60_000), "cargo clippy ".repeat(40_000)]) w.count("a", "Bash", { command: c });
  assert.ok(performance.now() - started < 1000, `took ${Math.round(performance.now() - started)} ms`);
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

test("every step over the same circle is one brake, until the agent makes progress", () => {
  const w = new LoopWatch(4), run = (command: string) => w.count("s:a", "Bash", { command });
  assert.equal(w.brake("s:a"), undefined);
  run("a"); run("a");
  assert.equal(w.brake("s:a"), undefined, "nobody has stepped in yet");
  w.setBrake("s:a", 7);
  run("a");
  assert.equal(w.brake("s:a"), 7);
  run("b");
  assert.equal(w.brake("s:a"), 7, "two calls that take turns are one circle");
  w.setBrake("s:a", 7);
  run("sed -i s/x/y/ f");
  run("a"); run("a");
  assert.equal(w.brake("s:a"), undefined, "an edit is progress: the next time is another brake");
  w.setBrake("s:a", 8);
  for (let i = 0; i < 12; i++) run("other " + i);
  assert.equal(w.brake("s:a"), undefined, "it has long moved on");
  run("a"); w.setBrake("s:a", 9);
  w.forget("s:a");
  run("a"); run("a");
  assert.equal(w.brake("s:a"), undefined, "you told it to carry on");
});

test("the count starts afresh when told to", () => {
  const w = new LoopWatch(8), call = (who: string) => w.count(who, "Bash", { command: "ls" });
  call("s1:a"); call("s1:b"); call("s10:a"); call("s2:a");
  w.forget("s1");
  assert.deepEqual([call("s1:a"), call("s1:b"), call("s10:a"), call("s2:a")], [1, 1, 2, 2], "session prefix doesn't collide");
  call("s1:a1"); call("s1:a10");
  w.forget("s1:a1");
  assert.deepEqual([call("s1:a1"), call("s1:a10")], [1, 2], "agent prefix doesn't collide");
});

test("hostile tool input can't blow the loop watcher's stack or CPU", () => {
  const w = new LoopWatch(8);
  let deep: any = "leaf";
  for (let i = 0; i < 10000; i++) deep = { deep };
  assert.equal(w.count("a", "Read", deep), 1, "deeply nested input hashes");
  const huge = { ...Object.fromEntries(Array.from({ length: 5000 }, (_, i) => ["k" + i, "v" + i])) };
  assert.equal(w.count("a", "Read", huge), 1, "huge input hashes");
  assert.equal(w.count("a", "Read", huge), 2, "huge input hashes deterministically");
  const x = { b: 1, a: 2, c: { e: 3, d: 4 } }, y = { a: 2, c: { d: 4, e: 3 }, b: 1 };
  assert.equal(w.count("b", "Read", x), 1);
  assert.equal(w.count("b", "Read", y), 2, "reordered keys still hash identically");
});

test("a comment on one line doesn't hide the commands on later lines", () => {
  assert.notEqual(coreCommand("./run.sh\n# build step\n./one.sh", "/w/app"), coreCommand("./run.sh\n# build step\n./two.sh", "/w/app"), "different later lines must not collapse to one call");
  assert.equal(coreCommand("./check.sh # retry 2", "/w/app"), coreCommand("./check.sh", "/w/app"), "a trailing single-line comment is still peeled");
});

test("long inputs that share their first 4 KB stay apart", () => {
  const w = new LoopWatch(8), a = "x".repeat(5000) + "1", b = "x".repeat(5000) + "2";
  assert.deepEqual([w.count("l", "Read", { file_path: a }), w.count("l", "Read", { file_path: b })], [1, 1], "the 4 KB clip must not make two inputs look the same");
});

/** What the brake says at each step, for an agent that makes these calls: [tool, input, answer]. */
function play(steps: [tool: string, input: object, answer?: unknown][], max = 8) { // an Error is a call that failed
  const w = new LoopWatch(max);
  return steps.map(([tool, input, answer]) => {
    const step = loopStep(w.count("a", tool, input), max);
    if (answer instanceof Error) w.failed("a", tool, input);
    else w.answered("a", tool, input, answer);
    return step;
  });
}
const times = <T>(n: number, each: (i: number) => T[]) => Array.from({ length: n }, (_, i) => each(i)).flat();
const SNAPSHOT = "mcp__playwright__browser_snapshot", CLICK = "mcp__playwright__browser_click", COMPUTER = "mcp__claude-in-chrome__computer";

test("an agent that works outside the files isn't going in circles while something new happens", () => {
  const fine = (why: string, steps: Parameters<typeof play>[0]) => assert.deepEqual(play(steps).filter(Boolean), [], why);
  fine("it looks at the page after each click", times(20, (i) => [[CLICK, { ref: "e" + i }, "Clicked"], [SNAPSHOT, {}, "same page"]]));
  fine("it scrolls down a long page", times(20, (i) => [[COMPUTER, { action: "scroll" }, "Scrolled"], [COMPUTER, { action: "screenshot" }, "picture " + "abcdefghijklmnopqrst"[i]]]));
  fine("it ticks off a plan while it reads", times(20, (i) => [["Read", { file_path: "f" + i }], ["mcp__app__update_plan", { advance: true }, "ok"]]));
  fine("its editor is an MCP tool", times(20, (i) => [["mcp__serena__replace_symbol_body", { name: "f", body: "x" + i }, "ok"], ["Bash", { command: "npm test" }]]));
});

test("but doing the same outside again and again still is", () => {
  const stopped = (why: string, steps: Parameters<typeof play>[0]) => assert.ok(play(steps).includes("stop"), why);
  stopped("the same click, and the page stays as it was", times(20, () => [[CLICK, { ref: "e1" }, "Clicked"], [SNAPSHOT, {}, "page"]]));
  stopped("only the time and an id in the answer change", times(20, (i) => [["mcp__db__query", { sql: "select 1" }, `failed at 10:${10 + i}, request 3f2a9c${10 + i}-aa`]]));
  stopped("a tool that says nothing back", times(20, () => [["mcp__db__query", { sql: "select 1" }]]));
  assert.equal(play(times(8, (i) => [["mcp__db__query", { sql: "select 1" }, "a"], ["Bash", { command: "npm test" }], ["Read", { file_path: "f" + i }]])).at(-2), "ask", "news from outside doesn't excuse the same test run");
});

test("waiting for sub-agents is never a loop, also when Codex glues a name in front", () => {
  const w = new LoopWatch(8);
  for (const tool of ["wait_agent", "multi_agent_v1wait_agent", "multi_agent_v1__wait_agent", "list_agents", "multi_agent_v1list_agents", "wait", "mcp__playwright__browser_wait_for"]) {
    for (let i = 0; i < 12; i++) assert.equal(w.count("a", tool, { ids: ["x"] }), 0, tool);
  }
  w.count("a", "multi_agent_v1spawn_agent", { message: "go" });
  assert.equal(w.count("a", "multi_agent_v1spawn_agent", { message: "go" }), 2, "starting the same one again is");
});

test("an edit, its undo and the edit again are not progress", () => {
  const edit = (from: string, to: string): [string, object] => ["Edit", { file_path: "a.ts", old_string: from, new_string: to }], run: [string, object] = ["Bash", { command: "npm test" }];
  const steps = play(times(12, (i) => [i % 2 ? edit("y", "x") : edit("x", "y"), run]));
  assert.ok(steps.includes("advise") && steps.includes("stop"));
  assert.deepEqual(play(times(12, (i) => [edit("x" + i, "y"), run, edit("y", "x" + i), run])).filter(Boolean), [], "trying something else each time is");
});

test("a longer circle counts when it's exactly the same round", () => {
  const round = (size: number, n: number) => times(n, () => times(size, (i) => [["Read", { file_path: "f" + i }] as [string, object]]));
  for (const size of [1, 3, 5, 8, 12]) {
    const steps = play(round(size, 11));
    assert.equal(steps.at(-1), "stop", `${size} calls, the 11th time`);
    assert.ok(steps.slice(0, size * 7).every((s) => !s || s === "advise"), `${size} calls: nobody steps in before the 8th time`);
  }
  assert.ok(!play(round(13, 20)).some((s) => s === "stop"), "too long to call it a circle");
  assert.deepEqual(play(times(30, (i) => times(6, (j) => [["Read", { file_path: `f${i}-${j}` }] as [string, object]]))).filter(Boolean), []);
});

test("an agent is advised once about a call, until it gets somewhere", () => {
  const w = new LoopWatch(8), run = (command: string) => { w.count("a", "Bash", { command }); return w.needsAdvice("a"); };
  assert.deepEqual([run("a"), run("a"), run("b"), run("a")], [true, false, true, false]);
  run("sed -i s/x/y/ f");
  assert.equal(run("a"), true);
  assert.equal(w.needsAdvice("nobody"), false);
});

test("a call outside that keeps failing is a loop, whatever small things happen in between", () => {
  const query: [string, object, unknown] = ["mcp__db__query", { sql: "select 1" }, new Error("no connection")];
  assert.equal(play(times(8, (i) => [query, ["Read", { file_path: "f" + i }]])).at(-2), "ask");
  assert.deepEqual(play(times(20, (i) => [["mcp__db__query", { sql: "select 1" }, "ok"], ["Read", { file_path: "f" + i }]])).filter(Boolean), [], "one that works isn't");
  const repaired = play([...times(7, () => [query]), ["Edit", { file_path: "db.ts", new_string: "fixed" }], query]);
  assert.equal(repaired.at(-1), null, "an edit starts over");
  assert.deepEqual(play([...times(2, () => [query]), ["mcp__db__query", { sql: "select 1" }, "ok"], ["Read", { file_path: "f" }], ["mcp__db__query", { sql: "select 1" }, "ok"]]).filter(Boolean), [], "it works again");
});

test("numbers that move are news, the time isn't", () => {
  const status = (answer: (i: number) => string) => play(times(20, (i) => [["mcp__ci__job", { id: 1 }, answer(i)] as [string, object, unknown]]));
  assert.deepEqual(status((i) => `building, ${i * 5}% done`).filter(Boolean), []);
  assert.deepEqual(status((i) => `${i} of 20 files`).filter(Boolean), []);
  for (const same of [(i: number) => `building for ${i}m ${i * 2}s`, (i: number) => `2027-01-01T10:${10 + i}:07.12Z building`, (i: number) => `building, ${1_800_000_000 + i}`, (i: number) => `building, took ${i * 7} ms`, () => "building"]) {
    assert.ok(status(same).includes("stop"), same(3));
  }
});

test("an editor outside is known by its name, however it's written", () => {
  for (const tool of ["mcp__fs__write_file", "mcp__fs__fileWrite", "mcp__serena__insert_after_symbol", "mcp__ide__applyEdit", "str_replace_editor", "create_file"]) {
    assert.deepEqual(play(times(12, (i) => [[tool, { text: "x" + i }, "ok"], ["Bash", { command: "npm test" }]])).filter(Boolean), [], tool);
  }
  for (const tool of ["mcp__x__rewrite_history_view", "mcp__x__update_plan", "mcp__x__credits", "mcp__removals__list"]) {
    assert.ok(play(times(12, (i) => [[tool, { n: i }, "ok"], ["Bash", { command: "npm test" }]])).includes("stop"), tool);
  }
});

test("what stands in quotes isn't a command, and a long one is read quickly", () => {
  const edits = (command: string) => { // an edit starts the count again
    const w = new LoopWatch(8);
    w.count("s:a", "Read", { file_path: "a.ts" });
    w.count("s:a", "Bash", { command });
    return w.count("s:a", "Read", { file_path: "a.ts" }) === 1;
  };
  for (const command of ["rm a.txt", `echo 'x' && rm a.txt`, `echo "a \\" b" > c.txt`, `echo it's; rm a.txt`, `echo \\" ; rm a.txt`, `grep "x" a && sed -i s/a/b/ c`]) assert.ok(edits(command), command);
  for (const command of ["ls", `echo 'rm a.txt'`, `echo "sed -i x"`, `echo "a \\" rm b"`, `grep -n '> x' a.ts`, `git log --grep="mv a b"`]) assert.ok(!edits(command), command);
  for (const part of [`\\"`, `"`, `'`, `\\`, `'"`, `"\\`, "sed -n ", "sed -", "x > ", ">", "cargo ", " ", "&&", "git "]) {
    const began = performance.now();
    edits(part.repeat(100_000));
    const ms = performance.now() - began;
    assert.ok(ms < 1000, `${part}: ${Math.round(ms)} ms`);
  }
});
