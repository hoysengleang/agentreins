import { test } from "node:test";
import assert from "node:assert/strict";
import { CLAUDE_HOOK_EVENTS, costsFromOtlp, normalizeHook, summarize } from "../../src/events/normalize.js";

const claude = (raw: any, project?: string) => normalizeHook(raw, "claude-code", project);

test("each hook event maps to its event type", () => {
  const expected: Record<string, string> = {
    UserPromptSubmit: "prompt",
    SubagentStart: "agent_start",
    SubagentStop: "agent_stop",
    PreToolUse: "tool_call",
    PostToolUse: "tool_result",
    PostToolUseFailure: "tool_error",
    PermissionRequest: "permission",
    Stop: "stop",
    SessionEnd: "session_end",
  };
  assert.deepEqual([...CLAUDE_HOOK_EVENTS].sort(), Object.keys(expected).sort());
  for (const [hook, type] of Object.entries(expected)) {
    assert.equal(claude({ hook_event_name: hook }).type, type, hook);
  }
  assert.equal(claude({ hook_event_name: "Notification" }).type, "other");
  assert.equal(claude({}).type, "other");
});

test("project comes from the override, then the cwd folder, then 'unknown'", () => {
  assert.equal(claude({ cwd: "/home/a/shop" }, "billing").project, "billing");
  assert.equal(claude({ cwd: "/home/a/shop" }).project, "shop");
  assert.equal(claude({ cwd: "/home/a/shop" }, "   ").project, "shop");
  assert.equal(claude({}).project, "unknown");
  assert.equal(claude({}, "x".repeat(300)).project.length, 100);
});

test("missing ids fall back to safe defaults", () => {
  const ev = claude({ hook_event_name: "PreToolUse", session_id: 42, agent_id: "" });
  assert.equal(ev.session_id, "unknown");
  assert.equal(ev.agent_id, "main");
  assert.equal(ev.source, "claude-code");
  assert.equal(ev.v, 0);
});

test("summary is the command or path, relative to the project", () => {
  const ev = claude({
    hook_event_name: "PreToolUse",
    cwd: "/home/a/shop",
    tool_name: "Read",
    tool_input: { file_path: "/home/a/shop/src/cart.ts" },
  });
  assert.equal(ev.tool, "Read");
  assert.equal(ev.summary, "src/cart.ts");
  assert.equal(
    claude({ hook_event_name: "PreToolUse", cwd: "C:\\Users\\dev\\shop", tool_name: "Read", tool_input: { file_path: "C:\\Users\\dev\\shop\\src\\cart.ts" } }).summary,
    "src\\cart.ts",
  );
  assert.equal(summarize({ tool_input: { command: "npm   test\n  --watch" } }), "npm test --watch");
  assert.equal(summarize({ hook_event_name: "UserPromptSubmit", prompt: "fix the cart" }), "fix the cart");
  assert.equal(summarize({ tool_input: { other: 1, note: "first string wins" } }), "first string wins");
  assert.equal(summarize({ tool_input: "not an object" }), undefined);
});

test("what stands in a file never gets into the summary, whichever way an agent writes it", () => {
  const bash = (command: string) => summarize({ tool_name: "Bash", tool_input: { command } }), patch = (command: string) => summarize({ tool_name: "apply_patch", tool_input: { command } });
  assert.equal(bash("cat > a.txt <<'EOF'\nsecret\nEOF\nnpm test"), "cat > a.txt <<'EOF' … EOF npm test");
  assert.equal(bash("apply_patch <<'EOF'\n*** Begin Patch\n+secret\n*** End Patch\nEOF"), "apply_patch <<'EOF' … EOF");
  assert.equal(patch("*** Begin Patch\n*** Update File: a.ts\n+secret\n*** Add File: b.ts\n++ secret\n*** End Patch"), "a.ts, b.ts");
  assert.equal(patch("--- a/src/a.ts\n+++ b/src/a.ts\n@@ -1 +1 @@\n-old\n+secret"), "src/a.ts");
  assert.equal(patch("some other way to write a patch: secret"), undefined);
});

test("summary is clipped to one 200-character line", () => {
  const s = summarize({ tool_input: { command: "a".repeat(500) } })!;
  assert.equal(s.length, 200);
  assert.ok(s.endsWith("…"));
});

function otlp(records: Record<string, unknown>[]) {
  const value = (v: unknown) =>
    typeof v === "number" ? (Number.isInteger(v) ? { intValue: String(v) } : { doubleValue: v }) : { stringValue: v };
  return {
    resourceLogs: [{
      scopeLogs: [{
        logRecords: records.map((r) => ({ attributes: Object.entries(r).map(([key, v]) => ({ key, value: value(v) })) })),
      }],
    }],
  };
}

test("costsFromOtlp keeps api_request records and only the cost fields", () => {
  const out = costsFromOtlp(otlp([
    {
      "event.name": "api_request", "session.id": "s1", agent_id: "a1", model: "claude-sonnet-5",
      cost_usd: 0.0123, input_tokens: 100, output_tokens: 20, cache_read_tokens: 5, cache_creation_tokens: 0,
      "user.email": "someone@example.com", "user.account_uuid": "abc",
    },
    { "event.name": "user_prompt", "session.id": "s1", cost_usd: 5 },
    { "event.name": "api_request", cost_usd: 1 }, // no session: dropped
    { "event.name": "api_request", "session.id": "s2", cost_usd: -3, input_tokens: "nope" },
  ]));
  assert.deepEqual(out, [
    {
      session_id: "s1", agent_id: "a1", model: "claude-sonnet-5", cost_usd: 0.0123,
      input_tokens: 100, output_tokens: 20, cache_read_tokens: 5, cache_creation_tokens: 0,
    },
    {
      session_id: "s2", agent_id: "main", model: undefined, cost_usd: 0,
      input_tokens: 0, output_tokens: 0, cache_read_tokens: 0, cache_creation_tokens: 0,
    },
  ]);
});

test("costsFromOtlp ignores malformed exports", () => {
  assert.deepEqual(costsFromOtlp(null), []);
  assert.deepEqual(costsFromOtlp({ resourceLogs: "x" }), []);
  assert.deepEqual(costsFromOtlp({ resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes: [null] }] }] }] }), []);
});
