// Anybody on this computer can send the office something, and so can an agent that reads a bad web page. Whatever it is, the
// office has to stay open: while it's closed, no brake works.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readLog } from "../../src/events/codex-usage.js";
import { office, quiet, tempDir } from "../helpers.js";

quiet();
/** What the office has printed since, as one text. */
const printed = () => [console.log, console.warn, console.error].flatMap((f) => (f as any).mock.calls.map((c: any) => c.arguments.map(String).join(" "))).join("\n");

test("an address that isn't one is refused", async () => {
  const o = await office();
  try {
    for (const path of ["//", "//[", "///", "//a:b:c", "http://["]) for (const method of ["GET", "POST"]) assert.equal((await o.call(method, path)).status, 400, method + " " + path);
    assert.equal((await o.call("GET", "//", undefined, { host: "evil.example" })).status, 403, "who asks comes first");
    assert.equal((await o.call("GET", "/api/health")).status, 200);
  } finally { o.close(); }
});

test("what an agent says about itself is saved short", async () => {
  const dbPath = join(tempDir(), "h.db"), o = await office({ dbPath }), huge = "x".repeat(200_000);
  try {
    for (const door of ["claude", "codex", "gemini", "any?agent=me"]) for (const hook_event_name of ["UserPromptSubmit", "SubagentStart", "PreToolUse"]) {
      const event = door.startsWith("any") ? { event: "tool_call", tool: huge, session: huge, subagent: huge, role: huge, task: huge, model: huge, cost_usd: 1 } : {};
      assert.equal((await o.call("POST", "/hooks/" + door, { hook_event_name, session_id: door + huge, agent_id: hook_event_name + huge, agent_type: huge, tool_name: huge, cwd: "/" + huge, model: huge, ...event })).status, 200);
    }
    const floors = await o.get("/api/projects");
    assert.equal(floors.reduce((n: number, p: any) => n + p.sessions, 0), 4, "all of it came in");
    assert.ok(JSON.stringify(floors).length < 5000);
    assert.ok(statSync(dbPath).size + statSync(dbPath + "-wal").size < 1_000_000, "12 events");
  } finally { o.close(); }
});

test("nothing it's sent can steer the terminal it runs in", async () => {
  const o = await office(), evil = "\u001b]0;owned\u0007\u001b[2J\u202e";
  try {
    await o.call("POST", "/hooks/claude", evil);
    await o.call("POST", "/hooks/claude", { session_id: "t", cwd: [evil], hook_event_name: "UserPromptSubmit", prompt: evil });
    await o.call("POST", "/v1/logs", `{"${evil}`);
    await o.call("POST", "/v1/logs", "x", { "content-type": "text/\u009b2Jevil" });
    await o.call("POST", "/api/stop", evil);
    const said = printed();
    for (const about of [/bad hook input/, /bad telemetry/, /ignoring telemetry/]) assert.match(said, about);
    assert.doesNotMatch(said.replace(/\u001b\[\d+m/g, ""), /[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202e]/);
  } finally { o.close(); }
});

test("a Codex log can be named by anyone, so only a real one is read, and never for long", { timeout: 20_000 }, async () => {
  const dir = tempDir(), got: number[] = [], keep = (l: Buffer) => void got.push(l.length), at = (name: string) => join(dir, name + ".jsonl");
  mkdirSync(at("folder"));
  await assert.rejects(readLog(at("folder"), 0, keep), /isn't a plain file/);
  if (process.platform !== "win32") {
    spawnSync("mkfifo", [at("pipe")]);
    await assert.rejects(readLog(at("pipe"), 0, keep), /isn't a plain file/, "nobody will ever write in it");
  }
  writeFileSync(at("endless"), "one\n");
  truncateSync(at("endless"), 100 << 20); // no end of a line in there
  await assert.rejects(readLog(at("endless"), 0, keep), /isn't one of Codex's logs/);
  writeFileSync(at("picture"), `one\n${"x".repeat(6 << 20)}\nthree\n`);
  got.length = 0;
  assert.equal(await readLog(at("picture"), 0, keep), (6 << 20) + 11);
  assert.deepEqual(got, [3, 5], "a line that long holds no counts, so it's skipped");
});

test("a question only shows words that were cleaned, and is saved as one short line", async () => {
  const o = await office(), close = await o.page(), secret = "print('API_KEY=abcdefghijklmnop')";
  try {
    const held = o.call("POST", "/hooks/claude?project=ask", { session_id: "q", hook_event_name: "PermissionRequest", tool_name: "NotebookEdit", tool_input: { notebook_path: "/tmp/ask/a.ipynb", new_source: secret }, cwd: "/tmp/ask" });
    const q = await o.question("q");
    assert.equal(q.detail, `notebook_path: /tmp/ask/a.ipynb\nnew_source: ${secret}`);
    await o.call("POST", "/api/decide", { id: q.id, choice: "deny" });
    await held;
    const events = await o.events("ask");
    assert.deepEqual(events.map((e) => [e.type, e.summary]), [["permission", "a.ipynb"], ["approval", "a.ipynb"]]);
  } finally { close(); o.close(); }
});
