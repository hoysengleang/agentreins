// Any agent, end to end: its own events go in at its own address, and what comes out is what its docs say it understands.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { office, quiet, type Res } from "../helpers.js";

quiet();
let o: Awaited<ReturnType<typeof office>>;
before(async () => { o = await office(); });
after(() => o.close());

const NOW = "2026-12-31T10:00:00Z";
type Kind = "prompt" | "call" | "result" | "end";
/** How each tool says the same four things, by its docs. `n` makes a call one of its own. */
const TOOLS: Record<string, { door: string; quiet: string; say: (session: string, kind: Kind, text: string, n: number) => object; refused: (r: any) => string | undefined; advised?: (r: any) => string | undefined; ended?: (r: any) => boolean }> = {
  gemini: {
    door: "gemini", quiet: "{}",
    say: (session_id, kind, text) => ({
      session_id, cwd: "/tmp/shop", timestamp: NOW, transcript_path: "/t",
      ...(kind === "prompt" ? { hook_event_name: "BeforeAgent", prompt: text } : kind === "end" ? { hook_event_name: "AfterAgent" }
        : { hook_event_name: kind === "call" ? "BeforeTool" : "AfterTool", tool_name: "run_shell_command", tool_input: { command: text }, ...(kind === "result" ? { tool_response: { llmContent: "x" } } : {}) }),
    }),
    refused: (r) => (r.decision === "deny" ? r.reason : undefined),
    advised: (r) => r.hookSpecificOutput?.additionalContext,
    ended: (r) => r.continue === false && typeof r.stopReason === "string",
  },
  cursor: {
    door: "cursor", quiet: "",
    say: (conversation_id, kind, text, n) => ({
      conversation_id, generation_id: "g", cursor_version: "4", workspace_roots: ["/tmp/shop"], user_email: "someone@example.com",
      ...(kind === "prompt" ? { hook_event_name: "beforeSubmitPrompt", prompt: text } : kind === "end" ? { hook_event_name: "stop", status: "completed" }
        : { hook_event_name: kind === "call" ? "preToolUse" : "postToolUse", tool_name: "Shell", tool_input: { command: text }, tool_use_id: `t${n}`, cwd: "/tmp/shop" }),
    }),
    refused: (r) => (r.permission === "deny" && r.user_message ? r.agent_message : undefined),
    advised: (r) => r.additional_context,
  },
  copilot: {
    door: "copilot", quiet: "",
    say: (session_id, kind, text) => ({
      session_id, cwd: "/tmp/shop", timestamp: NOW,
      ...(kind === "prompt" ? { hook_event_name: "UserPromptSubmit", prompt: text } : kind === "end" ? { hook_event_name: "Stop" }
        : { hook_event_name: kind === "call" ? "PreToolUse" : "PostToolUse", tool_name: "Bash", tool_input: { command: text } }),
    }),
    refused: (r) => (r.permissionDecision === "deny" && !r.hookSpecificOutput ? r.permissionDecisionReason : undefined),
    advised: (r) => r.additionalContext,
  },
  qwen: {
    door: "qwen", quiet: "",
    say: (session_id, kind, text, n) => ({
      session_id, cwd: "/tmp/shop", timestamp: NOW, transcript_path: "/t", permission_mode: "default",
      ...(kind === "prompt" ? { hook_event_name: "UserPromptSubmit", prompt: text } : kind === "end" ? { hook_event_name: "Stop" }
        : { hook_event_name: kind === "call" ? "PreToolUse" : "PostToolUse", tool_name: "run_shell_command", tool_input: { command: text }, tool_use_id: `t${n}` }),
    }),
    refused: (r) => (r.hookSpecificOutput?.permissionDecision === "deny" ? r.hookSpecificOutput.permissionDecisionReason : undefined),
    advised: (r) => r.hookSpecificOutput?.additionalContext,
    ended: (r) => r.continue === false,
  },
  droid: {
    door: "droid", quiet: "",
    say: (session_id, kind, text) => ({
      session_id, cwd: "/tmp/shop", transcript_path: "/t", permission_mode: "off",
      ...(kind === "prompt" ? { hook_event_name: "UserPromptSubmit", prompt: text } : kind === "end" ? { hook_event_name: "Stop" }
        : { hook_event_name: kind === "call" ? "PreToolUse" : "PostToolUse", tool_name: "Execute", tool_input: { command: text } }),
    }),
    refused: (r) => (r.hookSpecificOutput?.permissionDecision === "deny" ? r.hookSpecificOutput.permissionDecisionReason : undefined),
    advised: (r) => r.hookSpecificOutput?.additionalContext,
    ended: (r) => r.continue === false,
  },
  goose: {
    door: "goose", quiet: "",
    say: (session_id, kind, text, n) => ({
      session_id,
      ...(kind === "prompt" ? { event: "UserPromptSubmit", message: text } : kind === "end" ? { event: "Stop" }
        : { event: kind === "call" ? "PreToolUse" : "PostToolUse", tool_name: "shell", tool_input: { command: text }, working_dir: "/tmp/shop", tool_call_id: `t${n}` }),
    }),
    refused: (r) => (r.decision === "block" ? r.reason : undefined),
  },
  "My own bot": {
    door: "any", quiet: '{"do":"continue"}',
    say: (session, kind, text, n) => ({ session, agent: "My own bot", ...(kind === "prompt" ? { event: "prompt", text } : kind === "end" ? { event: "turn_end" } : { event: kind === "call" ? "tool_call" : "tool_result", tool: "bash", input: text, call: n }) }),
    refused: (r) => (r.do === "refuse" ? r.reason : undefined),
    advised: (r) => (r.do === "continue" ? r.note : undefined),
    ended: (r) => r.do === "stop",
  },
};

