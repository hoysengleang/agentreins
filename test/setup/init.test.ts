import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { spawnSync } from "node:child_process";
import { init, remove } from "../../src/setup/init.js";
import { overview } from "../../src/setup/connect.js";
import { CLAUDE_HOOK_EVENTS, CODEX_HOOK_EVENTS } from "../../src/events/normalize.js";
import { quiet, tempDir } from "../helpers.js";

quiet();

const read = (dir: string, name = "settings.local.json") => JSON.parse(readFileSync(join(dir, ".claude", name), "utf8"));
const write = (dir: string, data: unknown, name = "settings.local.json") => {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", name), typeof data === "string" ? data : JSON.stringify(data));
};
const urls = (settings: any) =>
  Object.values(settings.hooks ?? {}).flatMap((groups: any) => groups.flatMap((g: any) => g.hooks.map((h: any) => /"(http:[^"]+)"/.exec(h.command)?.[1])));

test("init adds one hook per event, with a longer timeout where the user may be asked", () => {
  const dir = tempDir();
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  const s = read(dir);
  assert.deepEqual(Object.keys(s.hooks).sort(), [...CLAUDE_HOOK_EVENTS].sort());
  for (const event of CLAUDE_HOOK_EVENTS) {
    assert.equal(s.hooks[event].length, 1);
    const [hook] = s.hooks[event][0].hooks;
    assert.equal(hook.type, "command");
    assert.ok(hook.command.includes(`"http://127.0.0.1:7788/hooks/claude?project=${encodeURIComponent(basename(dir))}"`));
    assert.equal(hook.timeout, ["PermissionRequest", "PreToolUse"].includes(event) ? 120 : event === "SessionEnd" ? 3 : 10);
  }
});

test("init leaves other settings and other hooks alone", () => {
  const dir = tempDir();
  const theirs = { type: "command", command: "echo hi" };
  write(dir, { model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [theirs] }], Notification: [{ hooks: [theirs] }] } });
  init({ dir, port: 7788, shared: false, project: "my shop", agents: ["claude"] });
  const s = read(dir);
  assert.equal(s.model, "opus");
  assert.deepEqual(s.hooks.Notification, [{ hooks: [theirs] }]);
  assert.deepEqual(s.hooks.PreToolUse[0], { matcher: "Bash", hooks: [theirs] });
  assert.match(s.hooks.PreToolUse[1].hooks[0].command, /"http:\/\/127\.0\.0\.1:7788\/hooks\/claude\?project=my%20shop"/);
});

test("running init again updates its own hooks in place", () => {
  const dir = tempDir();
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  assert.equal(urls(read(dir)).length, CLAUDE_HOOK_EVENTS.length);

  init({ dir, port: 9000, shared: false, project: "renamed", agents: ["claude"] });
  const all = urls(read(dir));
  assert.equal(all.length, CLAUDE_HOOK_EVENTS.length);
  assert.ok(all.every((u: string) => u === "http://127.0.0.1:9000/hooks/claude?project=renamed"));
});

test("remove takes out only agentreins hooks", () => {
  const dir = tempDir();
  const theirs = { type: "command", command: "echo hi" };
  const remote = { type: "http", url: "https://example.com/hooks/claude" };
  write(dir, { hooks: { PreToolUse: [{ hooks: [theirs] }], Stop: [{ hooks: [remote] }] } });
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  remove({ dir, shared: false });
  assert.deepEqual(read(dir), { hooks: { PreToolUse: [{ hooks: [theirs] }], Stop: [{ hooks: [remote] }] } });
});

test("remove drops the hooks key when nothing else is left", () => {
  const dir = tempDir();
  write(dir, { model: "opus" });
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  remove({ dir, shared: false });
  assert.deepEqual(read(dir), { model: "opus" });
});

test("remove without a settings file does nothing", () => {
  const dir = tempDir();
  remove({ dir, shared: false });
  assert.equal(existsSync(join(dir, ".claude")), false);
});

test("--shared writes settings.json instead", () => {
  const dir = tempDir();
  init({ dir, port: 7788, shared: true, agents: ["claude"] });
  assert.equal(existsSync(join(dir, ".claude", "settings.local.json")), false);
  assert.equal(urls(read(dir, "settings.json")).length, CLAUDE_HOOK_EVENTS.length);
});

test("a broken settings file is refused, not overwritten", () => {
  const dir = tempDir();
  write(dir, "{ not json");
  assert.throws(() => init({ dir, port: 7788, shared: false, agents: ["claude"] }), /not valid JSON/);
  assert.throws(() => remove({ dir, shared: false }), /not valid JSON/);
  assert.equal(readFileSync(join(dir, ".claude", "settings.local.json"), "utf8"), "{ not json");
});

