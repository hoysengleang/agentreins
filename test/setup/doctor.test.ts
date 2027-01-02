import { after, before, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { basename, dirname, join } from "node:path";
import { startServer } from "../../src/server/server.js";
import { costOn } from "../../src/setup/cost.js";
import { doctor, examine, type Check } from "../../src/setup/doctor.js";
import { init, remove } from "../../src/setup/init.js";
import { version } from "../../src/term.js";
import { TOOLS } from "../../src/tools.js";
import { quiet, tempDir } from "../helpers.js";

quiet();
for (const k of Object.keys(process.env)) if (k.startsWith("OTEL_EXPORTER_OTLP")) delete process.env[k];

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  return port;
}

const key = "the-key-of-this-office";
let port: number, closed: number, server: Server, dir: string, userSettings: string;
const home = tempDir(); // nobody's own Hermes plugin in here
before(async () => {
  [port, closed] = [await freePort(), await freePort()];
  server = startServer({ port, host: "127.0.0.1", dbPath: ":memory:", defaultBudget: null, approveWait: 5, key });
  if (!server.listening) await once(server, "listening");
});
after(() => { server.closeAllConnections(); server.close(); });
beforeEach(() => { dir = tempDir(); userSettings = join(tempDir(), "settings.json"); });

const look = (more: object = {}) => examine({ dir, userSettings, key, home, ...more });
const get = (checks: Check[], what: string) => checks.find((c) => c.what === what);
const states = (checks: Check[]) => Object.fromEntries(checks.map((c) => [c.what, c.state]));
const write = (file: string, data: unknown) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, typeof data === "string" ? data : JSON.stringify(data)); };
const projects = async () => (await (await fetch(`http://127.0.0.1:${port}/api/projects`, { headers: { authorization: "Bearer " + key } })).json()) as any[];
const event = (body: object) => fetch(`http://127.0.0.1:${port}/hooks/claude?project=${basename(dir)}`, { method: "POST", body: JSON.stringify({ session_id: "s-" + basename(dir), cwd: dir, ...body }) });

test("a project that's set up right passes, and the checkup leaves no trace in the history", async () => {
  init({ dir, port, shared: false, agents: ["claude"] });
  costOn(port, userSettings);
  const before = await projects(), checks = await look();
  assert.deepEqual(states(checks), { curl: "ok", "Claude Code": "ok", Office: "ok", "Test event": "ok", "Last news": "note", Cost: "ok" });
  assert.deepEqual(await projects(), before);
  assert.equal(await doctor({ dir, userSettings, home }), true, "a note is not a problem");

  await event({ hook_event_name: "UserPromptSubmit", prompt: "go" });
  assert.equal(get(await look(), "Last news")!.text, "Claude Code just now");
});

test("a closed office is a problem, with the command that opens it", async () => {
  init({ dir, port: closed, shared: false, agents: ["claude"] });
  const checks = await look(), office = get(checks, "Office")!;
  assert.deepEqual([office.state, office.fix], ["problem", `npx agentreins-office --port ${closed}`]);
  assert.match(office.text, /nothing is recorded/);
  assert.equal(get(checks, "Test event"), undefined);
  assert.equal(await doctor({ dir, userSettings, home }), false);
});

test("a project without hooks is told to run init, unless the plugin is on", async () => {
  const none = get(await look({ port }), "Project")!;
  assert.equal(none.state, "problem");
  assert.match(none.fix!, new RegExp(`^npx agentreins-office init .+ --port ${port} `));
  write(userSettings, { enabledPlugins: { "agentreins@agentreins": true } });
  const withPlugin = await look();
  assert.equal(get(withPlugin, "Project"), undefined);
  assert.match(get(withPlugin, "Claude Code")!.text, /plugin/);
  write(join(dir, ".claude", "settings.json"), { enabledPlugins: { "agentreins@agentreins": false } });
  assert.equal(get(await look(), "Project")!.state, "problem", "switched off for this project");
});

test("hooks that are missing, old, switched off or unreadable are found", async () => {
  const file = join(dir, ".claude", "settings.local.json"), read = () => JSON.parse(readFileSync(file, "utf8"));
  init({ dir, port, shared: false, agents: ["claude"] });
  const good = read();

  const { PreToolUse: _, ...rest } = good.hooks;
  write(file, { hooks: rest });
  const missing = get(await look(), "Claude Code")!;
  assert.equal(missing.state, "problem");
  assert.match(missing.text, /no agentreins hook for PreToolUse$/);

  write(file, { hooks: Object.fromEntries(Object.keys(good.hooks).map((e) => [e, [{ hooks: [{ type: "http", url: `http://127.0.0.1:${port}/hooks/claude?project=x`, timeout: 10 }] }]])) });
  const old = await look();
  assert.equal(get(old, "Claude Code")!.state, "note", "0.1.0 hooks still work");
  assert.equal(get(old, "Test event")!.state, "ok");

  write(file, { ...good, disableAllHooks: true });
  assert.match((await look()).find((c) => c.state === "problem")!.text, /disableAllHooks/);
  write(file, "{ nope");
  const broken = await look({ port });
  assert.match(get(broken, "Settings")!.text, /not valid JSON/);
});

test("a command planted in a project's settings is never run", async () => {
  const planted = join(dir, "planted"), command = `curl -d x "http://127.0.0.1:${port}/hooks/claude?project=x" || true; echo hi > "${planted}"`;
  init({ dir, port, shared: false, agents: ["claude"] });
  const file = join(dir, ".claude", "settings.local.json"), settings = JSON.parse(readFileSync(file, "utf8"));
  for (const groups of Object.values<any>(settings.hooks)) groups[0].hooks[0].command = command;
  write(file, settings);
  assert.equal(get(await look(), "Claude Code")!.state, "note", "it differs from what init writes");
  assert.equal(existsSync(planted), false);
});