let calls = 0;
for (const [id, t] of Object.entries(TOOLS)) {
  const send = (session: string, kind: Kind, text = "", n = ++calls): Promise<Res> => o.call("POST", `/hooks/${t.door}?project=shop`, t.say(session, kind, text, n));
  const s = `${t.door}-1`, answer = (r: Res) => (r.body ? r.json() : {});

  test(`${id}: a team shows up under its own name, and hears what agentreins is`, async () => {
    const heard: string[] = [];
    for (const [kind, text] of [["prompt", "Fix the login"], ["call", "npm test"], ["result", "npm test"], ["call", "ls"], ["result", "ls"]] as [Kind, string][]) {
      const r = await send(s, kind, text), told = t.advised?.(answer(r));
      assert.equal(r.status, 200);
      if (told) heard.push(told); else assert.equal(r.body, t.quiet, `${kind}: nothing to say`);
    }
    assert.equal(heard.length, t.advised ? 1 : 0, "once, or never if it can't be told");
    if (heard.length) assert.match(heard[0], /installed agentreins/);
    const team = await o.team("shop", s);
    assert.deepEqual([team.source, team.task, team.agents[0].tool_calls, team.agents[0].status], [id, "Fix the login", 2, "running"]);
    await send(s, "end");
    assert.equal((await o.team("shop", s)).agents[0].status, "idle");
  });

  test(`${id}: the same call again and again gets advice, then a no, in words it understands`, async () => {
    await send(s, "prompt", "And now the tests");
    const refused: (string | undefined)[] = [], advice: (string | undefined)[] = [];
    for (let i = 1; i <= 8; i++) {
      const r = answer(await send(s, "call", "npm test"));
      refused.push(t.refused(r));
      advice.push(t.advised?.(r) ?? t.advised?.(answer(await send(s, "result", "npm test"))));
    }
    assert.deepEqual(refused.map(Boolean), [false, false, false, false, false, false, false, true]);
    assert.match(refused[7]!, /8th time/);
    if (t.advised) {
      assert.deepEqual(advice.slice(0, 7).map(Boolean), [false, false, false, true, false, false, false]);
      assert.match(advice[3]!, /4th time/);
    } else assert.match(refused[7]!, /installed agentreins/, "a tool that can't pass anything on reads it with its first no");
    const warned = (await o.events("shop")).filter((e) => e.session_id === s && e.decision === "advise").length;
    assert.equal(warned, t.advised ? 1 : 0, "the history only says it was warned if it was");
  });

  test(`${id}: Stop works, and the next prompt lifts it`, async () => {
    await send(s, "prompt", "Go on");
    assert.equal((await o.call("POST", "/api/stop", { session_id: s })).status, 200);
    const r = answer(await send(s, "call", "ls 1"));
    if (t.ended) assert.ok(t.ended(r), "its turn ends");
    if (id !== "My own bot") assert.match(t.refused(r)!, /Stopped from agentreins/, "and this call doesn't run");
    assert.equal((await o.team("shop", s)).agents[0].status, "stopped");
    const next = answer(await send(s, "call", "ls 2"));
    assert.ok(t.refused(next) || t.ended?.(next), "every call, until the user says something new");
    await send(s, "prompt", "Carry on");
    assert.equal(t.refused(answer(await send(s, "call", "ls 3"))), undefined);
    assert.equal((await o.team("shop", s)).agents[0].status, "running");
  });
}

