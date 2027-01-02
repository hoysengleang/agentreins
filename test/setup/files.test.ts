import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readText, stayInside, tryText, writeJsonAtomic } from "../../src/setup/files.js";
import { tempDir } from "../helpers.js";

test("atomic writes follow a symlink and keep the link", () => {
  const dir = tempDir();
  const real = join(dir, "real.json"), link = join(dir, "settings.json");
  writeFileSync(real, JSON.stringify({ old: true }) + "\n");
  chmodSync(real, 0o600);
  symlinkSync(real, link);
  writeJsonAtomic(link, { a: 1 });
  assert.ok(lstatSync(link).isSymbolicLink(), "the link was replaced by a regular file");
  assert.equal(readlinkSync(link), real);
  assert.deepEqual(JSON.parse(readFileSync(real, "utf8")), { a: 1 });
  if (process.platform !== "win32") assert.equal(lstatSync(real).mode & 0o777, 0o600); // Windows has no such modes
  assert.deepEqual(readdirSync(dir).sort(), ["real.json", "settings.json"], "no temp files left behind");
});

test("only a plain file of a normal size is read, and nothing is waited for", { timeout: 20_000 }, () => {
  const dir = tempDir(), at = (name: string) => join(dir, name);
  writeFileSync(at("ok"), "ünï");
  writeFileSync(at("huge"), "top");
  truncateSync(at("huge"), 2 ** 31); // takes no room on the disk
  assert.deepEqual([readText(at("ok")), readText(at("none")), readText(at("huge"), { max: 3, cut: true })], ["ünï", null, "top"]);
  assert.throws(() => readText(at("huge")), /far too big/);
  assert.throws(() => readText(dir));
  assert.deepEqual([tryText(at("huge")), tryText(dir)], [null, null]);
  if (process.platform === "win32") return;
  spawnSync("mkfifo", [at("pipe")]);
  assert.throws(() => readText(at("pipe")), /isn't a plain file/);
  symlinkSync("/dev/zero", at("endless"));
  assert.throws(() => readText(at("endless"), { max: 3, cut: true }), /isn't a plain file/);
});

test("a path stays inside its project, unless a link on the way leads out", { skip: process.platform === "win32" }, () => {
  const dir = tempDir(), out = tempDir();
  mkdirSync(join(dir, "real"));
  symlinkSync(join(dir, "real"), join(dir, "in"));
  symlinkSync(out, join(dir, "out"));
  symlinkSync(dir + "/../" + out.split("/").at(-1), join(dir, "dots"));
  symlinkSync(dir, join(out, "way"));
  for (const path of ["a.json", ".claude/agents/a.md", "in/a.json", "..a/b.json"]) stayInside(dir, join(dir, path));
  stayInside(join(out, "way"), join(out, "way", "in", "a.json")); // the project itself is reached through a link
  for (const path of ["out/a.json", "out/more/a.json", "dots/a.json", "../a.json"]) assert.throws(() => stayInside(dir, join(dir, path)), /leads out of this project, to/, path);
});
