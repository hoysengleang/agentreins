// `agentreins run`: any command shows up in the office, and Stop really ends it.
import { after, before, mock, test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { nameOf, run } from "../src/run.js";
import { TOOLS } from "../src/tools.js";
import { freePort, office, tempDir } from "./helpers.js";

const said: string[] = [];
mock.method(console, "log", () => {});
mock.method(console, "error", (text: string) => said.push(String(text)));
let o: Awaited<ReturnType<typeof office>>;
before(async () => { o = await office(); });
after(() => o.close());

const node = (code: string, ...args: string[]) => [process.execPath, "-e", code, ...args];
const until = async <T>(what: () => T | Promise<T>): Promise<NonNullable<T>> => {
  for (let i = 0; i < 200; i++) { const got = await what(); if (got) return got as NonNullable<T>; await new Promise((r) => setTimeout(r, 25)); }
  throw new Error("waited too long");
};
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

test("the command is a team while it runs, can add its own steps, and its exit code comes back", async () => {
  const code = await run({
    command: node(`fetch(process.env.AGENTREINS_URL, { method: "POST", body: JSON.stringify({ event: "tool_call", tool: "bash", input: "ls -la" }) }).then(() => process.exit(3))`),
    port: o.port, name: "Crawler", project: "runs", everyMs: 20,
  });
  assert.equal(code, 3);
  const team = await o.team("runs"), [lead] = team.agents;
  assert.deepEqual([team.source, lead.status, lead.tool_calls, lead.last_tool, lead.last_summary], ["Crawler", "idle", 1, "Bash", "ls -la"]);
  assert.ok(team.ended);
  assert.match(team.task, /-e ['"]fetch/); // Windows quotes the other way
  assert.deepEqual((await o.events("runs")).map((e) => e.type), ["prompt", "tool_call", "stop", "session_end"], "saying it's still there fills no history");
});

test("Stop ends the program and what it started, even if they don't listen to Ctrl+C", { skip: process.platform === "win32" }, async () => {
  const file = join(tempDir(), "pids"), deaf = `process.on("SIGINT", () => {}); setInterval(() => {}, 1e3);`;
  const command = node(`${deaf} const c = require("node:child_process").spawn(process.execPath, ["-e", process.argv[1]], { stdio: "ignore" }); require("node:fs").writeFileSync(process.argv[2], process.pid + " " + c.pid)`, deaf, file);
  const done = run({ command, port: o.port, name: "deaf", project: "stops", everyMs: 20, graceMs: 300 });
  await until(() => existsSync(file) && readFileSync(file, "utf8"));
  const pids = readFileSync(file, "utf8").split(" ").map(Number), team = await until(() => o.team("stops"));
  assert.deepEqual(pids.map(alive), [true, true]);
  await new Promise((r) => setTimeout(r, 200)); // until the second one is deaf too
  await o.call("POST", "/api/stop", { session_id: team.session_id });
  assert.equal(await done, 143, "ended by SIGTERM");
  assert.deepEqual(pids.map(alive), [false, false]);
  assert.equal((await o.team("stops")).agents[0].status, "stopped");
  assert.match(said.at(-1)!, /Stopped from agentreins/);
});

test("without an office it runs all the same, says so once, and shows up when one opens", async () => {
  said.length = 0;
  const port = await freePort(), file = join(tempDir(), "go");
  const done = run({ command: node(`setInterval(() => { if (require("node:fs").existsSync(process.argv[1])) process.exit(0) }, 20)`, file), port, project: "later", name: "late", everyMs: 20 });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(said.length, 1);
  assert.match(said[0], new RegExp(`no office on port ${port}`));
  const opened = await office({ port });
  try {
    await until(() => opened.team("later"));
    writeFileSync(file, "");
    assert.equal(await done, 0);
    assert.ok((await opened.team("later")).ended);
  } finally { writeFileSync(file, ""); opened.close(); }
});

test("a command that isn't there says so, and leaves no team behind", { skip: process.platform === "win32" }, async () => { // there the shell says it
  assert.equal(await run({ command: ["no-such-agent-here"], port: o.port, project: "typo" }), 127);
  assert.match(said.at(-1)!, /can't find no-such-agent-here/);
  assert.equal(await o.team("typo"), undefined);
});

test("it's named after the program, or the script that a program runs", () => {
  const names = (...commands: string[]) => commands.map((c) => nameOf(c.split(" ")));
  assert.deepEqual(names("aider --model x", "/usr/bin/ollama run llama3", "python3 -u bots/crawl.py --fast", "python3.12 -m my_agent", "npx -y @acme/helper@latest", "uv run agent.py", "node", "bash ./go.sh", "agent.exe"),
    ["aider", "ollama", "crawl", "my_agent", "helper", "agent", "node", "go", "agent"]);
});

const cli = (...args: string[]) => new Promise<{ code: unknown; out: string; err: string }>((done) => {
  const child = execFile(process.execPath, ["--import", "tsx", "src/cli.ts", ...args], { timeout: 20_000 }, (_, out, err) => done({ code: child.exitCode, out: out.trim(), err }));
});

test("on the command line, --agent takes one name, a list, or both, and anything else says what to do", async () => {
  const dir = tempDir(), [some, typo, help] = await Promise.all([cli("init", dir, "--agent", "Claude,gemini", "--agent", "goose"), cli("init", dir, "--agent", "aider"), cli("--help")]);
  assert.equal(some.code, 0, some.err);
  assert.match(some.out, /is connected to Claude Code, Gemini CLI and Goose/);
  assert.deepEqual([".claude/settings.local.json", ".gemini/settings.json", ".agents/plugins/agentreins/hooks/hooks.json", ".codex"].map((f) => existsSync(join(dir, f))), [true, true, true, false]);
  assert.equal(typo.code, 1);
  assert.match(typo.err, /"aider" isn't in the list: claude, codex.*run -- <its command>/s);
  for (const { command } of TOOLS) assert.ok(help.out.includes(command), `--help doesn't name ${command}`);
  const gone = await cli("remove", dir, "--agent", "claude,gemini,goose");
  assert.deepEqual([gone.code, readdirSync(dir)], [0, []]);
});

test("on the command line, everything after the command is its own", async () => {
  const file = join(tempDir(), "echo.js"), port = String(o.port);
  writeFileSync(file, "console.log(process.argv.slice(2).join(' ')); process.exitCode = 4");
  const [plain, dashes, none, typo] = await Promise.all([
    cli("run", "--port", port, "node", file, "--port", "1", "-v"), cli("--port", port, "run", "--name", "Echo", "--project", "words", "--", "node", file, "--", "a b"), cli("run"), cli("run", "--nmae", "x"),
  ]);
  assert.deepEqual([plain.code, plain.out, dashes.code, dashes.out], [4, "--port 1 -v", 4, "-- a b"]);
  const words = await o.team("words");
  assert.equal(words.source, "Echo");
  assert.match(words.task, /echo\.js['"]? -- ['"]a b['"]$/); // the path is quoted too if it has a ~ in it, like RUNNER~1
  assert.deepEqual([none.code, typo.code], [1, 1]);
  assert.match(none.err, /say what to run/);
  assert.match(typo.err, /Unknown option '--nmae'/);
});