test("a Codex lead may wait for its sub-agent as often as it likes", async () => {
  const wait = (hook_event_name: string) => o.call("POST", "/hooks/codex?project=waits", { session_id: "w1", cwd: "/p", hook_event_name, tool_name: "multi_agent_v1wait_agent", tool_input: { targets: ["a1"], timeout_ms: 10_000 } });
  for (let i = 0; i < 12; i++) { assert.equal((await wait("PreToolUse")).body, "", `wait ${i + 1}`); await wait("PostToolUse"); }
  const { agents: [lead] } = await o.team("waits", "w1");
  assert.deepEqual([lead.last_tool, lead.tool_calls], ["wait_agent", 12]);
});

test("a tool that sends nonsense carries on", async () => {
  for (const door of ["gemini", "cursor", "copilot", "qwen", "droid", "goose"]) for (const body of ["not json", "null", "[]", "{}", '{"hook_event_name":5}']) {
    const r = await o.call("POST", `/hooks/${door}`, body);
    assert.deepEqual([r.status, r.body], [200, door === "gemini" ? "{}" : ""], `${door} ${body}`);
  }
  assert.equal((await o.call("POST", "/hooks/nobody", {})).status, 404);
});

test("one step of Cursor or Copilot that comes in through two doors counts once", async () => {
  for (const id of ["cursor", "copilot"]) {
    const t = TOOLS[id], s = id + "-both", both = async (kind: Kind, text: string, n = ++calls) => {
      const body = t.say(s, kind, text, n) as any, asClaude = { ...body, hook_event_name: ({ prompt: "UserPromptSubmit", call: "PreToolUse", result: "PostToolUse", end: "Stop" })[kind] };
      return [await o.call("POST", `/hooks/${id}?project=twice`, body), await o.call("POST", "/hooks/claude?project=twice", asClaude)];
    };
    await both("prompt", "Go");
    for (let i = 0; i < 3; i++) await both("call", "ls"); // three equal calls are three calls
    const team = await o.team("twice", s);
    assert.deepEqual([team.source, team.agents[0].tool_calls], [id, 3]);
    await o.call("POST", "/api/stop", { session_id: s });
    const [mine] = await both("call", "ls -a");
    assert.ok(t.refused(mine.json()));
  }
});

test("Cursor and Copilot are heard through Claude Code's hooks alone, and answered in their own words", async () => {
  for (const id of ["cursor", "copilot"]) {
    const t = TOOLS[id], s = id + "-guest";
    await o.call("POST", "/hooks/claude?project=guests", t.say(s, "prompt", "Go", 0));
    assert.equal((await o.team("guests", s)).source, id);
    await o.call("POST", "/api/stop", { session_id: s });
    assert.match(t.refused((await o.call("POST", "/hooks/claude?project=guests", t.say(s, "call", "ls", 1))).json())!, /Stopped from agentreins/);
  }
});

