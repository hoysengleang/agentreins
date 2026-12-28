import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, lstatSync, readFileSync, readdirSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { writeJsonAtomic } from "../../src/setup/files.js";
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
