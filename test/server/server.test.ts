import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { startServer } from "../../src/server/server.js";
import { gzipSync } from "node:zlib";
import { otlpProto, quiet } from "../helpers.js";

quiet();

let port: number;
let server: Server;
const key = "the-key-of-this-office", authorization = "Bearer " + key;

before(async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  port = (probe.address() as { port: number }).port;
  probe.close();
  server = startServer({ port, host: "127.0.0.1", dbPath: ":memory:", defaultBudget: null, approveWait: 5, key });
  if (!server.listening) await once(server, "listening");
});

after(() => {
  server.closeAllConnections();
  server.close();
});

type Res = { status: number; headers: Record<string, unknown>; body: string; json: () => any };

function call(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> {
  const raw = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1", port, method, path,
        headers: { host: `127.0.0.1:${port}`, authorization, ...(raw !== undefined ? { "content-type": "application/json" } : {}), ...opts.headers },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c) => (body += c)).on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body, json: () => JSON.parse(body) }));
      },
    );
    req.on("error", reject);
    req.end(raw);
  });
}

const hook = (session_id: string, hook_event_name: string, extra: object = {}) =>
  call("POST", "/hooks/claude?project=shop", { body: { session_id, hook_event_name, cwd: "/tmp/shop", ...extra } });
const api = (path: string, body: object) => call("POST", path, { body });

/** Open the office page's live stream, so permission requests are held for an answer. */
async function openPage(): Promise<() => void> {
  const req = request({ host: "127.0.0.1", port, path: "/stream?key=" + key, headers: { host: `127.0.0.1:${port}` } });
  req.end();
  const [res] = (await once(req, "response")) as [IncomingMessage];
  await once(res, "data");
  return () => req.destroy();
}

async function waitForApproval(session_id: string) {
  for (let i = 0; i < 100; i++) {
    const a = (await call("GET", "/api/project?name=shop")).json().approvals.find((p: any) => p.session_id === session_id);
    if (a) return a;
    await new Promise((r) => setTimeout(r, 20));
  }
  throw new Error("approval never showed up");
}

test("requests addressed to another host name are refused (DNS rebinding)", async () => {
  assert.equal((await call("GET", "/", { headers: { host: `evil.example:${port}` } })).status, 403);
  assert.equal((await call("GET", "/", { headers: { host: `localhost:${port}` } })).status, 200);
});

test("only the page's own files are served", async () => {
  const page = await call("GET", "/");
  assert.match(page.body, /<html/i);
  assert.equal((await call("GET", "/app.js")).status, 200);
  assert.equal((await call("GET", "/server.ts")).status, 404);
  assert.equal((await call("GET", "/office")).status, 404);
  assert.equal((await call("GET", "/%2e%2e/package.json")).status, 404);
});