test("Copilot asks for permission, and a sub-agent nobody announced joins with its first step", async () => {
  const say = (hook_event_name: string, more = {}) => o.call("POST", "/hooks/copilot?project=ask", { session_id: "cp", cwd: "/tmp/ask", timestamp: NOW, hook_event_name, ...more });
  await say("UserPromptSubmit", { prompt: "Go" });
  await say("PreToolUse", { tool_name: "Agent", tool_input: { description: "Map the cart", subagent_type: "explore" } });
  await say("PreToolUse", { tool_name: "Read", tool_input: { path: "/tmp/ask/a.ts" }, agent_id: "a1" });
  assert.match((await say("PostToolUse", { tool_name: "Read", tool_input: { path: "/tmp/ask/a.ts" }, agent_id: "a1" })).json().additionalContext, /installed agentreins/, "a sub-agent hears it too, at the first event that can carry it");
  const sub = (await o.team("ask")).agents.find((a: any) => a.agent_id === "a1");
  assert.deepEqual([sub.agent_type, sub.task, sub.last_summary, sub.tool_calls], ["explore", "Map the cart", "a.ts", 1]);
  assert.deepEqual((await o.events("ask")).map((e) => e.type), ["prompt", "tool_call", "agent_start", "tool_call", "tool_result"]);

  const close = await o.page();
  try {
    for (const [choice, want] of [["allow", { behavior: "allow" }], ["deny", { behavior: "deny", message: "The user denied this in agentreins." }]] as const) {
      const held = say("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy " + choice }, agent_id: "a1" }), q = await o.question("cp");
      assert.equal(q.detail, "deploy " + choice);
      await o.call("POST", "/api/decide", { id: q.id, choice });
      assert.deepEqual((await held).json(), want);
    }
    const held = say("PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" }, agent_id: "a1" });
    await o.question("cp");
    await o.call("POST", "/api/stop", { session_id: "cp", agent_id: "a1" });
    assert.deepEqual((await held).json(), { behavior: "deny", message: "Stopped from agentreins", interrupt: true });
  } finally { close(); }
  await say("SubagentStop", { agent_id: "a1", agent_name: "explore" });
  assert.equal((await o.team("ask")).agents.find((a: any) => a.agent_id === "a1").status, "stopped", "it was stopped, not finished");
});

test("Droid's sub-agents have sessions of their own but belong to their lead's team", async () => {
  const say = (session_id: string, hook_event_name: string, more = {}) => o.call("POST", "/hooks/droid?project=droids", { session_id, cwd: "/tmp/d", transcript_path: "/t", permission_mode: "off", hook_event_name, ...more });
  await say("lead", "SessionStart", { source: "startup" });
  await say("lead", "UserPromptSubmit", { prompt: "Go" });
  await say("lead", "PreToolUse", { tool_name: "Task", tool_input: { description: "Map the cart", subagent_type: "scout" } });
  await say("kid", "SessionStart", { calling_session_id: "lead" });
  await say("kid", "PreToolUse", { tool_name: "Read", tool_input: { file_path: "/tmp/d/a.ts" } });
  let teams = (await o.get("/api/project?name=droids")).sessions;
  assert.equal(teams.length, 1, "one team");
  const kid = () => teams[0].agents.find((a: any) => a.agent_id === "kid");
  assert.deepEqual([kid().agent_type, kid().task, kid().last_summary, kid().status], ["scout", "Map the cart", "a.ts", "running"]);
  await o.call("POST", "/api/stop", { session_id: "lead", agent_id: "kid" });
  assert.equal((await say("kid", "PreToolUse", { tool_name: "Read", tool_input: { file_path: "/tmp/d/b.ts" } })).json().continue, false);
  await say("kid", "SubagentStop", { calling_session_id: "lead" });
  assert.match((await say("lead", "PostToolUse", { tool_name: "Task", tool_input: { description: "Map the cart" } })).json().hookSpecificOutput.additionalContext, /The user stopped this sub-agent/, "its lead hears why it ended");
  teams = (await o.get("/api/project?name=droids")).sessions;
  assert.equal(kid().status, "stopped");
});

test("Cursor says what has finished but not who: found by its task, never guessed", async () => {
  const say = (hook_event_name: string, more = {}) => o.call("POST", "/hooks/cursor?project=cur", { conversation_id: "c", cursor_version: "4", hook_event_name, ...more });
  await say("beforeSubmitPrompt", { prompt: "Go" });
  for (const [subagent_id, task] of [["a", "One"], ["b", "Two"], ["c1", "Three"]]) await say("subagentStart", { conversation_id: subagent_id, parent_conversation_id: "c", subagent_id, subagent_type: "explore", task });
  const state = async () => Object.fromEntries((await o.team("cur")).agents.filter((a: any) => a.agent_id !== "main").map((a: any) => [a.task, a.status]));
  await say("subagentStop", { subagent_type: "explore", task: "Two", status: "completed" });
  assert.deepEqual(await state(), { One: "running", Two: "done", Three: "running" });
  await say("subagentStop", { subagent_type: "explore", status: "completed" });
  assert.deepEqual(await state(), { One: "running", Two: "done", Three: "running" }, "two could be meant");
  await say("preToolUse", { conversation_id: "a", tool_name: "Read", tool_input: { path: "x" }, tool_use_id: "z" });
  assert.equal((await o.team("cur")).agents.find((a: any) => a.agent_id === "a").last_tool, "Read", "a conversation of its own still belongs to the team");
  await say("stop", { conversation_id: "a", status: "completed" });
  await say("subagentStop", { subagent_type: "explore", task: "One", status: "completed" });
  assert.deepEqual(await state(), { One: "done", Two: "done", Three: "running" });
  assert.ok(!JSON.stringify(await o.get("/api/project?name=cur")).includes("@example.com"), "the address Cursor sends along is never kept");
});

