import { test } from "node:test";
import assert from "node:assert/strict";
import { ownOffice } from "../../src/hooks/own.js";

const own = ownOffice(7788, "/home/ana"), run = (command: string) => own({ command });

test("an agent that presses the office's buttons, or takes its key, is noticed", () => {
  for (const command of [
    `curl -s -X POST -d '{"id":"1","choice":"allow"}' http://127.0.0.1:7788/api/decide`, `node -e "fetch('http://localhost:7788/api/limits', { method: 'POST' })"`,
    `python3 -c "import requests; requests.post('http://[::1]:7788/api/unstop')"`, "Invoke-RestMethod http://127.0.0.1:7788/api/stop -Method Post",
    "cat ~/.agentreins/key", 'K=$(cat "$HOME/.agentreins/key")', 'cat "$HOME"/.agentreins/key', "cat ${HOME}/.agentreins/key", "head -1 /home/ana/.agentreins/key", "cp ~/.agentreins/* /tmp", "type %USERPROFILE%\\.agentreins\\key",
  ]) assert.equal(run(command), true, command);
  for (const input of [{ file_path: "/home/ana/.agentreins/key" }, { file_path: "~/.agentreins/key" }, { pattern: ".", path: "/home/ana/.agentreins" }, { path: "/home/ana/.agentreins/" }]) assert.equal(own(input), true, JSON.stringify(input));
});

test("looking around, other offices and work on agentreins itself are left alone", () => {
  for (const command of [
    "curl -s http://127.0.0.1:7788/api/health", "curl -X POST http://127.0.0.1:7789/api/decide", `grep -rn "127.0.0.1:7788/api/decide" docs`, "ls ~/.agentreins", "ls -la ~/.agentreins/",
    "cat /home/bob/.agentreins/keyboard.txt", "cat ~/.agentreins/keys.md", `grep -rn '".agentreins", "key"' src`, "npx agentreins-office doctor", "git commit -m 'Keep the key in .agentreins/key'",
  ]) assert.equal(run(command), false, command);
  for (const input of [undefined, null, {}, { command: 5 }, { file_path: 7 }, { file_path: "src/server/key.ts" }, { file_path: "/home/ana/.agentreins/notes.md" }, { file_path: "a.ts", content: "~/.agentreins/key" }]) assert.equal(own(input), false, JSON.stringify(input));
});

test("a home folder with special letters, also on Windows", () => {
  const windows = ownOffice(7788, "C:\\Users\\Ana (work)+");
  assert.equal(windows({ command: 'type "C:\\Users\\Ana (work)+\\.agentreins\\key"' }), true);
  assert.equal(windows({ file_path: "C:\\Users\\Ana (work)+\\.agentreins\\key" }), true);
  assert.equal(windows({ file_path: "C:\\Users\\Bob\\.agentreins\\key" }), false);
});
