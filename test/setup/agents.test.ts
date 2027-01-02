import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hireAgent, listAgents } from "../../src/setup/agents.js";
import { gitRepo, tempDir } from "../helpers.js";

// Keep the user's own ~/.claude/agents out of these tests.
process.env.CLAUDE_CONFIG_DIR = tempDir();

const good = {
  name: "Test-Writer",
  description: "Writes unit tests for new code.",
  tools: ["Read", "Write", "Bash"],
  model: "sonnet",
  prompt: "You write focused unit tests.",
};

test("hiring writes a sub-agent file Claude Code can read", () => {
  const dir = tempDir();
  const r = hireAgent(dir, good);
  assert.ok(r.ok);
  assert.equal(r.name, "test-writer");
  assert.equal(r.file, join(dir, ".claude", "agents", "test-writer.md"));
  assert.equal(
    readFileSync(r.file, "utf8"),
    '---\nname: test-writer\ndescription: "Writes unit tests for new code."\ntools: Read, Write, Bash\nmodel: sonnet\n---\n\nYou write focused unit tests.\n',
  );

  const list = listAgents(dir);
  assert.deepEqual(list.project.map((a) => [a.name, a.description, a.tools, a.model]), [
    ["test-writer", "Writes unit tests for new code.", "Read, Write, Bash", "sonnet"],
  ]);
  assert.deepEqual(list.personal, []);
});

test("model 'inherit' and no tools leave those lines out", () => {
  const dir = tempDir();
  const r = hireAgent(dir, { ...good, tools: [], model: "gpt-9" });
  assert.ok(r.ok);
  const text = readFileSync(r.file, "utf8");
  assert.doesNotMatch(text, /^tools:/m);
  assert.doesNotMatch(text, /^model:/m);
});

test("hiring never overwrites an existing agent", () => {
  const dir = tempDir();
  assert.ok(hireAgent(dir, good).ok);
  const again = hireAgent(dir, { ...good, prompt: "Something else entirely." });
  assert.deepEqual(again, { ok: false, status: 409, error: "test-writer already exists. Pick another name." });
  assert.match(readFileSync(join(dir, ".claude", "agents", "test-writer.md"), "utf8"), /focused unit tests/);
});

test("a name taken in the folder Claude Code runs in is refused, even though the new file would go to the repo root", () => {
  const root = tempDir(), sub = join(root, "packages", "web"), agents = join(sub, ".claude", "agents");
  gitRepo(root);
  mkdirSync(agents, { recursive: true });
  writeFileSync(join(agents, "mine.md"), "---\nname: test-writer\ndescription: The one already here.\n---\n\nHi.\n");
  assert.deepEqual(hireAgent(sub, good), { ok: false, status: 409, error: "An agent named test-writer already exists in this project." });
  assert.equal(existsSync(join(root, ".claude")), false, "nothing was written");
  assert.ok(hireAgent(sub, { ...good, name: "other-writer" }).ok);
});

test("hiring checks every field", () => {
  const dir = tempDir();
  const status = (body: object) => {
    const r = hireAgent(dir, { ...good, ...body });
    return r.ok ? 200 : r.status;
  };
  assert.equal(status({ name: "../escape" }), 400);
  assert.equal(status({ name: "a/b" }), 400);
  assert.equal(status({ name: "-leading-dash" }), 400);
  assert.equal(status({ name: "x".repeat(49) }), 400);
  assert.equal(status({ name: 7 }), 400);
  assert.equal(status({ description: "short" }), 400);
  assert.equal(status({ description: "x".repeat(401) }), 400);
  assert.equal(status({ tools: ["Read", "KillAll"] }), 400);
  assert.equal(status({ tools: [1] }), 400);
  assert.equal(status({ tools: undefined }), 400);
  assert.equal(status({ tools: "Read" }), 400);
  assert.equal(status({ prompt: "tiny" }), 400);
  assert.equal(status({ prompt: "x".repeat(8001) }), 400);
  assert.equal(existsSync(join(dir, ".claude", "agents")) ? readdirSync(join(dir, ".claude", "agents")).length : 0, 0);
  assert.equal(hireAgent(null, good).ok, false);
});