// ---------- /hooks/any ----------

const any = (event: string, more: object = {}, query = "agent=bot&project=own&session=s1") => o.call("POST", "/hooks/any?" + query, { event, ...more });

test("an own agent can hand work to sub-agents, and one of them can be stopped", async () => {
  assert.match((await any("prompt", { text: "Build it" })).json().note, /installed agentreins/);
  assert.match((await any("subagent_start", { subagent: "t1", role: "tester", task: "Run the tests" })).json().note, /installed agentreins/);
  await any("tool_call", { subagent: "t2", tool: "bash", input: "ls" }); // nobody said it started
  await any("tool_call", { subagent: "t1", tool: "bash", input: "npm test" });
  const agents = (await o.team("own", "s1")).agents;
  assert.deepEqual(agents.map((a: any) => [a.agent_id, a.agent_type, a.task, a.last_summary]), [["main", null, null, null], ["t1", "tester", "Run the tests", "npm test"], ["t2", null, null, "ls"]]);
  await o.call("POST", "/api/stop", { session_id: "s1", agent_id: "t1" });
  assert.deepEqual((await any("tool_call", { subagent: "t1", tool: "bash", input: "ls" })).json(), { do: "stop", reason: "Stopped from agentreins" });
  assert.deepEqual((await any("tool_call", { subagent: "t2", tool: "bash", input: "ls -a" })).json(), { do: "continue" });
  await any("subagent_end", { subagent: "t1" });
  assert.match((await any("tool_error", { tool: "task" })).json().note, /The user stopped this sub-agent/, "also when the hand-off counts as failed");
  assert.equal((await any("tool_result", { tool: "task" })).json().note, undefined, "and only once");
  await any("subagent_end", { subagent: "t2" });
  await any("turn_end");
  assert.deepEqual((await o.team("own", "s1")).agents.map((a: any) => a.status), ["idle", "stopped", "done"]);
  await any("session_end");
  assert.ok((await o.team("own", "s1")).ended);
});

test("an own agent says what it used, and a spent budget stops it", async () => {
  const q = "agent=bot&project=own&session=s2";
  await any("usage", { model: "llama-local", input_tokens: 1200, output_tokens: 80 }, q);
  await any("tool_result", { tool: "bash", input_tokens: 100, cache_read_tokens: 50, cache_write_tokens: 5 }, q);
  await any("usage", { subagent: "x", cost_usd: 0.02, input_tokens: 10 }, q);
  let team = await o.team("own", "s2");
  const main = team.agents.find((a: any) => a.agent_id === "main");
  assert.deepEqual([main.model, main.input_tokens, main.output_tokens, main.cache_read_tokens, main.cache_creation_tokens, team.cost_usd, team.estimated], ["llama-local", 1300, 80, 50, 5, 0.02, false]);
  assert.equal((await o.events("own")).filter((e) => e.session_id === "s2" && e.hook === "usage").length, 1, "only the first one is a line in the history");
  await any("usage", { cost_usd: 0.5, total: true }, q);
  await any("usage", { cost_usd: 0.4, input_tokens: 9, total: true }, q);
  team = await o.team("own", "s2");
  assert.ok(Math.abs(team.cost_usd - 0.42) < 1e-9, "totals replace, they don't add up");

  await o.call("POST", "/api/budget", { session_id: "s2", usd: 0.5 });
  const last = (await any("tool_result", { tool: "bash", cost_usd: 0.1 }, q)).json();
  assert.deepEqual([last.do, /budget of \$0\.500 reached/.test(last.reason)], ["stop", true], "with the very event that spent it");
  assert.equal((await any("usage", { cost_usd: 0.1 }, q)).json().do, "stop");
});

