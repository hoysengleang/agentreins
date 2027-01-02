// Every tool's words, turned into one language. The examples are the ones from each tool's own docs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { translate, voiceOf } from "../../src/events/dialects.js";
import { normalizeHook } from "../../src/events/normalize.js";

/** What the office makes of an event: who, what, with which tool, in one line. */
const heard = (voice: string, raw: object, asked = {}) => {
  const t = translate(voice, raw, asked);
  if (!t) return null;
  const { session_id, agent_id, agent_type, type, tool, summary } = normalizeHook(t, voice);
  return Object.fromEntries(Object.entries({ session_id, agent_id, agent_type, type, tool, summary }).filter(([, v]) => v !== undefined));
};
const lead = (session_id: string, type: string, more = {}) => ({ session_id, agent_id: "main", type, ...more });

test("Claude Code and Codex are taken as they are", () => {
  const raw = { session_id: "s", hook_event_name: "PreToolUse", tool_name: "Bash", tool_input: { command: "ls" } };
  assert.equal(translate("claude-code", raw), raw);
  assert.equal(translate("codex", raw), raw);
});

test("Codex's tools for sub-agents lose the group name it glues in front", () => {
  const name = (tool_name: string) => translate("codex", { hook_event_name: "PreToolUse", tool_name })!.tool_name;
  assert.equal(name("multi_agent_v1wait_agent"), "wait_agent", "seen in Codex 0.147");
  assert.equal(name("collaborationfollowup_task"), "followup_task");
  for (const own of ["spawn_agent", "wait_agent", "mcp__office__wait_agent", "await_agents", "apply_patch"]) assert.equal(name(own), own);
});

test("Gemini CLI", () => {
  const g = (hook_event_name: string, more = {}) => heard("gemini", { session_id: "g1", transcript_path: "/t.json", cwd: "/p", timestamp: "2026-12-31T10:00:00Z", hook_event_name, ...more });
  assert.deepEqual(g("BeforeAgent", { prompt: "Fix the login" }), lead("g1", "prompt", { summary: "Fix the login" }));
  assert.deepEqual(g("BeforeTool", { tool_name: "run_shell_command", tool_input: { command: "npm test", description: "Run tests" } }), lead("g1", "tool_call", { tool: "Bash", summary: "npm test" }));
  assert.deepEqual(g("BeforeTool", { tool_name: "replace", tool_input: { file_path: "/p/a.ts", old_string: "a", new_string: "b" } }), lead("g1", "tool_call", { tool: "Edit", summary: "a.ts" }));
  assert.deepEqual(g("AfterTool", { tool_name: "read_file", tool_input: { absolute_path: "/p/a.ts" }, tool_response: { llmContent: "x" } }), lead("g1", "tool_result", { tool: "Read", summary: "a.ts" }));
  assert.equal(g("AfterTool", { tool_name: "read_file", tool_input: { file_path: "/p/no" }, tool_response: { error: { message: "not found" } } })!.type, "tool_error");
  assert.equal(g("AfterAgent", { prompt: "Fix the login", prompt_response: "Done" })!.type, "stop");
  assert.equal(g("SessionEnd", { reason: "exit" })!.type, "session_end");
  assert.equal(g("BeforeModel", { llm_request: {} }), null, "nothing in it for us");
  assert.equal(g("BeforeTool", { tool_name: "mcp_shop_find", tool_input: { id: "7" } })!.tool, "mcp_shop_find", "tools we don't know keep their name");
});

test("Cursor", () => {
  const c = (hook_event_name: string, more = {}) => heard("cursor", { conversation_id: "c1", generation_id: "g", cursor_version: "4.0", workspace_roots: ["/p"], user_email: "someone@example.com", hook_event_name, ...more });
  assert.deepEqual(c("beforeSubmitPrompt", { prompt: "Fix it", attachments: [] }), lead("c1", "prompt", { summary: "Fix it" }));
  assert.deepEqual(c("preToolUse", { tool_name: "Shell", tool_input: { command: "npm test", working_directory: "/p" }, tool_use_id: "t1", cwd: "/p" }), lead("c1", "tool_call", { tool: "Bash", summary: "npm test" }));
  assert.equal(c("PreToolUse", { tool_name: "Read", tool_input: { path: "/p/a.ts" } })!.summary, "a.ts", "its folder is the first of its workspace");
  assert.equal(c("postToolUseFailure", { tool_name: "Shell", tool_input: { command: "x" }, error_message: "no", failure_type: "error" })!.type, "tool_error");
  assert.deepEqual(c("subagentStart", { conversation_id: "c9", parent_conversation_id: "c1", subagent_id: "a1", subagent_type: "explore", task: "Map the cart" }), { session_id: "c1", agent_id: "a1", agent_type: "explore", type: "agent_start" });
  assert.deepEqual(c("sessionEnd", { conversation_id: undefined, session_id: "c1", reason: "user_close" }), lead("c1", "session_end", { summary: "user_close" }));
  assert.equal(c("afterAgentThought", { text: "hm" }), null);
});

