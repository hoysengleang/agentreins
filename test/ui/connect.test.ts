// The page's list of agent tools, and the code it offers for any other agent: each example is run against a real office.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { DemoOffice } from "../../ui/demo.js";
import { SNIPPETS, canHire, costIsOff, toolMark, toolName, withoutDollars } from "../../ui/lib/tools.js";
import { onPath } from "../../src/setup/connect.js";
import { TOOLS } from "../../src/tools.js";
import { office, quiet } from "../helpers.js";

quiet();
const run = promisify(execFile);

test("the page knows every tool by the same name, and each has a mark of its own", () => {
  for (const { id, name } of TOOLS) {
    assert.equal(toolName(id), name);
    assert.equal(toolMark(name), toolMark(id), "also by the name a wrapped one gets");
    assert.match(toolMark(id), /^[A-Z][a-z]$/);
  }
  assert.equal(new Set(TOOLS.map((t) => toolMark(t.id))).size, TOOLS.length);
});

test("an agent of your own has a name and a mark too", () => {
  for (const [source, name, mark] of [["aider", "aider", "Ai"], ["night-watch", "night-watch", "Nw"], ["Łukasz bot", "Łukasz bot", "Łb"], ["x", "x", "X"], ["助手", "助手", "助手"], ["", "Agent", "Ag"], [null, "Agent", "Ag"], ["---", "---", "?"], ["constructor", "constructor", "Co"]] as const) {
    assert.deepEqual([toolName(source), toolMark(source)], [name, mark], String(source));
  }
});

test("only Claude Code is asked to switch cost tracking on, and who never says what it costs is named", () => {
  const team = (source: string, cost_usd = 0, tool_calls = 9, estimated = false) => ({ source, cost_usd, estimated, agents: [{ tool_calls }] });
  assert.equal(costIsOff([team("opencode")]), false, "nothing to switch on there");
  assert.equal(costIsOff([team("claude-code"), team("opencode", 1)]), true);
  assert.equal(costIsOff([team("claude-code"), team("claude-code", 0.2)]), false);
  assert.deepEqual(withoutDollars([team("hermes"), team("hermes"), team("opencode", 0.4), team("codex", 0, 9, true), team("claude-code"), team("aider", 0, 1), team("release-bot")]), ["Hermes", "release-bot"]);
});

test("hiring is offered where Claude Code works, or where a project has custom agents already", () => {
  const none = { project: [], personal: [{ name: "mine" }] }, some = { project: [{ name: "tester" }], personal: [] };
  assert.deepEqual([canHire([{ source: "claude-code" }, { source: "codex" }], none), canHire([{ source: "opencode" }], none), canHire([], null), canHire([{ source: "opencode" }], some)], [true, false, false, true]);
});

test("the demo office answers like the real one, with teams from different agents, and connects nothing", async () => {
  const demo: any = new DemoOffice(() => {}), o = await office();
  try {
    for (const { project } of await demo.request("/api/projects")) {
      const real = await o.get("/api/tools"), made = await demo.request("/api/tools?project=" + project), { sessions } = await demo.request("/api/project?name=" + project);
      assert.deepEqual(Object.keys(made).sort(), Object.keys(real).sort());
      assert.deepEqual(made.tools.map((t: any) => [t.id, t.name]), real.tools.map((t: any) => [t.id, t.name]));
      assert.deepEqual(Object.keys(made.heard).sort(), sessions.map((s: any) => s.source).sort(), "every team is somebody's");
      assert.equal(new Set(sessions.map((s: any) => s.source)).size, sessions.length);
    }
    await assert.rejects(demo.request("/api/connect", { tool: "codex" }), /demo office/);
  } finally { demo.close(); o.close(); }
});

const PROJECT = `it's "my" shop`; // a name that would break careless quotes
const WAYS: Record<keyof typeof SNIPPETS, [program: string, args: (code: string) => string[]]> = {
  javascript: [process.execPath, (code) => ["--input-type=module", "-e", code]],
  python: ["python3", (code) => ["-c", code]],
  curl: ["sh", (code) => ["-c", code]],
};

for (const [way, [program, args]] of Object.entries(WAYS)) {
  const code = (port: number) => SNIPPETS[way as keyof typeof SNIPPETS]({ port, project: PROJECT });
  const missing = !(program === process.execPath || onPath(program)) || (way === "curl" && !onPath("curl"));

  test(`the ${way} example works as it stands`, { skip: missing && `no ${program} here` }, async () => {
    const o = await office();
    try {
      await run(program, args(code(o.port)));
      const team = await o.team(PROJECT), lead = team.agents[0];
      assert.equal(team.source, "my-agent");
      assert.equal(team.task, "Fix the login");
      assert.deepEqual([lead.status, lead.tool_calls, lead.last_summary], way === "curl" ? ["running", 0, null] : ["idle", 1, "npm test"]);
    } finally { o.close(); }
  });

  if (way !== "curl") test(`the ${way} example carries on when the office is closed`, { skip: missing && `no ${program} here` }, async () => {
    await run(program, args(code(9))); // nothing listens there
  });
}