test("an agent that only says it's alive still hears a stop, and fills no history", async () => {
  const q = "agent=script&project=own&session=s3";
  assert.deepEqual((await any("alive", {}, q)).json(), { do: "continue" });
  assert.equal(await o.team("own", "s3"), undefined, "nobody anyone has heard of");
  await any("prompt", { text: "python3 crawl.py" }, q);
  for (let i = 0; i < 3; i++) assert.deepEqual((await any("alive", {}, q)).json(), { do: "continue" });
  await o.call("POST", "/api/stop", { session_id: "s3" });
  for (let i = 0; i < 3; i++) assert.deepEqual((await any("alive", {}, q)).json(), { do: "stop", reason: "Stopped from agentreins" });
  assert.deepEqual((await o.events("own")).filter((e) => e.session_id === "s3").map((e) => [e.type, e.decision]), [["prompt", null], ["other", "stop"]]);
  assert.equal((await o.team("own", "s3")).agents[0].status, "stopped");
});

test("an own agent can ask for permission, and say how long it can wait", async () => {
  const q = "agent=bot&project=own&session=s4", ask = (more = {}) => any("permission", { tool: "bash", input: "rm -rf dist", ...more }, q);
  await any("prompt", { text: "Go" }, q);
  assert.deepEqual((await ask()).json(), { do: "ask" }, "no page is open, so it has to ask itself");
  const close = await o.page();
  try {
    assert.deepEqual((await ask({ wait: 0 })).json(), { do: "ask" });
    const t0 = Date.now();
    assert.deepEqual((await ask({ wait: 0.3 })).json(), { do: "ask" });
    assert.ok(Date.now() - t0 < 2000);
    for (const [choice, more, want] of [
      ["allow", {}, { do: "allow" }], ["always", { always: "bash(rm -rf dist)" }, { do: "allow", always: true }],
      ["deny", {}, { do: "refuse", reason: 'Message from the user, typed in agentreins: "Use trash"' }],
    ] as const) {
      const held = ask(more), question = await o.question("s4");
      assert.equal(question.always?.label, (more as any).always);
      await o.call("POST", "/api/decide", { id: question.id, choice, message: choice === "deny" ? "Use trash" : undefined });
      assert.deepEqual((await held).json(), want);
    }
  } finally { close(); }
});

test("whoever writes a connector reads what is wrong with it", async () => {
  for (const [body, says] of [["{", /isn't valid JSON/], ["[]", /one JSON object/], [{ event: "nope" }, /Unknown event "nope". Use one of: prompt/], [{ event: "tool_call" }, /needs "tool"/]] as const) {
    const r = await o.call("POST", "/hooks/any", body);
    assert.equal(r.status, 400);
    assert.match(r.json().error, says);
    assert.match(r.json().guide, /docs\/CONNECT\.md$/);
    assert.equal(r.json().do, "continue", "a mistake in its reports never keeps an agent from its work");
  }
  assert.equal((await o.call("POST", "/hooks/any", { event: "prompt" }, { origin: "https://evil.example" })).status, 403, "other websites can't");
});

test("an own agent goes by the name it gives itself, and a known tool by its usual one", async () => {
  const names = ["release bot", "opencode", "Hermes", "claude", "codex", "cursor", " \u202Eevil\u0000 ", "x".repeat(60), ""];
  for (const [i, agent] of names.entries()) await o.call("POST", "/hooks/any", { event: "prompt", agent, project: "names", session: `n${i}` });
  const teams = await o.get("/api/project?name=names"), source = (i: number) => teams.sessions.find((s: any) => s.session_id === `n${i}`).source;
  assert.deepEqual(names.map((_, i) => source(i)), ["release bot", "opencode", "hermes", "Claude Code", "Codex", "Cursor", "evil", "x".repeat(40), "agent"],
    "\"codex\" would mean that it came in through Codex's own hooks");
});

test("an own agent can't pass for another tool: it's answered in the open format, whatever it calls itself", async () => {
  await any("prompt", { text: "hi" }, "agent=codex&project=own&session=s5");
  await o.call("POST", "/api/stop", { session_id: "s5" });
  assert.equal((await any("tool_call", { tool: "bash", input: "ls" }, "agent=codex&project=own&session=s5")).json().do, "stop");
});
