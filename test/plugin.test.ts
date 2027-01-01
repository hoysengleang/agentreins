import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { init } from "../src/setup/init.js";
import { DEFAULT_PORT } from "../src/term.js";
import { quiet, tempDir } from "./helpers.js";

quiet();
const json = (path: string) => JSON.parse(readFileSync(new URL("../" + path, import.meta.url), "utf8"));

test("the plugin sends the same events as init, for whatever project it runs in", () => {
  const dir = tempDir();
  init({ dir, port: DEFAULT_PORT, shared: false, agents: ["claude"] });
  const { hooks } = JSON.parse(readFileSync(join(dir, ".claude", "settings.local.json"), "utf8"));
  for (const groups of Object.values<any>(hooks)) for (const g of groups) for (const h of g.hooks) h.command = h.command.replace(/\?project=[^"]*/, ""); // the server uses the folder's name
  assert.deepEqual(json("plugin/hooks/hooks.json").hooks, hooks);
});

test("every command people are told to run uses the package's name", () => {
  for (const path of ["README.md", "docs/PROOF.md", "ui/panels/connect.js", "ui/panels/teams.js", "ui/panels/limits.js", "src/term.ts", "plugin/.claude-plugin/plugin.json", ".github/ISSUE_TEMPLATE/bug_report.yml"]) {
    const names = [...readFileSync(new URL("../" + path, import.meta.url), "utf8").matchAll(/npx (agentreins[\w-]*)/g)].map((m) => m[1]);
    assert.deepEqual([...new Set(names)], [json("package.json").name], path);
  }
});

test("the plugin has the package's version", () => {
  assert.equal(json("plugin/.claude-plugin/plugin.json").version, json("package.json").version);
});