test("hiring from a repo subdirectory writes to the git root", () => {
  const repo = tempDir(), sub = join(repo, "packages", "web");
  gitRepo(repo);
  mkdirSync(sub, { recursive: true });
  const r = hireAgent(sub, good);
  assert.ok(r.ok);
  assert.equal(r.file, join(repo, ".claude", "agents", "test-writer.md"));
  assert.equal(listAgents(sub).projectDir, repo);
  assert.equal(listAgents(sub).project.length, 1);
});

test("only a real repository above a project is its root", () => {
  const outer = tempDir(), shop = join(outer, "shop"), hired = (name: string) => { const r = hireAgent(shop, { ...good, name }); return r.ok && r.file; };
  mkdirSync(join(outer, ".git"), { recursive: true }); // Codex's sandbox puts an empty one in /tmp while it works
  mkdirSync(shop);
  assert.equal(hired("one"), join(shop, ".claude", "agents", "one.md"), "an empty .git is no repository");
  symlinkSync(join(shop, ".git"), join(shop, ".git"));
  assert.equal(hired("two"), join(shop, ".claude", "agents", "two.md"), "and neither is a link to itself");
  gitRepo(outer);
  assert.equal(hired("three"), join(outer, ".claude", "agents", "three.md"));
  const worktree = join(outer, "trees", "one"), inside = join(worktree, "src");
  mkdirSync(inside, { recursive: true });
  writeFileSync(join(worktree, ".git"), "gitdir: ../../.git/worktrees/one\n");
  assert.equal(listAgents(inside).projectDir, worktree);
});

test("agents in a subfolder show up in the project list", () => {
  const root = tempDir();
  gitRepo(root);
  const sub = join(root, "packages", "web");
  mkdirSync(join(sub, ".claude", "agents"), { recursive: true });
  mkdirSync(join(root, ".claude", "agents"), { recursive: true });
  writeFileSync(join(root, ".claude", "agents", "root-helper.md"), "---\nname: root-helper\ndescription: Works at the repo root.\n---\n\nHi\n");
  writeFileSync(join(sub, ".claude", "agents", "sub-helper.md"), "---\nname: sub-helper\ndescription: Works in the web package.\n---\n\nHi\n");
  const list = listAgents(sub);
  assert.deepEqual(list.project.map((a) => a.name), ["root-helper", "sub-helper"]);
  assert.equal(list.projectDir, root);
});

test("demo office offers the same model list as the server", async () => {
  const { DemoOffice } = await import("../../ui/demo.js");
  const demo = new DemoOffice();
  try {
    const res: any = await demo.request("/api/agents?project=demo-shop");
    assert.deepEqual(res.models, listAgents(null).models);
  } finally {
    demo.close();
  }
});

test("somebody else's project can't hold the office up, or make it write in your own files", { skip: process.platform === "win32", timeout: 20_000 }, () => {
  const dir = tempDir(), folder = join(dir, ".claude", "agents"), top = (name: string) => `---\nname: ${name}\ndescription: does things\n---\n`;
  mkdirSync(folder, { recursive: true });
  spawnSync("mkfifo", [join(folder, "pipe.md")]);
  symlinkSync("/dev/zero", join(folder, "endless.md"));
  writeFileSync(join(folder, "huge.md"), top("huge"));
  truncateSync(join(folder, "huge.md"), 2 ** 31);
  writeFileSync(join(folder, "long.md"), top("x\u001b[2J".repeat(5000)).replace("does things", "d\u202e".repeat(5000)));
  const [huge, long, ...rest] = listAgents(dir).project;
  assert.deepEqual([huge.name, rest], ["huge", []]);
  assert.ok(long.name.length <= 100 && long.description.length <= 2000);
  assert.doesNotMatch(long.name + long.description, /[\u001b\u202e]/);

  const many = tempDir(), disk = tempDir(), mine = tempDir();
  for (let i = 0; i < 2100; i++) writeFileSync(join(disk, i + ".md"), top("a" + i));
  mkdirSync(join(many, ".claude"));
  symlinkSync(disk, join(many, ".claude", "agents"));
  assert.equal(listAgents(many).project.length, 2000, "then it stops looking");

  const cloned = tempDir();
  symlinkSync(mine, join(cloned, ".claude"));
  const r = hireAgent(cloned, good);
  assert.deepEqual([r.ok, (r as any).status, readdirSync(mine)], [false, 409, []]);
  assert.match((r as any).error, /leads out of this project/);
});
