import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { init, remove } from "../src/init.js";
import { CLAUDE_HOOK_EVENTS } from "../src/normalize.js";
import { quiet, tempDir } from "./helpers.js";

quiet();

const read = (dir: string, name = "settings.local.json") => JSON.parse(readFileSync(join(dir, ".claude", name), "utf8"));
const write = (dir: string, data: unknown, name = "settings.local.json") => {
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(join(dir, ".claude", name), typeof data === "string" ? data : JSON.stringify(data));
};
const urls = (settings: any) =>
  Object.values(settings.hooks ?? {}).flatMap((groups: any) => groups.flatMap((g: any) => g.hooks.map((h: any) => h.url)));

test("init adds one HTTP hook per event, with a longer timeout for permission requests", () => {
  const dir = tempDir();
  init({ dir, port: 7788, shared: false });
  const s = read(dir);
  assert.deepEqual(Object.keys(s.hooks).sort(), [...CLAUDE_HOOK_EVENTS].sort());
  for (const event of CLAUDE_HOOK_EVENTS) {
    assert.equal(s.hooks[event].length, 1);
    const [hook] = s.hooks[event][0].hooks;
    assert.equal(hook.type, "http");
    assert.equal(hook.url, `http://127.0.0.1:7788/hooks/claude?project=${encodeURIComponent(dir.split("/").pop()!)}`);
    assert.equal(hook.timeout, event === "PermissionRequest" ? 120 : 10);
  }
});

test("init leaves other settings and other hooks alone", () => {
  const dir = tempDir();
  const theirs = { type: "command", command: "echo hi" };
  write(dir, { model: "opus", hooks: { PreToolUse: [{ matcher: "Bash", hooks: [theirs] }], Notification: [{ hooks: [theirs] }] } });
  init({ dir, port: 7788, shared: false, project: "my shop" });
  const s = read(dir);
  assert.equal(s.model, "opus");
  assert.deepEqual(s.hooks.Notification, [{ hooks: [theirs] }]);
  assert.deepEqual(s.hooks.PreToolUse[0], { matcher: "Bash", hooks: [theirs] });
  assert.equal(s.hooks.PreToolUse[1].hooks[0].url, "http://127.0.0.1:7788/hooks/claude?project=my%20shop");
});

test("running init again updates its own hooks in place", () => {
  const dir = tempDir();
  init({ dir, port: 7788, shared: false });
  init({ dir, port: 7788, shared: false });
  assert.equal(urls(read(dir)).length, CLAUDE_HOOK_EVENTS.length);

  init({ dir, port: 9000, shared: false, project: "renamed" });
  const all = urls(read(dir));
  assert.equal(all.length, CLAUDE_HOOK_EVENTS.length);
  assert.ok(all.every((u: string) => u === "http://127.0.0.1:9000/hooks/claude?project=renamed"));
});

test("remove takes out only agentreins hooks", () => {
  const dir = tempDir();
  const theirs = { type: "command", command: "echo hi" };
  const remote = { type: "http", url: "https://example.com/hooks/claude" };
  write(dir, { hooks: { PreToolUse: [{ hooks: [theirs] }], Stop: [{ hooks: [remote] }] } });
  init({ dir, port: 7788, shared: false });
  remove({ dir, shared: false });
  assert.deepEqual(read(dir), { hooks: { PreToolUse: [{ hooks: [theirs] }], Stop: [{ hooks: [remote] }] } });
});

test("remove drops the hooks key when nothing else is left", () => {
  const dir = tempDir();
  write(dir, { model: "opus" });
  init({ dir, port: 7788, shared: false });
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
  init({ dir, port: 7788, shared: true });
  assert.equal(existsSync(join(dir, ".claude", "settings.local.json")), false);
  assert.equal(urls(read(dir, "settings.json")).length, CLAUDE_HOOK_EVENTS.length);
});

test("a broken settings file is refused, not overwritten", () => {
  const dir = tempDir();
  write(dir, "{ not json");
  assert.throws(() => init({ dir, port: 7788, shared: false }), /not valid JSON/);
  assert.throws(() => remove({ dir, shared: false }), /not valid JSON/);
  assert.equal(readFileSync(join(dir, ".claude", "settings.local.json"), "utf8"), "{ not json");
});