test("init replaces the HTTP hooks of older versions", () => {
  const dir = tempDir();
  write(dir, { hooks: { Stop: [{ hooks: [{ type: "http", url: "http://127.0.0.1:7788/hooks/claude?project=x", timeout: 10 }] }] } });
  init({ dir, port: 7788, shared: false, agents: ["claude"] });
  const [{ hooks }] = read(dir).hooks.Stop;
  assert.deepEqual([hooks.length, hooks[0].type, hooks[0].url], [1, "command", undefined]);
});

test("--codex connects Codex with a command that never fails when the office is closed", () => {
  const dir = tempDir(), file = join(dir, ".codex", "hooks.json"), saved = () => JSON.parse(readFileSync(file, "utf8"));
  const theirs = { type: "command", command: "echo hi" };
  mkdirSync(join(dir, ".codex"));
  writeFileSync(file, JSON.stringify({ hooks: { Stop: [{ hooks: [theirs] }] } }));
  init({ dir, port: 1, shared: false, codex: true, project: "my shop" });
  init({ dir, port: 1, shared: false, codex: true, project: "my shop" });
  assert.deepEqual(Object.keys(saved().hooks).sort(), [...CODEX_HOOK_EVENTS].sort());
  const [{ hooks: [hook] }] = saved().hooks.PreToolUse;
  assert.match(hook.command, /^curl .*"http:\/\/127\.0\.0\.1:1\/hooks\/codex\?project=my%20shop" \|\| exit 0$/);
  const run = spawnSync("sh", ["-c", hook.command], { input: "{}", encoding: "utf8" });
  assert.deepEqual([run.status, run.stdout, run.stderr], [0, "", ""], "nothing listens on port 1");
  assert.equal(existsSync(join(dir, ".claude")), false);
  remove({ dir, shared: false, codex: true });
  assert.deepEqual(saved(), { hooks: { Stop: [{ hooks: [theirs] }] } });
  assert.deepEqual(readdirSync(join(dir, ".codex")), ["hooks.json"], "no leftover temp files");
});

/** What `init` prints on a computer with only these programs and folders. */
function onAComputerWith(programs: string[], folders: string[], more: object = {}) {
  const bin = tempDir(), dir = tempDir(), home = tempDir(), path = process.env.PATH, log = (console.log as any).mock, from = log.callCount();
  for (const name of programs) { writeFileSync(join(bin, name), "#!/bin/sh\n"); chmodSync(join(bin, name), 0o755); }
  for (const name of folders) mkdirSync(join(home, name), { recursive: true });
  process.env.PATH = bin;
  try {
    init({ dir, home, port: 7788, shared: false, ...more });
    const tools = overview(dir, 7788, home);
    return { said: stripVTControlCharacters(log.calls.slice(from).map((c: any) => c.arguments.join(" ")).join("\n")), connected: tools.filter((t) => t.connected === "yes").map((t) => t.id), tools };
  } finally { process.env.PATH = path; }
}

test("without a name, init takes every agent on this computer, also one that's only an app", { skip: process.platform === "win32" }, () => {
  const { said, connected, tools } = onAComputerWith(["opencode", "hermes", "goose"], [".cursor"]);
  assert.deepEqual(connected, ["opencode", "cursor", "goose"]);
  assert.match(said, /is connected to OpenCode, Cursor and Goose/);
  assert.match(said, /Hermes is on this computer too.*init --agent hermes/, "a plugin for all your projects has to be asked for");
  assert.match(said, /opencode, Cursor or goose {2}start them again/, "nothing to type for an app");
  assert.deepEqual(tools.filter((t) => t.found).map((t) => [t.id, t.command]), [["opencode", "opencode"], ["hermes", "hermes"], ["cursor", null], ["goose", "goose"]]);
});

test("what has to be switched on comes before starting the agent again", { skip: process.platform === "win32" }, () => {
  const { said } = onAComputerWith(["hermes"], [], { agents: ["hermes"] });
  assert.match(said, /Hermes is connected, for all your projects/);
  assert.ok(said.indexOf("hermes plugins enable agentreins") < said.indexOf("start it again"), said);
});

test("with no known agent here, init guesses nothing and says how to connect any other", { skip: process.platform === "win32" }, () => {
  assert.throws(() => onAComputerWith(["aider"], []), /nothing is connected yet.*init --agent claude.*or codex, opencode.*run -- <its command>.*CONNECT\.md/s);
  assert.throws(() => onAComputerWith(["hermes"], []), /Hermes is on this computer too.*init --agent hermes/s);
});

test("a folder that isn't there is named, and not made", () => {
  const dir = join(tempDir(), "typo"), file = join(tempDir(), "file");
  writeFileSync(file, "");
  for (const where of [dir, file]) assert.throws(() => init({ dir: where, port: 7788, shared: false, agents: ["claude"] }), (err: Error) => err.message === "there is no folder " + where);
  assert.equal(existsSync(dir), false);
});
