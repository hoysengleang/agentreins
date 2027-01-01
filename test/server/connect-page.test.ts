// Connecting agent tools from the page: what it asks, and what a click on Connect does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOOLS } from "../../src/tools.js";
import { office, quiet, tempDir } from "../helpers.js";

quiet();

/** An office that was started in a project's folder, with an empty home. */
async function opened(startedIn?: string) {
  const home = tempDir(), dir = startedIn ?? join(home, "shop");
  mkdirSync(dir, { recursive: true });
  const o = await office({ startedIn: startedIn === "home" ? home : dir, home });
  const tools = async (project?: string) => o.get("/api/tools" + (project ? "?project=" + project : ""));
  return { o, home, dir, tools, one: async (id: string, project?: string) => (await tools(project)).tools.find((t: any) => t.id === id), connect: (body: object) => o.call("POST", "/api/connect", body) };
}

test("every tool can be connected and disconnected with one click", async () => {
  const { o, home, dir, tools, one, connect } = await opened();
  try {
    const first = await tools();
    assert.equal(realpathSync(first.dir), realpathSync(dir));
    assert.equal(first.project, "shop");
    assert.deepEqual(first.tools.map((t: any) => [t.id, t.connected]), TOOLS.map((t) => [t.id, "no"]));
    for (const { id } of TOOLS) {
      const r = await connect({ tool: id });
      assert.equal(r.status, 200, id + r.body);
      for (const file of r.json().files) assert.ok(existsSync(file) && file.startsWith(realpathSync(home)) || file.startsWith(home), file);
      assert.equal((await one(id)).connected, "yes", id);
    }
    assert.equal((await one("hermes")).off, true, "Hermes still has to switch it on");
    for (const { id } of TOOLS) {
      assert.equal((await connect({ tool: id, on: false })).status, 200);
      assert.equal((await one(id)).connected, "no", id);
    }
    assert.deepEqual(readdirSync(dir), [], "nothing is left behind");
  } finally { o.close(); }
});

test("an open page hears that something was connected", async () => {
  const { o, connect } = await opened();
  const said: string[] = [], stop = new AbortController();
  try {
    const { body } = await fetch(`http://127.0.0.1:${o.port}/stream`, { signal: stop.signal });
    const reading = (async () => { for await (const part of body!) { said.push(Buffer.from(part).toString()); if (said.join("").includes('"tools"')) return; } })();
    await connect({ tool: "opencode" });
    await reading;
  } finally { stop.abort(); o.close(); }
});

test("what can't be connected says why, and nothing is overwritten", async () => {
  const { o, dir, connect } = await opened();
  try {
    assert.equal((await connect({ tool: "nobody" })).status, 400);
    const unknown = await connect({ tool: "codex", project: "elsewhere" });
    assert.equal(unknown.status, 404);
    assert.match(unknown.body, /Run init there/);
    mkdirSync(join(dir, ".gemini"));
    writeFileSync(join(dir, ".gemini", "settings.json"), "// mine\n{}");
    const broken = await connect({ tool: "gemini" });
    assert.equal(broken.status, 409);
    assert.match(broken.body, /comments in it.*won't overwrite/);
  } finally { o.close(); }
});

test("started in your home folder: it names no project, and only connects what works everywhere", async () => {
  const { o, tools, one, connect } = await opened("home");
  try {
    assert.deepEqual([(await tools()).dir, (await tools()).project], [null, null]);
    assert.equal((await connect({ tool: "claude" })).status, 404);
    assert.equal((await connect({ tool: "hermes" })).status, 200);
    assert.equal((await one("hermes")).connected, "yes");
  } finally { o.close(); }
});

test("a project is connected where its agents work, and it shows when each was last heard", async () => {
  const { o, home, tools, one, connect } = await opened();
  const api = join(home, "api");
  mkdirSync(api);
  try {
    const t0 = Date.now() / 1000;
    await o.call("POST", "/hooks/any", { event: "prompt", agent: "night-watch", project: "api", cwd: api, text: "Look around" });
    const seen = await tools("api");
    assert.equal(realpathSync(seen.dir), realpathSync(api));
    assert.ok(seen.heard["night-watch"] >= t0 - 1 && seen.heard["night-watch"] <= seen.now);
    assert.deepEqual((await tools("shop")).heard, {}, "another project didn't hear it");
    assert.ok((await tools()).heard["night-watch"], "without a project: anywhere");
    assert.equal((await connect({ tool: "codex", project: "api" })).status, 200);
    assert.ok(existsSync(join(api, ".codex", "hooks.json")));
    assert.equal((await one("codex", "api")).connected, "yes");
    assert.equal((await one("codex")).connected, "no", "the folder the office was started in isn't");
  } finally { o.close(); }
});

test("Cursor's events arrive both ways it hands them over: piped in, or pasted behind the command", { skip: process.platform === "win32" }, async () => {
  const project = `it's "my" shop`, { o, dir, connect } = await opened(join(tempDir(), project));
  try {
    assert.equal((await connect({ tool: "cursor" })).status, 200);
    const { command } = JSON.parse(readFileSync(join(dir, ".cursor", "hooks.json"), "utf8")).hooks.preToolUse[0];
    const ways: Record<string, (event: string) => string> = { pasted: (e) => `${command} <<'CURSOR_HOOK_EOF'\n${e}\nCURSOR_HOOK_EOF`, piped: (e) => `printf %s '${Buffer.from(e).toString("base64")}' | base64 -d | ${command}` };
    for (const [id, way] of Object.entries(ways)) {
      const event = { hook_event_name: "preToolUse", conversation_id: id, workspace_roots: [dir], tool_name: "Shell", tool_input: { command: `echo "it's ${id}"` }, tool_use_id: id };
      const said = await new Promise((done) => execFile("sh", ["-c", way(JSON.stringify(event))], { timeout: 5000 }, (err, out) => done([err, out])));
      assert.deepEqual(said, [null, ""], id);
      assert.equal((await o.team(project, id)).agents[0].last_summary, `echo "it's ${id}"`);
    }
  } finally { o.close(); }
});