test("Copilot CLI", () => {
  const c = (hook_event_name: string, more = {}) => heard("copilot", { session_id: "p1", timestamp: "2026-12-31T10:00:00Z", cwd: "/p", hook_event_name, ...more });
  assert.deepEqual(c("UserPromptSubmit", { prompt: "Fix it" }), lead("p1", "prompt", { summary: "Fix it" }));
  assert.deepEqual(c("PreToolUse", { tool_name: "Edit", tool_input: { path: "/p/a.ts", old_str: "a", new_str: "b" }, agent_id: "a1", agent_type: "explore" }), { session_id: "p1", agent_id: "a1", agent_type: "explore", type: "tool_call", tool: "Edit", summary: "a.ts" });
  assert.deepEqual(translate("copilot", { hook_event_name: "PreToolUse", session_id: "p1", tool_name: "Edit", tool_input: '{"path":"/p/a.ts","old_str":"a","new_str":"b"}' })!.tool_input, { file_path: "/p/a.ts", old_string: "a", new_string: "b" }, "also as JSON text");
  assert.deepEqual(c("SubagentStop", { agent_id: "a1", agent_name: "explore", last_assistant_message: "done" }), { session_id: "p1", agent_id: "a1", agent_type: "explore", type: "agent_stop" });
});

test("Qwen Code", () => {
  const q = (hook_event_name: string, more = {}) => heard("qwen", { session_id: "q1", transcript_path: "/t", cwd: "/p", timestamp: "x", permission_mode: "default", hook_event_name, ...more });
  assert.deepEqual(q("PreToolUse", { tool_name: "run_shell_command", tool_input: { command: "ls" }, tool_use_id: "1", agent_id: "a1" }), { session_id: "q1", agent_id: "a1", type: "tool_call", tool: "Bash", summary: "ls" });
  assert.deepEqual(q("SubagentStart", { agent_id: "a1", agent_type: "Explorer" }), { session_id: "q1", agent_id: "a1", agent_type: "Explorer", type: "agent_start" });
  assert.equal(q("PermissionRequest", { tool_name: "write_file", tool_input: { file_path: "/p/a.ts", content: "x" } })!.tool, "Write");
});

test("Factory Droid: a sub-agent has a session of its own, and says who called it", () => {
  const d = (hook_event_name: string, more = {}) => heard("droid", { session_id: "d1", transcript_path: "/t", cwd: "/p", permission_mode: "off", hook_event_name, ...more });
  assert.deepEqual(d("PreToolUse", { tool_name: "Execute", tool_input: { command: "ls" } }), lead("d1", "tool_call", { tool: "Bash", summary: "ls" }));
  assert.equal(d("PreToolUse", { tool_name: "Create", tool_input: { file_path: "/p/a", content: "x" } })!.tool, "Write");
  assert.equal(d("SessionStart", { source: "startup" }), null, "a lead: we hear of it with its first prompt");
  assert.deepEqual(d("SessionStart", { session_id: "d2", calling_session_id: "d1", source: "startup" }), { session_id: "d1", agent_id: "d2", type: "agent_start" });
  assert.deepEqual(d("SubagentStop", { session_id: "d2", calling_session_id: "d1" }), { session_id: "d1", agent_id: "d2", type: "agent_stop" });
});

test("Goose", () => {
  const g = (event: string, more = {}) => heard("goose", { session_id: "o1", event, ...more });
  assert.deepEqual(g("UserPromptSubmit", { message: "Fix it", matcher_context: "Fix it" }), lead("o1", "prompt", { summary: "Fix it" }));
  assert.deepEqual(g("PreToolUse", { tool_name: "shell", tool_input: { command: "ls" }, working_dir: "/p", tool_call_id: "1" }), lead("o1", "tool_call", { tool: "Bash", summary: "ls" }));
  assert.equal(g("PreToolUse", { tool_name: "developer__shell", tool_input: { command: "ls" } })!.tool, "Bash", "how older versions spell it");
  assert.deepEqual(translate("goose", { event: "PreToolUse", session_id: "o1", tool_name: "edit", tool_input: { path: "a.ts", before: "a", after: "b" } })!.tool_input, { file_path: "a.ts", old_string: "a", new_string: "b" });
});

