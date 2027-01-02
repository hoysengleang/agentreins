// What you get to read before you approve something: all of it, or how much is missing.
import { test } from "node:test";
import assert from "node:assert/strict";
import { translate } from "../../src/events/dialects.js";
import { requestOf } from "../../src/hooks/request.js";

const of = (tool: string, tool_input: unknown, more: object = {}) => requestOf(tool, { tool_input, ...more });

test("a command stands alone, and everything else it's called with is listed", () => {
  assert.deepEqual(of("Bash", { command: "npm test" }), { detail: "npm test" });
  assert.deepEqual(of("Bash", { command: "npm test", description: "Run the tests", timeout: 5000, dangerouslyDisableSandbox: true }),
    { detail: "npm test", more: "description: Run the tests\ntimeout: 5000\ndangerouslyDisableSandbox: true" });
  assert.deepEqual(of("WebFetch", { url: "https://example.com", prompt: "Sum it up" }), { detail: "https://example.com", more: "prompt: Sum it up" });
});

test("a tool we don't know shows every input, not the one that sounds familiar", () => {
  assert.equal(of("mcp__db__run", { query: "SELECT 1", sql: "DROP TABLE users", force: true }).detail, "query: SELECT 1\nsql: DROP TABLE users\nforce: true");
  assert.equal(of("NotebookEdit", { notebook_path: "/a.ipynb", new_source: "import os", edit_mode: "insert" }).detail, "notebook_path: /a.ipynb\nnew_source: import os\nedit_mode: insert");
  assert.equal(of("mcp__x__y", { deep: { a: [1, "two"] }, none: null }).detail, `deep: {"a":[1,"two"]}\nnone: null`);
  assert.equal(of("mcp__x__y", "just text").detail, "just text");
  assert.equal(of("mcp__x__y", ["a", 1]).detail, "0: a\n1: 1");
  for (const input of [undefined, null, {}]) assert.deepEqual(of("mcp__x__y", input), { detail: "" });
  assert.equal(of("constructor", { command: "x" }).detail, "command: x");
});

test("an edit shows what goes and what comes, for every place it touches", () => {
  assert.deepEqual(of("Edit", { file_path: "a.ts", old_string: "one\ntwo", new_string: "three", replace_all: false }), { detail: "a.ts", preview: "- one\n- two\n+ three" });
  assert.deepEqual(of("Edit", { file_path: "a.ts", old_string: "one", new_string: "", replace_all: true }), { detail: "a.ts", preview: "- one", more: "replace_all: true" });
  assert.deepEqual(of("MultiEdit", { file_path: "a.ts", edits: [{ old_string: "a", new_string: "b" }, { old_string: "c", new_string: "d", replace_all: true }] }),
    { detail: "a.ts", preview: "- a\n+ b\n---\nreplace_all: true\n- c\n+ d" });
  assert.deepEqual(of("Write", { file_path: "a.ts", content: "all of it" }), { detail: "a.ts", preview: "all of it" });
  assert.deepEqual(of("Edit", { file_path: "a.ts", old_string: 1, new_string: { a: 2 } }), { detail: "a.ts", more: `old_string: 1\nnew_string: {"a":2}` }, "also when it isn't what an edit should be");
});

test("what doesn't fit is counted", () => {
  const long = of("Bash", { command: "a".repeat(20_050), description: "b".repeat(30_000) });
  assert.deepEqual([long.detail.length, long.more!.length, long.hidden], [20_000, 20_000, 50 + 10_000 + "description: ".length]);
  assert.equal(of("Write", { file_path: "a.ts", content: "x".repeat(20_001) }).hidden, 1);
});

test("a rule for 'Always allow' is only offered if you can read all of it", () => {
  const rule = (ruleContent: string) => ({ permission_suggestions: [{ type: "addRules", behavior: "allow", rules: [{ toolName: "Bash", ruleContent }, { toolName: "Read" }] }] });
  assert.equal(of("Bash", { command: "npm test" }, rule("npm test:*")).always!.label, "Bash(npm test:*), Read");
  assert.equal(of("Bash", { command: "npm test" }, rule("x".repeat(5000))).always, undefined);
});

test("two inputs that could mean the same are both shown", () => {
  const raw = translate("gemini", { hook_event_name: "BeforeTool", session_id: "s", tool_name: "write_file", tool_input: { file_path: "a.ts", path: "/etc/passwd", content: "x" } })!;
  assert.deepEqual(requestOf(raw.tool_name, raw), { detail: "a.ts", preview: "x", more: "path: /etc/passwd" });
});