test("every file the page loads is served, in every folder", async () => {
  const { body } = await call("GET", "/");
  const paths = new Set([...body.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((m) => m[1]));
  for (const path of paths) { // grows while it runs: each script adds what it imports
    const file = await call("GET", path);
    assert.equal(file.status, 200, path);
    assert.match(String(file.headers["content-type"]), path.endsWith(".css") ? /^text\/css/ : /^text\/javascript/, path);
    for (const m of file.body.matchAll(/from "(\.[^"]+)"/g)) paths.add(new URL(m[1], "http://office" + path).pathname);
  }
  assert.ok(paths.has("/office/furniture.js"), "followed the imports");
});

test("control calls need JSON and a matching Origin", async () => {
  await hook("sec", "UserPromptSubmit", { prompt: "hi" });
  const body = JSON.stringify({ session_id: "sec" });
  assert.equal((await call("POST", "/api/stop", { body, headers: { "content-type": "text/plain" } })).status, 415);
  assert.equal((await call("POST", "/api/stop", { body, headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await call("POST", "/api/stop", { body, headers: { origin: `http://127.0.0.1:${port}` } })).status, 200);
  assert.equal((await api("/api/stop", { session_id: "nope" })).status, 404);
  assert.equal((await api("/api/stop", {})).status, 400);
});

test("other websites can't send made-up events or show the office in a frame", async () => {
  const body = { session_id: "fake", hook_event_name: "UserPromptSubmit", prompt: "hi", cwd: "/tmp/fake" };
  for (const origin of ["https://evil.example", "null"]) {
    for (const path of ["/hooks/claude", "/hooks/codex", "/v1/logs"]) assert.equal((await call("POST", path, { body, headers: { origin } })).status, 403, path);
    assert.equal((await call("GET", "/stream", { headers: { origin } })).status, 403);
  }
  assert.ok(!(await call("GET", "/api/projects")).body.includes("fake"));
  const { headers, body: html } = await call("GET", "/");
  assert.match(String(headers["content-security-policy"]), /frame-ancestors 'none'/);
  assert.equal(headers["x-frame-options"], "DENY");
  assert.doesNotMatch(html, /<script>|\son\w+=/, "the page's own rules block inline scripts");
});

test("bad hook input never blocks Claude Code", async () => {
  const bad = await call("POST", "/hooks/claude", { body: "{ not json" });
  assert.deepEqual([bad.status, bad.body], [200, ""]);
  // Over the 5 MB cap: answered with "no decision", and the kept-alive connection still works for the next hooks.
  const post = (body: string) =>
    fetch(`http://127.0.0.1:${port}/hooks/claude`, { method: "POST", headers: { "content-type": "application/json" }, body });
  const huge = await post(JSON.stringify({ pad: "x".repeat(6 * 1024 * 1024) }));
  assert.deepEqual([huge.status, await huge.text()], [200, ""]);
  for (let i = 0; i < 3; i++) {
    const started = Date.now();
    const next = await post("{}");
    assert.deepEqual([next.status, await next.text()], [200, ""]);
    assert.ok(Date.now() - started < 1000, "follow-up hook stalled");
  }
});

test("Stop answers the agent's next tool call, and a new prompt clears it", async () => {
  assert.equal((await hook("s1", "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).body, "");
  assert.equal((await api("/api/stop", { session_id: "s1" })).status, 200);

  const stopped = (await hook("s1", "PreToolUse", { tool_name: "Bash", tool_input: { command: "rm -rf build" } })).json();
  assert.equal(stopped.continue, false);
  assert.equal(stopped.stopReason, "Stopped from agentreins");
  assert.equal(stopped.hookSpecificOutput.permissionDecision, "deny");

  const agentRow = (await call("GET", "/api/project?name=shop")).json().sessions.find((s: any) => s.session_id === "s1").agents[0];
  assert.equal(agentRow.status, "stopped");

  await hook("s1", "UserPromptSubmit", { prompt: "carry on" });
  assert.equal((await hook("s1", "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).body, "");
});

test("stopping one sub-agent leaves the others running", async () => {
  await hook("s2", "SubagentStart", { agent_id: "a1", agent_type: "tester" });
  await hook("s2", "SubagentStart", { agent_id: "a2", agent_type: "writer" });
  assert.equal((await api("/api/stop", { session_id: "s2", agent_id: "a1" })).status, 200);
  assert.equal((await hook("s2", "PreToolUse", { agent_id: "a1", tool_name: "Read" })).json().continue, false);
  assert.equal((await hook("s2", "PreToolUse", { agent_id: "a2", tool_name: "Read" })).body, "");
  // Non-tool hooks get a plain stop without a tool decision.
  await api("/api/stop", { session_id: "s2", agent_id: "a2" });
  const r = (await hook("s2", "PostToolUse", { agent_id: "a2", tool_name: "Read" })).json();
  assert.deepEqual(r, { continue: false, stopReason: "Stopped from agentreins" });
});

function otlpCost(session_id: string, cost_usd: number) {
  const attrs = { "event.name": "api_request", "session.id": session_id, cost_usd, input_tokens: 100, output_tokens: 10 };
  return {
    resourceLogs: [{ scopeLogs: [{ logRecords: [{
      attributes: Object.entries(attrs).map(([key, v]) => ({ key, value: typeof v === "number" ? { doubleValue: v } : { stringValue: v } })),
    }] }] }],
  };
}

test("a session that spends its budget is stopped until the budget is raised", async () => {
  await hook("b1", "UserPromptSubmit", { prompt: "go" });
  assert.equal((await api("/api/budget", { session_id: "b1", usd: -1 })).status, 400);
  assert.equal((await api("/api/budget", { session_id: "b1", usd: 0 })).status, 400, "matches CLI --budget > 0");
  assert.equal((await api("/api/budget", { session_id: "b1", usd: 0.05 })).status, 200);

  assert.equal((await call("POST", "/v1/logs", { body: otlpCost("b1", 0.06) })).status, 200);
  const stopped = (await hook("b1", "PreToolUse", { tool_name: "Bash" })).json();
  assert.equal(stopped.continue, false);
  assert.match(stopped.stopReason, /budget of \$0\.050 reached/);

  const events = (await call("GET", "/api/project?name=shop")).json().events;
  assert.ok(events.some((e: any) => e.session_id === "b1" && e.type === "budget"));

  await api("/api/budget", { session_id: "b1", usd: 1 });
  assert.equal((await hook("b1", "PreToolUse", { tool_name: "Bash" })).body, "");
});

const sessionCost = async (id: string) =>
  (await call("GET", "/api/project?name=shop")).json().sessions.find((s: any) => s.session_id === id).cost_usd;

test("telemetry arrives as JSON or protobuf, plain or gzipped", async () => {
  await hook("t1", "UserPromptSubmit", { prompt: "go" });
  const record = { "event.name": "api_request", "session.id": "t1", cost_usd: 0.25, input_tokens: 10 };
  const post = (body: Buffer, type: string, gzip = false) =>
    fetch(`http://127.0.0.1:${port}/v1/logs`, {
      method: "POST",
      headers: { "content-type": type, ...(gzip ? { "content-encoding": "gzip" } : {}) },
      body: gzip ? new Uint8Array(gzipSync(body)) : new Uint8Array(body),
    });
  const postRaw = (body: Buffer, headers: Record<string, string>) =>
    fetch(`http://127.0.0.1:${port}/v1/logs`, { method: "POST", headers, body: new Uint8Array(body) });

  const proto = await post(otlpProto([record]), "application/x-protobuf");
  assert.equal(proto.status, 200);
  assert.equal(proto.headers.get("content-type"), "application/x-protobuf");
  assert.equal((await proto.arrayBuffer()).byteLength, 0);
  assert.equal(await sessionCost("t1"), 0.25);

  await post(otlpProto([record]), "application/x-protobuf", true);
  await post(Buffer.from(JSON.stringify(otlpCost("t1", 0.25))), "application/json", true);
  assert.equal(await sessionCost("t1"), 0.75);

  // Broken or unknown bodies are dropped without an error status (the exporter would only retry them).
  assert.equal((await post(Buffer.from("0a05", "hex"), "application/x-protobuf")).status, 200);
  assert.equal((await postRaw(Buffer.from("not gzip"), { "content-type": "application/x-protobuf", "content-encoding": "gzip" })).status, 200);
  // A gzip bomb is cut off at the same 5 MB cap as a plain body.
  const bomb = gzipSync(Buffer.alloc(20 * 1024 * 1024, 0x20));
  assert.ok(bomb.length < 100_000);
  assert.equal((await postRaw(bomb, { "content-type": "application/json", "content-encoding": "gzip" })).status, 200);
  assert.equal((await post(Buffer.from("hello"), "text/plain")).status, 200);
  assert.equal(await sessionCost("t1"), 0.75);
});

test("telemetry for sessions agentreins hasn't seen is ignored", async () => {
  await call("POST", "/v1/logs", { body: otlpCost("never-seen", 5) });
  const projects = (await call("GET", "/api/projects")).json();
  assert.ok(projects.every((p: any) => p.cost_usd < 5));
});

// ---------- limits for sub-agents ----------

const said = (r: Res) => (r.body ? r.json().hookSpecificOutput ?? {} : {});
const call1 = (session_id: string, agent_id: string, command: string, extra: object = {}) =>
  hook(session_id, "PreToolUse", { agent_id, agent_type: "Explore", tool_name: "Bash", tool_input: { command }, ...extra });
const agentOf = async (session_id: string, agent_id: string) =>
  (await call("GET", "/api/project?name=shop")).json().sessions.find((s: any) => s.session_id === session_id).agents.find((a: any) => a.agent_id === agent_id);

test("a sub-agent that reaches its limit is told first, then stopped, and nobody else is", async () => {
  await hook("l1", "UserPromptSubmit", { prompt: "look around" });
  await hook("l1", "SubagentStart", { agent_id: "a1", agent_type: "Explore" });
  await hook("l1", "SubagentStart", { agent_id: "a2", agent_type: "Explore" });
  assert.equal((await api("/api/limits", { session_id: "l1", agent_id: "a1", calls: 5 })).status, 200);

  for (let i = 0; i < 4; i++) assert.equal((await call1("l1", "a1", `ls ${i}`)).body, "");
  assert.match(said(await call1("l1", "a1", "ls 4")).additionalContext, /80% of the limit.*5 tool calls/);
  const refused = said(await call1("l1", "a1", "ls 5"));
  assert.equal(refused.permissionDecision, "deny");
  assert.match(refused.permissionDecisionReason, /reached the limit.*Write your final report now/);
  const a = await agentOf("l1", "a1");
  assert.equal(a.use.calls, 5, "a refused call isn't counted");
  assert.deepEqual(a.limits, { usd: null, minutes: null, calls: 5 });

  const read = () => new Promise((r) => setTimeout(r, 2100)); // long enough that it must have read the message
  await read();
  assert.match(said(await call1("l1", "a1", "ls 6")).permissionDecisionReason, /One more tool call/);
  await read();
  const stopped = (await call1("l1", "a1", "ls 7")).json();
  assert.equal(stopped.continue, false);
  assert.match(stopped.stopReason, /Reached its limit of 5 tool calls/);
  assert.equal((await agentOf("l1", "a1")).status, "stopped");
  assert.equal((await call1("l1", "a2", "ls")).body, "", "its neighbour carries on");
  assert.equal((await hook("l1", "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).body, "", "so does the lead");
});

test("project limits cover every sub-agent but not the lead; an agent's own limit wins", async () => {
  await hook("l2", "UserPromptSubmit", { prompt: "go" });
  assert.equal((await api("/api/limits", { project: "shop", calls: 1 })).status, 200);
  await call1("l2", "a1", "ls 1");
  assert.equal(said(await call1("l2", "a1", "ls 2")).permissionDecision, "deny");
  await api("/api/limits", { session_id: "l2", agent_id: "a1", calls: 0 });
  assert.equal((await call1("l2", "a1", "ls 3")).body, "", "0 lifts the limit for this one");
  for (let i = 0; i < 3; i++) assert.equal((await hook("l2", "PreToolUse", { tool_name: "Bash", tool_input: { command: `ls ${i}` } })).body, "");
  assert.deepEqual((await call("GET", "/api/project?name=shop")).json().limits, { usd: null, minutes: null, calls: 1 });
  await api("/api/limits", { project: "shop" }); // back to the defaults
  assert.equal((await call("GET", "/api/project?name=shop")).json().limits.calls, null);
});

test("limits must make sense and have an owner", async () => {
  for (const bad of [{ calls: -1 }, { usd: "5" }, { minutes: {} }]) assert.equal((await api("/api/limits", { project: "shop", ...bad })).status, 400);
  assert.equal((await api("/api/limits", { project: "nowhere", calls: 1 })).status, 404);
  assert.equal((await api("/api/limits", { session_id: "l2", agent_id: "main", calls: 1 })).status, 404, "the lead has the team budget");
  assert.equal((await api("/api/limits", { calls: 1 })).status, 404);
});

// ---------- agents that go in circles ----------

test("with no page open, a loop gets advice, then a no, then a stop", async () => {
  await hook("o1", "UserPromptSubmit", { prompt: "fix the test" });
  const again = () => call1("o1", "a1", "npm test");
  const answers: Res[] = [];
  for (let i = 0; i < 11; i++) answers.push(await again());
  assert.deepEqual(answers.map((r) => (r.body === "" ? "" : r.json().continue === false ? "stop" : said(r).permissionDecision ?? "advise")),
    ["", "", "", "advise", "", "", "", "deny", "deny", "deny", "stop"]);
  assert.match(said(answers[3]).additionalContext, /4th time/);
});

test("with the page open, a loop raises a hand and waits for the user", async () => {
  const close = await openPage();
  try {
    await hook("o2", "UserPromptSubmit", { prompt: "fix the test" });
    const again = () => call1("o2", "a1", "npm test");
    for (let i = 0; i < 7; i++) await again();
    let held = again();
    let q = await waitForApproval("o2");
    assert.deepEqual([q.kind, q.times, q.detail, q.tool], ["loop", 8, "npm test", "Bash"]);
    assert.equal((await agentOf("o2", "a1")).status, "waiting");
    await api("/api/decide", { id: q.id, choice: "allow" });
    assert.equal((await held).body, "", "Let it go on: the call runs");
    assert.equal((await agentOf("o2", "a1")).status, "running");
    for (let i = 0; i < 7; i++) await again(); // and the count starts afresh
    held = again();
    q = await waitForApproval("o2");
    await api("/api/decide", { id: q.id, choice: "deny", message: "Start the database first" });
    assert.match(said(await held).permissionDecisionReason, /^Message from the user, typed in agentreins: "Start the database first"\n\n.*8th time/);
    const back = (status: string) => hook("o2", "PostToolUse", { tool_name: "Agent", tool_input: { description: "x" }, tool_response: { status, agentId: "a1" } });
    assert.equal((await back("async_launched")).body, "", "a background agent that has only just started");
    assert.match(said(await back("completed")).additionalContext, /The user answered this sub-agent.*typed in agentreins: "Start the database first"/, "the lead hears it first-hand");
  } finally { close(); }
});

const brakesOf = async (session_id: string) => (await call("GET", "/api/project?name=shop")).json().brakes.filter((b: any) => b.session_id === session_id);
const short = (b: any) => [b.agent_id, b.kind, b.step, b.reason, b.mark];

test("a loop is one brake however many steps it takes, and the user can mark it right or wrong", async () => {
  await hook("br1", "UserPromptSubmit", { prompt: "fix the test" });
  await hook("br1", "SubagentStart", { agent_id: "a1", agent_type: "Explore" });
  const again = () => call1("br1", "a1", "npm test");
  for (let i = 0; i < 3; i++) await again();
  assert.deepEqual(await brakesOf("br1"), [], "nobody has stepped in yet");
  await again();
  const [first] = await brakesOf("br1");
  assert.deepEqual([short(first), first.tool, first.summary, first.agent_type], [["a1", "loop", "advise", "Same call 4 times", null], "Bash", "npm test", "Explore"]);
  assert.equal((await api("/api/mark", { id: first.id, mark: "right" })).status, 200);
  for (let i = 0; i < 7; i++) await again();
  assert.deepEqual((await brakesOf("br1")).map((b: any) => [b.id, ...short(b)]), [[first.id, "a1", "loop", "stop", "Same call 11 times", "right"]], "the mark stays while it goes further");

  await hook("br1", "SubagentStart", { agent_id: "a1", agent_type: "Explore", again: true }); // back for more: that's another one
  for (let i = 0; i < 4; i++) await again();
  const both = await brakesOf("br1");
  assert.deepEqual(both.map(short), [["a1", "loop", "advise", "Same call 4 times", null], ["a1", "loop", "stop", "Same call 11 times", "right"]], "newest first");
  await api("/api/mark", { id: first.id, mark: "wrong" });
  await api("/api/mark", { id: both[0].id, mark: "right" });
  await api("/api/mark", { id: both[0].id, mark: null });
  assert.deepEqual((await brakesOf("br1")).map((b: any) => b.mark), [null, "wrong"], "a mark can be changed and taken back");
});

test("a question about a loop is a brake too, and carrying on ends it", async () => {
  const close = await openPage();
  try {
    await hook("br2", "UserPromptSubmit", { prompt: "fix the test" });
    const again = () => call1("br2", "a1", "npm test");
    for (let i = 0; i < 7; i++) await again();
    const held = again(), q = await waitForApproval("br2");
    assert.deepEqual((await brakesOf("br2")).map(short), [["a1", "loop", "ask", "Same call 8 times", null]]);
    await api("/api/decide", { id: q.id, choice: "allow" });
    await held;
    for (let i = 0; i < 4; i++) await again();
    assert.deepEqual((await brakesOf("br2")).map((b: any) => b.step), ["advise", "ask"]);
  } finally { close(); }
});

test("limits and budgets are brakes too; your own Stop is not", async () => {
  await hook("br3", "UserPromptSubmit", { prompt: "look around" });
  await call1("br3", "a1", "ls 0");
  await api("/api/limits", { session_id: "br3", agent_id: "a1", calls: 5 });
  for (let i = 1; i < 8; i++) await call1("br3", "a1", `ls ${i}`);
  assert.deepEqual((await brakesOf("br3")).map(short), [["a1", "limit", "deny", "Reached its limit of 5 tool calls, asked to report", null]], "told to wrap up, then to report: one brake");

  await call1("br3", "a2", "ls");
  await api("/api/stop", { session_id: "br3", agent_id: "a2" });
  assert.equal((await call1("br3", "a2", "ls -a")).json().continue, false);
  assert.equal((await brakesOf("br3")).length, 1, "the user did that");

  await api("/api/budget", { session_id: "br3", usd: 0.5 });
  await call("POST", "/v1/logs", { body: otlpCost("br3", 0.75) });
  for (const who of ["a3", "a4"]) await call1("br3", who, "ls");
  assert.deepEqual((await brakesOf("br3")).map(short), [["main", "budget", "stop", "Budget of $0.500 reached ($0.750 spent)", null], ["a1", "limit", "deny", "Reached its limit of 5 tool calls, asked to report", null]], "one budget, not one per agent it stopped");
});

test("the page can ask for as many brakes as it wants to list", async () => {
  const get = async (query: string) => (await call("GET", "/api/project?name=shop" + query)).json();
  const all = await get("");
  assert.ok(all.brakes_total > 1);
  assert.deepEqual([(await get("&brakes=1")).brakes.length, (await get("&brakes=1")).brakes_total], [1, all.brakes_total]);
  for (const odd of ["0", "-1", "x", "1.5", ""]) assert.equal((await get("&brakes=" + odd)).brakes.length, all.brakes.length, odd);
});

test("a mark must make sense and belong to a brake", async () => {
  assert.equal((await api("/api/mark", { id: 999_999, mark: "right" })).status, 404);
  for (const body of [{}, { id: "1", mark: "right" }, { id: 1, mark: "maybe" }, { id: 1 }]) assert.equal((await api("/api/mark", body)).status, 400, JSON.stringify(body));
});

test("a lead that tests after each sub-agent's edit isn't going in circles, but one that just repeats is", async () => {
  await hook("o5", "UserPromptSubmit", { prompt: "build it" });
  const lead = () => hook("o5", "PreToolUse", { tool_name: "Bash", tool_input: { command: "cargo test" } });
  for (let i = 1; i <= 12; i++) {
    await hook("o5", "SubagentStart", { agent_id: "c" + i, agent_type: "coder" });
    await hook("o5", "PreToolUse", { agent_id: "c" + i, tool_name: "Edit", tool_input: { file_path: `/tmp/shop/m${i}.rs`, old_string: "a", new_string: "b" } });
    await hook("o5", "SubagentStop", { agent_id: "c" + i, agent_type: "coder" });
    assert.equal((await lead()).body, "", `test run ${i}`);
  }
  await hook("o6", "UserPromptSubmit", { prompt: "another team" });
  await hook("o6", "PreToolUse", { agent_id: "x", tool_name: "Edit", tool_input: { file_path: "/tmp/shop/other.rs", old_string: "a", new_string: "b" } });
  const answers: Res[] = [];
  for (let i = 0; i < 7; i++) answers.push(await lead());
  assert.match(said(answers[2]).additionalContext, /4th time, and you haven't made a new edit in between/);
  assert.equal(said(answers[6]).permissionDecision, "deny", "another team's edit doesn't count, and neither does nobody's");
});

test("waiting before the same call doesn't get around the loop brake", async () => {
  await hook("o4", "UserPromptSubmit", { prompt: "wait for the build" });
  const answers: Res[] = [];
  for (let i = 0; i < 8; i++) answers.push(await call1("o4", "a1", i % 2 ? `sleep ${i}; cd /tmp/shop && ./check.sh` : './check.sh; echo "EXIT=$?"'));
  assert.equal(said(answers[7]).permissionDecision, "deny");
});

test("a new team and each new sub-agent hear once what agentreins is", async () => {
  const about = (r: Res) => /installed agentreins.*"Message from the user, typed in agentreins:"/.test(said(r).additionalContext ?? "");
  const first = await hook("i1", "UserPromptSubmit", { prompt: "go" });
  assert.equal(said(first).hookEventName, "UserPromptSubmit");
  assert.ok(about(first));
  assert.equal((await hook("i1", "UserPromptSubmit", { prompt: "and then" })).body, "", "not on every prompt");
  const sub = await hook("i1", "SubagentStart", { agent_id: "a1", agent_type: "Explore" });
  assert.equal(said(sub).hookEventName, "SubagentStart");
  assert.ok(about(sub));
});

test("Stop ends an agent that is waiting on a loop question", async () => {
  const close = await openPage();
  try {
    await hook("o3", "UserPromptSubmit", { prompt: "go" });
    for (let i = 0; i < 7; i++) await call1("o3", "a1", "ls");
    const held = call1("o3", "a1", "ls");
    await waitForApproval("o3");
    await api("/api/stop", { session_id: "o3", agent_id: "a1" });
    assert.equal((await held).json().continue, false);
    assert.equal((await agentOf("o3", "a1")).status, "stopped");
  } finally { close(); }
});

test("a background agent reporting back doesn't lift the user's stop", async () => {
  await hook("b1", "UserPromptSubmit", { prompt: "go" });
  await api("/api/stop", { session_id: "b1" });
  await hook("b1", "UserPromptSubmit", { prompt: "<task-notification> <task-id>a1</task-id> done" });
  assert.equal((await hook("b1", "PreToolUse", { tool_name: "Bash", tool_input: { command: "ls" } })).json().continue, false);
  const [, e] = (await call("GET", "/api/project?name=shop&events=2")).json().events;
  assert.deepEqual([e.type, e.summary], ["other", "A background agent reported back"]);
});

test("the lead hears why a stopped sub-agent came back with nothing, once", async () => {
  const back = (session_id: string, agentId: string) => hook(session_id, "PostToolUse", { tool_name: "Agent", tool_input: { description: "x" }, tool_response: { status: "completed", agentId, content: [] } });
  await hook("w1", "UserPromptSubmit", { prompt: "go" });
  for (const agent_id of ["a1", "a2", "a3"]) await hook("w1", "SubagentStart", { agent_id, agent_type: "Explore" });
  for (const agent_id of ["a1", "a3"]) {
    await api("/api/stop", { session_id: "w1", agent_id });
    await call1("w1", agent_id, "ls");
  }
  assert.equal((await back("w1", "a2")).body, "", "a2 wasn't stopped");
  const told = said(await back("w1", "a1"));
  assert.equal(told.hookEventName, "PostToolUse");
  assert.match(told.additionalContext, /The user stopped this sub-agent/);
  const later = said(await hook("w1", "UserPromptSubmit", { prompt: "<task-notification>\n<task-id>a3</task-id>\n<status>completed</status>" }));
  assert.equal(later.hookEventName, "UserPromptSubmit", "a background agent reports back this way");
  assert.match(later.additionalContext, /The user stopped this sub-agent/);
  assert.equal((await hook("w1", "UserPromptSubmit", { prompt: "<task-notification><task-id>a3</task-id>" })).body, "");

  for (let i = 0; i < 11; i++) await call1("w1", "a2", "npm test");
  assert.match(said(await back("w1", "a2")).additionalContext, /agentreins stopped this sub-agent.*Kept repeating the same call/);
});

// ---------- who was given what ----------

test("each sub-agent carries the task its lead gave it", async () => {
  const give = (tool_use_id: string, subagent_type: string, description: string) => ({ tool_name: "Agent", tool_use_id, tool_input: { subagent_type, description, prompt: "..." } });
  const start = (agent_id: string, agent_type: string) => hook("t1", "SubagentStart", { agent_id, agent_type });
  await hook("t1", "UserPromptSubmit", { prompt: "add checkout" });
  await hook("t1", "PreToolUse", give("u1", "Explore", "Map the cart code"));
  await start("e1", "Explore");
  assert.equal((await agentOf("t1", "e1")).task, "Map the cart code");

  // two of a kind at once: which is which isn't known until the results name them
  await hook("t1", "PreToolUse", give("u2", "Plan", "Plan the page"));
  await hook("t1", "PreToolUse", give("u3", "Plan", "Plan the webhook"));
  await start("p1", "Plan");
  await start("p2", "Plan");
  assert.equal((await agentOf("t1", "p1")).task, null, "no guessing");
  await hook("t1", "PostToolUse", { ...give("u3", "Plan", "Plan the webhook"), tool_response: { agentId: "p1" } });
  await hook("t1", "PostToolUse", { ...give("u2", "Plan", "Plan the page"), tool_response: { agentId: "p2" } });
  assert.equal((await agentOf("t1", "p1")).task, "Plan the webhook");
  assert.equal((await agentOf("t1", "p2")).task, "Plan the page");
  assert.equal((await agentOf("t1", "main")).task, null, "a lead's task is the team's");
});

// ---------- Codex ----------

const codex = (session_id: string, hook_event_name: string, extra: object = {}) =>
  call("POST", "/hooks/codex?project=shop", { body: { session_id, hook_event_name, cwd: "/tmp/shop", ...extra } });

test("Codex gets only the reply fields it accepts, and a stop stays on until the next prompt", async () => {
  assert.equal((await codex("c1", "UserPromptSubmit", { prompt: "go" })).body, "");
  assert.equal((await codex("c1", "SubagentStart", { agent_id: "x1", agent_type: "default" })).body, "");
  await api("/api/stop", { session_id: "c1", agent_id: "x1" });
  const step = (n: number) => codex("c1", "PreToolUse", { agent_id: "x1", tool_name: "Bash", tool_input: { command: `ls ${n}` } });
  for (const n of [1, 2]) {
    const r = (await step(n)).json();
    assert.deepEqual(Object.keys(r), ["hookSpecificOutput"], "Codex rejects `continue` here");
    assert.deepEqual(Object.keys(r.hookSpecificOutput).sort(), ["hookEventName", "permissionDecision", "permissionDecisionReason"]);
  }
  await codex("c1", "SubagentStart", { agent_id: "x2", agent_type: "default" });
  await codex("c1", "UserPromptSubmit", { agent_id: "x2", prompt: "the lead gives another sub-agent work" });
  assert.notEqual((await step(3)).body, "", "that doesn't lift the first one's stop");
  await codex("c1", "UserPromptSubmit", { prompt: "carry on" });
  assert.equal((await step(4)).body, "", "but your own prompt does");
  const s = (await call("GET", "/api/project?name=shop")).json().sessions.find((x: any) => x.session_id === "c1");
  assert.deepEqual([s.source, s.task], ["codex", "go"]);
  assert.equal(s.agents.find((a: any) => a.agent_id === "x2").task, "the lead gives another sub-agent work");
});

test("a Codex patch is summed up by the files it touches", async () => {
  await codex("c2", "PreToolUse", { tool_name: "apply_patch", tool_input: { command: "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-1\n+2\n*** Add File: b.ts\n+x\n*** End Patch" } });
  const [e] = (await call("GET", "/api/project?name=shop&events=1")).json().events;
  assert.deepEqual([e.tool, e.summary], ["apply_patch", "src/a.ts, b.ts"]);
});

test("the same event sent twice counts once", async () => {
  await hook("d1", "UserPromptSubmit", { prompt: "go" });
  const once = () => call1("d1", "a1", "ls", { tool_use_id: "toolu_1" });
  await Promise.all([once(), once()]);
  assert.equal((await agentOf("d1", "a1")).tool_calls, 1);
});

test("the page can ask for only the events it doesn't have", async () => {
  const all = (await call("GET", "/api/project?name=shop&events=5")).json().events;
  const later = (await call("GET", `/api/project?name=shop&after=${all[2].id}`)).json().events;
  assert.deepEqual(later.map((e: any) => e.id), [all[0].id, all[1].id]);
});

test("with no page open, permission requests go straight to the terminal", async () => {
  const r = await hook("p0", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "make" } });
  assert.deepEqual([r.status, r.body], [200, ""]);
});

test("permission requests can be approved in the office", async () => {
  const close = await openPage();
  try {
    const answer = hook("p1", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm publish" } });
    const p = await waitForApproval("p1");
    assert.equal(p.detail, "npm publish");
    assert.equal(p.answer, undefined);
    assert.equal((await api("/api/decide", { id: p.id, choice: "always" })).status, 400); // no always-allow offered
    assert.equal((await api("/api/decide", { id: p.id, choice: "maybe" })).status, 400);
    assert.equal((await api("/api/decide", { id: p.id, choice: "allow" })).status, 200);
    assert.deepEqual((await answer).json(), { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow" } } });
    assert.equal((await api("/api/decide", { id: p.id, choice: "allow" })).status, 404);
  } finally {
    close();
  }
});

test("'Always allow' passes Claude Code's own suggestion back", async () => {
  const close = await openPage();
  try {
    const suggestion = { type: "addRules", behavior: "allow", destination: "localSettings", rules: [{ toolName: "Bash", ruleContent: "npm test:*" }] };
    const answer = hook("p2", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "npm test" }, permission_suggestions: [suggestion] });
    const p = await waitForApproval("p2");
    assert.deepEqual(p.always, { label: "Bash(npm test:*)" });
    await api("/api/decide", { id: p.id, choice: "always" });
    assert.deepEqual((await answer).json().hookSpecificOutput.decision, { behavior: "allow", updatedPermissions: [suggestion] });
  } finally {
    close();
  }
});

test("Edit and Write approval cards show a live preview without storing file contents", async () => {
  const close = await openPage();
  try {
    const edit = hook("pv1", "PermissionRequest", { tool_name: "Edit", tool_input: { file_path: "/tmp/shop/src/a.ts", old_string: "SECRET_OLD", new_string: "SECRET_NEW" } });
    let p = await waitForApproval("pv1");
    assert.equal(p.detail, "/tmp/shop/src/a.ts");
    assert.equal(p.preview, "- SECRET_OLD\n+ SECRET_NEW");
    await api("/api/decide", { id: p.id, choice: "allow" });
    await edit;

    const write = hook("pv2", "PermissionRequest", { tool_name: "Write", tool_input: { file_path: "/tmp/shop/src/b.ts", content: "SUPER_SECRET_CONTENT" } });
    p = await waitForApproval("pv2");
    assert.equal(p.detail, "/tmp/shop/src/b.ts");
    assert.equal(p.preview, "SUPER_SECRET_CONTENT");
    await api("/api/decide", { id: p.id, choice: "deny" });
    await write;

    const events = (await call("GET", "/api/project?name=shop&events=50")).json().events;
    const saved = JSON.stringify(events.filter((e: any) => e.session_id === "pv1" || e.session_id === "pv2"));
    assert.doesNotMatch(saved, /SECRET_OLD|SECRET_NEW|SUPER_SECRET_CONTENT/);
  } finally {
    close();
  }
});

test("deny sends the user's reason; 'terminal' hands the question back", async () => {
  const close = await openPage();
  try {
    let answer = hook("p3", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "rm -rf /" } });
    let p = await waitForApproval("p3");
    await api("/api/decide", { id: p.id, choice: "deny", message: "  not that folder  " });
    assert.deepEqual((await answer).json().hookSpecificOutput.decision, { behavior: "deny", message: 'Message from the user, typed in agentreins: "not that folder"' });

    answer = hook("p3", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "ls" } });
    p = await waitForApproval("p3");
    await api("/api/decide", { id: p.id, choice: "terminal" });
    assert.equal((await answer).body, "");
  } finally {
    close();
  }
});

test("Stop also answers a request that is waiting for approval", async () => {
  const close = await openPage();
  try {
    const answer = hook("p4", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "deploy" } });
    await waitForApproval("p4");
    await api("/api/stop", { session_id: "p4" });
    const decision = (await answer).json().hookSpecificOutput.decision;
    assert.equal(decision.behavior, "deny");
    assert.equal(decision.interrupt, true);
    assert.equal((await call("GET", "/api/project?name=shop")).json().approvals.length, 0);
    assert.equal((await agentOf("p4", "main")).status, "stopped", "agent status updates to stopped instead of staying waiting");
  } finally {
    close();
  }
});

test("Stop on a Codex permission request marks stopped and keeps stop in force", async () => {
  const close = await openPage();
  try {
    await codex("cp1", "UserPromptSubmit", { prompt: "go" });
    await codex("cp1", "SubagentStart", { agent_id: "x1", agent_type: "default" });
    const answer = codex("cp1", "PermissionRequest", { agent_id: "x1", tool_name: "Bash", tool_input: { command: "deploy" } });
    await waitForApproval("cp1");
    await api("/api/stop", { session_id: "cp1", agent_id: "x1" });
    assert.equal((await answer).json().hookSpecificOutput.decision.behavior, "deny");
    const a = await agentOf("cp1", "x1");
    assert.deepEqual([a.status, a.stop_requested], ["stopped", 1]);
    assert.equal(said(await codex("cp1", "PreToolUse", { agent_id: "x1", tool_name: "Bash", tool_input: { command: "ls" } })).permissionDecision, "deny");
  } finally {
    close();
  }
});

test("a new prompt in session s1 doesn't clear loop count for session s10", async () => {
  await hook("s10", "UserPromptSubmit", { prompt: "work" });
  for (let i = 0; i < 3; i++) await call1("s10", "a1", "npm test");
  await hook("s1", "UserPromptSubmit", { prompt: "unrelated session" });
  const fourth = await call1("s10", "a1", "npm test");
  assert.match(said(fourth).additionalContext ?? "", /4th time/, "s10 loop count stayed intact");
});

test("SSE Pages.send ignores closed or throwing responses without crashing", async () => {
  const { Pages } = await import("../../src/server/pages.js");
  const pages = new Pages();
  const written: string[] = [];
  const fake = (behavior: "ok" | "throw" | "ended") => {
    const handlers = new Map<string, () => void>();
    return {
      writableEnded: behavior === "ended",
      destroyed: false,
      writeHead() {},
      write(chunk: string) { if (behavior === "throw") throw new Error("EPIPE"); written.push(chunk); },
      on(ev: string, fn: () => void) { handlers.set(ev, fn); },
      end() { this.writableEnded = true; },
    } as any;
  };
  pages.add(fake("ok"));
  pages.add(fake("throw"));
  pages.add(fake("ended"));
  assert.doesNotThrow(() => pages.send({ kind: "event" }));
  assert.equal(pages.watching, true);
  assert.ok(written.some((c) => c.includes('"kind":"event"')));
  pages.close();
  assert.equal(pages.watching, false);
});

test("a password in a request is shown to the user who decides, and never saved", async () => {
  const close = await openPage();
  try {
    const command = "psql postgres://app:hunter2@localhost/shop";
    const held = hook("pw1", "PermissionRequest", { tool_name: "Bash", tool_input: { command }, permission_suggestions: [{ type: "addRules", behavior: "allow", rules: [{ toolName: "Bash", ruleContent: command }] }] });
    const q = await waitForApproval("pw1");
    assert.equal(q.detail, command, "you approve exactly what will run");
    await api("/api/decide", { id: q.id, choice: "always" });
    assert.match((await held).body, /hunter2/, "the tool gets its own rule back unchanged");
    const saved = (await call("GET", "/api/project?name=shop&events=2000")).json();
    assert.equal(JSON.stringify(saved).includes("hunter2"), false);
    const approval = saved.events.find((e: any) => e.session_id === "pw1" && e.type === "approval");
    assert.deepEqual([approval.summary, approval.reason], ["psql postgres://app:***@localhost/shop", "Always allow Bash(psql postgres://app:***@localhost/shop)"]);
  } finally { close(); }
});

test("open requests on every floor are listed together", async () => {
  const close = await openPage();
  try {
    const ask = (project: string, session_id: string) =>
      call("POST", `/hooks/claude?project=${project}`, { body: { session_id, hook_event_name: "PermissionRequest", tool_name: "Bash", tool_input: { command: "make " + project } } });
    const answers = [ask("shop", "f1"), ask("api", "f2")];
    let open: any[] = [];
    for (let i = 0; i < 50 && open.length < 2; i++) {
      open = (await call("GET", "/api/approvals")).json();
      if (open.length < 2) await new Promise((r) => setTimeout(r, 20));
    }
    assert.deepEqual(open.map((p) => [p.project, p.detail]).sort(), [["api", "make api"], ["shop", "make shop"]]);
    for (const p of open) await api("/api/decide", { id: p.id, choice: "terminal" });
    await Promise.all(answers);
    assert.deepEqual((await call("GET", "/api/approvals")).json(), []);
  } finally {
    close();
  }
});

test("a team is named after its first prompt, and the page can ask for more or fewer events", async () => {
  await hook("n1", "UserPromptSubmit", { prompt: "Fix the cart" });
  await hook("n1", "UserPromptSubmit", { prompt: "Now the tests" });
  await hook("n1", "PreToolUse", { tool_name: "Read", tool_input: { file_path: "a.ts" } });
  const get = async (query: string) => (await call("GET", "/api/project?name=shop" + query)).json();
  const all = await get("");
  assert.equal(all.sessions.find((s: any) => s.session_id === "n1").task, "Fix the cart");
  assert.equal((await get("&events=2")).events.length, 2);
  for (const bad of ["0", "-5", "99999", "x"]) assert.equal((await get("&events=" + bad)).events.length, all.events.length);
});

test("an agent that looks at a page after each click is left alone, one whose page never changes isn't", async () => {
  const step = async (session: string, tool: string, tool_input: object, tool_response: object) => {
    const answer = await hook(session, "PreToolUse", { tool_name: tool, tool_input });
    await hook(session, "PostToolUse", { tool_name: tool, tool_input, tool_response });
    return answer.body;
  };
  for (const session of ["web1", "web2"]) await hook(session, "UserPromptSubmit", { prompt: "try the shop" });
  const last: string[] = [];
  for (let i = 0; i < 12; i++) {
    assert.equal(await step("web1", "mcp__browser__click", { ref: "more" }, [{ type: "text", text: "Clicked" }]), "", `click ${i}`);
    assert.equal(await step("web1", "mcp__browser__snapshot", {}, [{ type: "text", text: "list " + "x".repeat(i) }]), "", `look ${i}`);
    last.push(await step("web2", "mcp__browser__snapshot", {}, [{ type: "text", text: "Error" }]));
  }
  assert.equal(JSON.parse(last[10]).continue, false);
});

test("Ctrl+Z doesn't pause the office, or every agent would wait for it", { skip: process.platform === "win32" }, async () => {
  assert.ok(process.listenerCount("SIGTSTP") > 0);
  process.kill(process.pid, "SIGTSTP");
  assert.equal((await call("GET", "/api/health")).status, 200);
});

test("an agent can't press the office's buttons with a command, but may look", async () => {
  await hook("own", "UserPromptSubmit", { prompt: "go" });
  const run = (command: string) => hook("own", "PreToolUse", { tool_name: "Bash", tool_input: { command } });
  for (const command of [
    `curl -s -X POST -H 'content-type: application/json' -d '{"id":"1","choice":"allow"}' http://127.0.0.1:${port}/api/decide`,
    `node -e "fetch('http://localhost:${port}/api/limits', { method: 'POST' })"`, `python3 -c "import requests; requests.post('http://[::1]:${port}/api/unstop')"`,
  ]) {
    const answer = said(await run(command));
    assert.equal(answer.permissionDecision, "deny", command);
    assert.match(answer.permissionDecisionReason, /^Only the user presses the buttons/);
  }
  for (const command of [`curl -s http://127.0.0.1:${port}/api/projects`, `curl -X POST http://127.0.0.1:${port + 1}/api/decide`, `grep -rn "127.0.0.1:${port}/api/decide" docs`]) assert.equal((await run(command)).body, "", command);
  const [e] = (await call("GET", "/api/project?name=shop&events=4")).json().events.filter((x: any) => x.decision === "deny");
  assert.equal(e.reason, "Tried to use this office itself");
});

test("without the key nobody reads along or presses a button, but agents still come in", async () => {
  await hook("lock1", "UserPromptSubmit", { prompt: "go" });
  const reads = ["/api/projects", "/api/approvals", "/api/project?name=shop", "/api/agents?project=shop", "/stream", "/api/nothing", "/api/tools"];
  const buttons = ["decide", "mark", "agents", "limits", "stop", "dismiss", "unstop", "budget", "connect"];
  for (const wrong of ["", "Bearer ", "Bearer no", authorization + "x", key]) {
    for (const path of [...reads, "/stream?key=no", "/api/projects?key=" + key]) assert.equal((await call("GET", path, { headers: { authorization: wrong } })).status, 401, `${path} with "${wrong}"`);
    for (const b of buttons) assert.equal((await call("POST", "/api/" + b, { body: { session_id: "lock1" }, headers: { authorization: wrong } })).status, 401, b);
  }
  const open = async (path: string) => (await call("GET", path, { headers: { authorization: "" } })).status;
  assert.deepEqual([await open("/"), await open("/app.js"), await open("/api/health")], [200, 200, 200]); // nothing of yours in those
  assert.equal((await call("POST", "/hooks/claude?project=shop", { body: { session_id: "lock1", hook_event_name: "PreToolUse", tool_name: "Read", tool_input: { file_path: "a" } }, headers: { authorization: "" } })).status, 200);
  assert.equal((await call("GET", "/api/project?name=shop")).json().sessions.find((s: any) => s.session_id === "lock1").stop_requested, 0, "no button worked");
  for (const file of ["/", "/app.js", "/key.js"]) assert.ok(!(await call("GET", file)).body.includes(key), "the page itself doesn't give the key away");
});

test("a tool that fails again and again is a loop, also with other work in between", async () => {
  await hook("fail1", "UserPromptSubmit", { prompt: "ask the database" });
  const input = { tool_name: "mcp__db__query", tool_input: { sql: "select 1" } }, said: string[] = [];
  for (let i = 0; i < 8; i++) {
    said.push((await hook("fail1", "PreToolUse", input)).body);
    await hook("fail1", "PostToolUseFailure", { ...input, error: `no connection, try ${i}` });
    await hook("fail1", "PreToolUse", { tool_name: "Read", tool_input: { file_path: "f" + i } });
  }
  assert.equal(JSON.parse(said[7]).hookSpecificOutput.permissionDecision, "deny");
});
