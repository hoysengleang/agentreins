import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { chmodSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { officeKey, readKey, sameKey } from "../../src/server/key.js";
import { tempDir } from "../helpers.js";

test("the office makes a key once, for your eyes only", () => {
  const home = tempDir(), file = join(home, ".agentreins", "key");
  assert.equal(readKey(home), null);
  const key = officeKey(home);
  assert.match(key, /^[\w-]{22}$/);
  assert.deepEqual([officeKey(home), readKey(home), readFileSync(file, "utf8")], [key, key, key + "\n"]);
  assert.notEqual(officeKey(tempDir()), key);
  if (process.platform !== "win32") {
    chmodSync(file, 0o644);
    chmodSync(join(home, ".agentreins"), 0o777);
    assert.equal(officeKey(home), key);
    assert.deepEqual([statSync(file).mode & 0o777, statSync(join(home, ".agentreins")).mode & 0o777], [0o600, 0o700], "also when they were open to everyone");
  }
  writeFileSync(file, "\n"); // an empty file is no key
  assert.match(officeKey(home), /^[\w-]{22}$/);
  assert.equal(readKey(home), officeKey(home));
});

test("without a place to keep it, the key still works for now", () => {
  const home = tempDir();
  writeFileSync(join(home, ".agentreins"), "a file, where a folder should be");
  assert.match(officeKey(home), /^[\w-]{22}$/);
  assert.equal(readKey(home), null);
});

test("only the whole key fits", () => {
  for (const other of ["", "abc", "abcd ", "ABCD", "abcde"]) assert.equal(sameKey(other, "abcd"), false, other);
  assert.equal(sameKey("abcd", "abcd"), true);
});

test("a program that opens the office, like an agent, doesn't get to see the key", async () => {
  const home = tempDir(), port = 20_000 + Math.floor(Math.random() * 20_000), env = { ...process.env, HOME: home, USERPROFILE: home };
  const said = await new Promise<string>((done) => {
    let out = "";
    const child = execFile(process.execPath, ["--import", "tsx", "src/cli.ts", "--port", String(port), "--db", ":memory:"], { env, timeout: 20_000 }, () => done(out));
    for (const from of [child.stdout!, child.stderr!]) from.on("data", (part) => { out += part; if (out.includes("Ctrl+C")) child.kill(); });
  });
  assert.match(said, /The office is open[^]*in your own terminal to see the link/);
  assert.ok(!said.includes(readKey(home)!) && !said.includes("#key="), said);
});
