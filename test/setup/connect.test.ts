import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { spawnSync } from "node:child_process";
import { connect, disconnect, look, onPath, overview, projectFolder } from "../../src/setup/connect.js";
import { init, remove } from "../../src/setup/init.js";
import { TOOLS, toolOf } from "../../src/tools.js";
import { gitRepo, quiet, tempDir } from "../helpers.js";

quiet();
const write = (file: string, text: string) => { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, text); };
const all = (dir: string) => readdirSync(dir, { recursive: true, encoding: "utf8" }).sort();
const place = () => ({ dir: tempDir(), home: tempDir() });
const state = (p: { dir: string; home: string }, id: string, port = 7788) => overview(p.dir, port, p.home).find((t) => t.id === id)!;

for (const tool of TOOLS) test(`${tool.name} is connected once, moved with the port, and leaves nothing behind`, () => {
  const p = place();
  assert.equal(state(p, tool.id).connected, "no");

  const first = connect(tool, { ...p, port: 7788, project: "my shop" });
  assert.equal(first.added, Object.keys(tool.events).length + Object.keys(tool.plugin?.files ?? {}).length);
  for (const file of first.files) assert.match(readFileSync(file, "utf8"), /agentreins|\/hooks\//);
  assert.equal(state(p, tool.id).connected, "yes");
  assert.equal(state(p, tool.id, 9000).connected, "old", "it sends to another office");
  const written = first.files.map((f) => readFileSync(f, "utf8"));
  assert.deepEqual(connect(tool, { ...p, port: 7788, project: "my shop" }), { files: first.files, added: 0, updated: 0 });
  assert.deepEqual(first.files.map((f) => readFileSync(f, "utf8")), written);

  assert.ok(connect(tool, { ...p, port: 9000, project: "my shop" }).updated > 0);
  const [found] = look(tool, p);
  assert.deepEqual([found.same, found.missing, found.address!.port], [true, [], 9000]);
  assert.equal(found.address!.project, tool.plugin?.home ? null : "my shop");

  assert.ok(disconnect(tool, p).length > 0);
  assert.deepEqual([all(p.dir), all(p.home)], [[], tool.plugin?.home ? [tool.plugin.home.folder] : []], "the tool's own folder stays");
  assert.deepEqual(disconnect(tool, p), []);
});

for (const tool of TOOLS.filter((t) => t.hooks)) test(`${tool.name}'s other settings and hooks stay as they are`, () => {
  const p = place(), { file, flat, start = {} } = tool.hooks!, path = join(p.dir, file), [event] = Object.keys(tool.events);
  const theirs = flat ? { command: "echo hi" } : { matcher: "x", hooks: [{ type: "command", command: "echo hi" }] };
  const before = { ...start, theme: "dark", hooks: { [event]: [theirs], TheirOwnEvent: [theirs] } };
  write(path, JSON.stringify(before));
  connect(tool, { ...p, port: 7788 });
  const now = JSON.parse(readFileSync(path, "utf8"));
  assert.deepEqual([now.theme, now.hooks.TheirOwnEvent, now.hooks[event][0], now.hooks[event].length], ["dark", [theirs], theirs, 2]);
  disconnect(tool, p);
  assert.deepEqual(JSON.parse(readFileSync(path, "utf8")), before);
});

test("a hook that can't reach the office says nothing, or what its tool wants to read, and never fails", () => {
  for (const tool of TOOLS.filter((t) => t.hooks)) {
    const hook: any = tool.hooks!.hook("true", 9), dir = tempDir();
    connect(tool, { dir, port: 1 });
    const text = readFileSync(join(dir, tool.hooks!.file), "utf8"), command = /"(?:command|bash)": ("(?:sh -c '|curl)(?:[^"\\]|\\.)*")/.exec(text)?.[1];
    assert.ok(command && /^(true|sh -c 'true')$/.test(hook.command ?? hook.bash), tool.name);
    const run = spawnSync("sh", ["-c", JSON.parse(command!)], { input: "{}", encoding: "utf8" });
    assert.deepEqual([run.status, run.stdout.trim(), run.stderr], [0, tool.hooks!.nothing ?? "", ""], tool.name);
  }
});