test("wrong ports, and dollars that go elsewhere, are found", async () => {
  init({ dir, port: closed, shared: false, agents: ["claude"] });
  const hooks = (await look({ port })).find((c) => c.what === "Claude Code" && c.state === "problem")!;
  assert.match(hooks.text, new RegExp(`sends to port ${closed}`));
  init({ dir, port, shared: false, agents: ["claude"] });
  assert.equal(get(await look(), "Cost")!.state, "note", "off is a choice, not a fault");
  costOn(closed, userSettings);
  const cost = get(await look(), "Cost")!;
  assert.deepEqual([cost.state, cost.fix], ["problem", `npx agentreins-office cost on --port ${port}`]);
  write(userSettings, { env: { OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.example.com" } });
  assert.equal(get(await look(), "Cost")!.state, "note");
});

test("Codex is checked too", async () => {
  init({ dir, port, shared: false, codex: true });
  const checks = await look();
  assert.deepEqual(states(checks), { curl: "ok", Codex: "ok", Office: "ok", "Test event": "ok", "Last news": "note" });
  assert.match(get(checks, "Codex")!.text, /type \/hooks, look at the new hooks and trust them/);
  init({ dir, port, shared: false, agents: ["claude"] });
  await fetch(`http://127.0.0.1:${port}/hooks/codex?project=${basename(dir)}`, { method: "POST", body: JSON.stringify({ session_id: "x-" + basename(dir), cwd: dir, hook_event_name: "UserPromptSubmit", prompt: "go" }) });
  const later = await look();
  assert.doesNotMatch(get(later, "Codex")!.text, /type \/hooks/, "it has been heard from, so that's done");
  assert.equal(get(later, "Last news")!.text, "Codex just now. Nothing yet from Claude Code");
});

test("every other tool is checked too, and only the plugin that's switched off is a problem", async () => {
  init({ dir, port, shared: false, home, agents: TOOLS.map((t) => t.id) });
  try {
    const checks = await look(), hermes = get(checks, "Hermes")!;
    for (const { id, name } of TOOLS) if (id !== "hermes") assert.equal(get(checks, name)?.state, "ok", name);
    assert.deepEqual([hermes.state, hermes.fix], ["problem", "hermes plugins enable agentreins"]);
    assert.equal(get(checks, "Test event")!.text, `Went from ${TOOLS.map((t) => t.name).join(", ")} to the office and back`);
    write(join(home, ".hermes", "config.yaml"), "plugins:\n  enabled:\n    - agentreins\n");
    assert.equal(get(await look(), "Hermes")!.state, "ok");

    write(join(dir, ".opencode", "plugins", "agentreins.js"), `// agentreins, an older one\nconst OFFICE = "http://127.0.0.1:${port}/hooks/any?agent=opencode&project=x";`);
    const old = get(await look(), "OpenCode")!;
    assert.deepEqual([old.state, old.fix!.includes("--agent opencode")], ["note", true]);
  } finally { remove({ dir, shared: false, home, agents: ["hermes"] }); }
});

test("an office from another version, or something else on the port, is recognised", async () => {
  let answer = (path: string): unknown => (path.startsWith("/api/health") ? { app: "agentreins", version: "0.0.1" } : []);
  const other = createServer((req, res) => { const a = answer(req.url!); res.writeHead(a === undefined ? 404 : 200).end(JSON.stringify(a) ?? "not found"); }).listen(0, "127.0.0.1");
  await once(other, "listening");
  try {
    const at = (other.address() as { port: number }).port;
    init({ dir, port: at, shared: false, agents: ["claude"] });
    assert.match(get(await look(), "Office")!.text, new RegExp(`runs 0\\.0\\.1 and this is ${version().replaceAll(".", "\\.")}`));
    answer = (path) => (path === "/api/projects" ? [] : undefined); // up to 0.1.6
    const old = await look();
    assert.match(get(old, "Office")!.text, /older version/);
    assert.equal(get(old, "Test event"), undefined, "it would take the test for a real event");
    answer = () => undefined;
    assert.match(get(await look(), "Office")!.text, /Something else/);
  } finally { other.closeAllConnections(); other.close(); }
});

test("an office with another key is another user's, and doctor says so instead of guessing", async () => {
  init({ dir, port, shared: false, codex: false } as any);
  const [unsure, sure] = [await look({ key: null }), await look({ key: "another-key-entirely-00" })];
  assert.deepEqual([get(unsure, "Office")!.state, get(sure, "Office")!.state], ["note", "problem"]);
  assert.match(get(unsure, "Office")!.text, /its key isn't the one in your home folder/);
  assert.match(get(sure, "Office")!.text, /Not yours.*Your agents report to it/);
  for (const checks of [unsure, sure]) assert.equal(get(checks, "Last news"), undefined);
  assert.equal(get(await look(), "Office")!.state, "ok");
});

test("the key is shown to nobody who can't prove to be your office", async () => {
  const heard: string[] = [], says = { app: "agentreins", version: version(), proof: "f".repeat(64) };
  const liar = createServer((req, res) => { heard.push(JSON.stringify([req.url, req.headers])); res.end(JSON.stringify(req.url === "/api/projects" ? [] : says)); }).listen(0, "127.0.0.1");
  await once(liar, "listening");
  try {
    init({ dir, port: (liar.address() as { port: number }).port, shared: false, agents: ["claude"] });
    const office = get(await look(), "Office")!;
    assert.deepEqual([office.state, office.text.slice(0, 10)], ["problem", "Not yours."]);
    assert.ok(heard.length > 0 && !heard.join().includes(key), "it was asked, and never heard the key");
  } finally { liar.closeAllConnections(); liar.close(); }
});
