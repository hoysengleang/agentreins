import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer, request, type IncomingMessage, type Server } from "node:http";
import { startServer } from "../src/server.js";
import { quiet } from "./helpers.js";

quiet();

let port: number;
let server: Server;

before(async () => {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  port = (probe.address() as { port: number }).port;
  probe.close();
  server = startServer({ port, host: "127.0.0.1", dbPath: ":memory:", defaultBudget: null, approveWait: 5 });
  if (!server.listening) await once(server, "listening");
});

after(() => {
  server.closeAllConnections();
  server.close();
});

type Res = { status: number; body: string; json: () => any };

function call(method: string, path: string, opts: { body?: unknown; headers?: Record<string, string> } = {}): Promise<Res> {
  const raw = opts.body === undefined ? undefined : typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body);
  return new Promise((resolve, reject) => {
    const req = request(
      {
        host: "127.0.0.1", port, method, path,
        headers: { host: `127.0.0.1:${port}`, ...(raw !== undefined ? { "content-type": "application/json" } : {}), ...opts.headers },
      },
      (res) => {
        let body = "";
        res.setEncoding("utf8").on("data", (c) => (body += c)).on("end", () => resolve({ status: res.statusCode!, body, json: () => JSON.parse(body) }));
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
  const req = request({ host: "127.0.0.1", port, path: "/stream", headers: { host: `127.0.0.1:${port}` } });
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
  assert.equal((await call("GET", "/%2e%2e/package.json")).status, 404);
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

test("bad hook input never blocks Claude Code", async () => {
  const bad = await call("POST", "/hooks/claude", { body: "{ not json" });
  assert.deepEqual([bad.status, bad.body], [200, ""]);
  // Over the 5 MB cap: answered early with "no decision". fetch copes with the early answer; a raw socket may see a reset.
  const huge = await fetch(`http://127.0.0.1:${port}/hooks/claude`, {
    method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pad: "x".repeat(6 * 1024 * 1024) }),
  });
  assert.deepEqual([huge.status, await huge.text()], [200, ""]);
  // Server still healthy afterwards.
  assert.equal((await call("GET", "/api/projects")).status, 200);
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
  assert.equal((await api("/api/budget", { session_id: "b1", usd: 0.05 })).status, 200);

  assert.equal((await call("POST", "/v1/logs", { body: otlpCost("b1", 0.06) })).status, 200);
  const stopped = (await hook("b1", "PreToolUse", { tool_name: "Bash" })).json();
  assert.equal(stopped.continue, false);
  assert.match(stopped.stopReason, /budget of \$0\.05 reached/);

  const events = (await call("GET", "/api/project?name=shop")).json().events;
  assert.ok(events.some((e: any) => e.session_id === "b1" && e.type === "budget"));

  await api("/api/budget", { session_id: "b1", usd: 1 });
  assert.equal((await hook("b1", "PreToolUse", { tool_name: "Bash" })).body, "");
});

test("telemetry in protobuf or for unknown sessions is ignored", async () => {
  const proto = await call("POST", "/v1/logs", { body: "binary", headers: { "content-type": "application/x-protobuf" } });
  assert.equal(proto.status, 200);
  await call("POST", "/v1/logs", { body: otlpCost("never-seen", 5) });
  const projects = (await call("GET", "/api/projects")).json();
  assert.ok(projects.every((p: any) => p.cost_usd < 5));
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

test("deny sends the user's reason; 'terminal' hands the question back", async () => {
  const close = await openPage();
  try {
    let answer = hook("p3", "PermissionRequest", { tool_name: "Bash", tool_input: { command: "rm -rf /" } });
    let p = await waitForApproval("p3");
    await api("/api/decide", { id: p.id, choice: "deny", message: "  not that folder  " });
    assert.deepEqual((await answer).json().hookSpecificOutput.decision, { behavior: "deny", message: "not that folder" });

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
  } finally {
    close();
  }
});