test("a file that isn't ours, or can't be read, is left alone", () => {
  const p = place(), file = join(p.dir, ".opencode", "plugins", "agentreins.js");
  write(file, "export const Mine = 1");
  assert.throws(() => connect(toolOf("opencode")!, { ...p, port: 7788 }), /somebody else's/);
  assert.deepEqual(disconnect(toolOf("opencode")!, p), []);
  assert.equal(readFileSync(file, "utf8"), "export const Mine = 1");

  const settings = join(p.dir, ".gemini", "settings.json"), text = `{\n  // mine\n  "theme": "dark"\n}`;
  write(settings, text);
  assert.throws(() => connect(toolOf("gemini")!, { ...p, port: 7788 }), /not valid JSON \(it has comments in it\)/);
  assert.equal(state(p, "gemini").connected, "no");
  assert.equal(readFileSync(settings, "utf8"), text);
  write(settings, `{ "hooks": { "BeforeTool": "mine" } }`);
  assert.throws(() => connect(toolOf("gemini")!, { ...p, port: 7788 }), /hooks\.BeforeTool isn't a list/);
});

test("settings that are a link to another file of the project stay a link", { skip: process.platform === "win32" }, () => {
  const p = place(), real = join(p.dir, "agents", "codex-hooks.json"), link = join(p.dir, ".codex", "hooks.json");
  write(real, "");
  mkdirSync(dirname(link));
  symlinkSync(real, link);
  connect(toolOf("codex")!, { ...p, port: 7788 });
  assert.match(readFileSync(real, "utf8"), /\/hooks\/codex/);
  disconnect(toolOf("codex")!, p);
  assert.deepEqual([JSON.parse(readFileSync(real, "utf8")), existsSync(link)], [{}, true]);
});

test("a cloned project can't make us write in your own files", { skip: process.platform === "win32" }, () => {
  const notes = '{ "agentreins": "// my notes about agentreins, with /hooks/any in them" }\n';
  for (const tool of TOOLS.filter((t) => !t.plugin?.home)) for (const whole of [false, true]) { // one file is a link, or the whole folder
    const p = place(), mine = join(p.home, "mine"), at = tool.hooks?.file ?? Object.values(tool.plugin!.files)[0];
    mkdirSync(mine);
    if (!whole) write(join(mine, "notes"), notes);
    const link = whole ? dirname(join(p.dir, at)) : join(p.dir, at);
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(whole ? mine : join(mine, "notes"), link);
    assert.throws(() => connect(tool, { ...p, port: 7788 }), /leads out of this project, to/, `${tool.name}, ${whole}`);
    assert.deepEqual(all(mine), whole ? [] : ["notes"], tool.name);
    if (!whole) assert.equal(readFileSync(join(mine, "notes"), "utf8"), notes, tool.name);
  }
});

test("a settings file that never ends, or that nobody writes to, can't hold us up", { skip: process.platform === "win32", timeout: 20_000 }, () => {
  for (const tool of TOOLS.filter((t) => t.hooks)) for (const kind of ["pipe", "device", "huge"]) {
    const p = place(), file = join(p.dir, tool.hooks!.file);
    mkdirSync(dirname(file), { recursive: true });
    if (kind === "pipe") spawnSync("mkfifo", [file]);
    else if (kind === "device") symlinkSync("/dev/zero", file);
    else { writeFileSync(file, "{"); truncateSync(file, 2 ** 31); }
    assert.throws(() => connect(tool, { ...p, port: 7788 }), /isn't a plain file|far too big/, `${tool.name}, ${kind}`);
    assert.throws(() => disconnect(tool, p), /isn't a plain file|far too big/, `${tool.name}, ${kind}`);
    assert.equal(state(p, tool.id).connected, "no");
  }
});

test("Hermes is connected for every project at once, and only counts when its plugin is switched on", () => {
  const p = place(), hermes = toolOf("hermes")!, other = tempDir();
  const { files } = connect(hermes, { ...p, port: 7788 });
  assert.ok(files.every((f) => f.startsWith(join(p.home, ".hermes", "plugins", "agentreins"))));
  assert.deepEqual([overview(other, 7788, p.home).find((t) => t.id === "hermes")!.connected, state(p, "hermes").off, all(p.dir)], ["yes", true, []]);
  write(join(p.home, ".hermes", "config.yaml"), "plugins:\n  enabled: [agentreins]\n");
  assert.equal(state(p, "hermes").off, false);
  write(join(dirname(files[0]), "__pycache__", "__init__.cpython-313.pyc"), "x");
  init({ dir: p.dir, port: 7788, shared: false, home: p.home, agents: ["claude"] });
  remove({ dir: p.dir, shared: false, home: p.home });
  assert.equal(state(p, "hermes").connected, "yes", "one project doesn't disconnect all the others");
  remove({ dir: p.dir, shared: false, home: p.home, agents: ["hermes"] });
  assert.deepEqual(all(p.home), [".hermes", join(".hermes", "config.yaml")]);
});

test("init and remove take the tools you name, and one that fails doesn't keep the others out", () => {
  const p = place();
  init({ ...p, port: 7788, shared: false, agents: ["claude,Codex", "opencode"] });
  assert.deepEqual(overview(p.dir, 7788, p.home).filter((t) => t.connected === "yes").map((t) => t.id), ["claude-code", "codex", "opencode"]);
  remove({ ...p, shared: false, agents: ["codex"] });
  assert.deepEqual(overview(p.dir, 7788, p.home).filter((t) => t.connected === "yes").map((t) => t.id), ["claude-code", "opencode"]);
  assert.throws(() => init({ ...p, port: 7788, shared: false, agents: ["aider"] }), /"aider" isn't in the list.*run -- /s);
  write(join(p.dir, ".cursor", "hooks.json"), "{ nope");
  assert.throws(() => init({ ...p, port: 7788, shared: false, agents: ["cursor", "qwen"] }), /hooks\.json is not valid JSON/);
  assert.equal(state(p, "qwen").connected, "yes");
  init({ ...p, port: 7788, shared: true, agents: ["claude"] });
  assert.throws(() => remove({ ...p, shared: false }), /not valid JSON/);
  assert.deepEqual(all(p.dir), [".claude", join(".claude", "settings.json"), ".cursor", join(".cursor", "hooks.json")], "what teammates use stays until you say --shared");
  remove({ ...p, shared: true });
  assert.deepEqual(all(p.dir), [".cursor", join(".cursor", "hooks.json")]);
});

test("a program counts as installed when it can be started", { skip: process.platform === "win32" }, () => {
  const dir = tempDir(), path = ["", join(dir, "none"), dir].join(":");
  write(join(dir, "goose"), "#!/bin/sh\n");
  assert.equal(onPath("goose", path), false);
  chmodSync(join(dir, "goose"), 0o755);
  mkdirSync(join(dir, "droid"));
  assert.deepEqual([onPath("goose", path), onPath("droid", path), onPath("goose", "")], [true, false, false]);
});

test("the page may connect a project's folder, and never your home or anything above it", () => {
  const home = tempDir(), repo = join(home, "work", "shop"), inside = join(repo, "src");
  mkdirSync(inside, { recursive: true });
  gitRepo(repo);
  assert.equal(projectFolder(inside, home), repo);
  assert.equal(projectFolder(join(home, "work"), home), join(home, "work"));
  for (const no of [home, home + "/", dirname(home), "/", null, join(home, "gone")]) assert.equal(projectFolder(no, home), null, String(no));
  gitRepo(home); // a home kept in git
  assert.equal(projectFolder(join(home, "work"), home), join(home, "work"));
  assert.equal(basename(projectFolder(inside, home)!), "shop");
});