test("Cursor and Copilot are recognised when they run Claude Code's hooks", () => {
  assert.equal(voiceOf("claude", { session_id: "s", transcript_path: "/t", cwd: "/p", hook_event_name: "PreToolUse" }), "claude-code");
  assert.equal(voiceOf("claude", { conversation_id: "c", cursor_version: "4.0", transcript_path: null, hook_event_name: "preToolUse" }), "cursor");
  assert.equal(voiceOf("claude", { session_id: "s", timestamp: "2026-12-31T10:00:00Z", cwd: "/p", hook_event_name: "PreToolUse" }), "copilot");
  assert.equal(voiceOf("codex", { cursor_version: "x" }), "codex");
  assert.equal(voiceOf("any", { cursor_version: "x" }), "any");
});

test("an own agent needs only a few plain words", () => {
  const a = (raw: object, asked: object = { agent: "My bot", project: "shop", session: "s1" }) => heard("any", raw, asked);
  assert.deepEqual(a({ event: "prompt", text: "Fix the login" }), lead("s1", "prompt", { summary: "Fix the login" }));
  assert.deepEqual(a({ event: "tool_call", tool: "shell", input: { command: "ls" } }), lead("s1", "tool_call", { tool: "Bash", summary: "ls" }));
  assert.deepEqual(a({ event: "Tool-Call", tool: "bash", input: "npm test" }), lead("s1", "tool_call", { tool: "Bash", summary: "npm test" }), "the input can be plain text");
  assert.deepEqual(a({ event: "tool_result", tool: "bash" }), lead("s1", "tool_result", { tool: "Bash" }));
  assert.deepEqual(a({ event: "subagent_start", subagent: 0, role: "tester", task: "Run the tests" }), { session_id: "s1", agent_id: "0", agent_type: "tester", type: "agent_start" });
  assert.equal(a({ event: "turn_end", subagent: "x" })!.type, "agent_stop", "a sub-agent that ends its turn is done");
  assert.equal(a({ event: "turn_end" })!.type, "stop");
  assert.equal(a({ event: "session_end" })!.type, "session_end");
  assert.deepEqual(a({ event: "prompt", text: "hi" }, { agent: "My bot", project: "shop" })!.session_id, "My-bot-shop", "one team per agent and project when it has no session");
  assert.equal(a({ event: "prompt", text: "hi", session: "a:b c" })!.session_id, "a-b-c", "the page writes session:agent, so no colon in either");
  assert.equal(translate("any", { event: "prompt", agent: "a\u202e\u0000b" + "x".repeat(99) })!.agent, "a b" + "x".repeat(37), "no invisible characters, and not too long");
  assert.equal(translate("any", { event: "prompt", cwd: "/home/me/shop" })!.project, "shop");
  assert.equal(translate("any", { event: "prompt" }, { agent: "bot" })!.project, "bot", "without a project or folder: its own floor");
});

test("a tool that only shares its name with one of Claude Code's keeps its own", () => {
  const tool = (name: string, input: unknown) => { const t = translate("any", { event: "tool_call", tool: name, input })!; return [t.tool_name, t.tool_input]; };
  assert.deepEqual(tool("create", { title: "New ticket" }), ["create", { title: "New ticket" }]);
  assert.deepEqual(tool("create", { path: "a.ts", content: "x" }), ["Write", { file_path: "a.ts", content: "x" }]);
  assert.deepEqual(tool("list", { status: "open" }), ["list", { status: "open" }]);
  assert.deepEqual(tool("list", {}), ["LS", {}]);
  assert.deepEqual(tool("execute", { trade: 1 }), ["execute", { trade: 1 }]);
  assert.deepEqual(tool("bash", { command: ["npm", "test"] }), ["Bash", { command: "npm test" }]);
  assert.deepEqual(tool("patch", { path: "a", old_string: "1", new_string: "2" }), ["Edit", { file_path: "a", old_string: "1", new_string: "2" }]);
  assert.deepEqual(tool("patch", { mode: "patch", patch: "*** Begin Patch" }), ["apply_patch", { mode: "patch", command: "*** Begin Patch" }]);
  assert.deepEqual(tool("delegate_task", { tasks: [{ goal: "One" }, { goal: "Two" }] })[1], { tasks: [{ goal: "One" }, { goal: "Two" }], description: "One; Two" });
  assert.deepEqual(tool("web_extract", { urls: ["https://a.example", "https://b.example"] })[0], "WebFetch");
  assert.deepEqual(tool("weird", 5), ["weird", { input: "5" }]);
  assert.deepEqual(tool("weird", [1]), ["weird", { input: [1] }]);
});

test("a wrong event says what is wrong", () => {
  const wrong = (raw: unknown, says: RegExp) => assert.throws(() => translate("any", raw as object), says);
  wrong([], /one JSON object/);
  wrong({}, /"event" is missing. Use one of: prompt, tool_call/);
  wrong({ event: "constructor" }, /Unknown event "constructor"/);
  wrong({ event: "tool_call" }, /needs "tool"/);
  wrong({ event: "subagent_start" }, /needs "subagent"/);
});
