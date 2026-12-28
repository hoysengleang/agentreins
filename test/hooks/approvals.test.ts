import { test } from "node:test";
import assert from "node:assert/strict";
import { Approvals } from "../../src/hooks/approvals.js";
import { Pages } from "../../src/server/pages.js";
import { Store } from "../../src/store.js";

test("close settles every held question with none, so shutdown never leaves a hook hanging", async () => {
  const store = new Store(":memory:");
  const approvals = new Approvals(store, new Pages(), 30);
  const fake = { writableEnded: false, on: () => fake, off: () => fake } as any;
  const p1 = approvals.ask({ kind: "permission", session_id: "s", agent_id: "a", project: "p", tool: "Bash", detail: "rm -rf /" }, fake);
  const p2 = approvals.ask({ kind: "loop", session_id: "s", agent_id: "a", project: "p", tool: "Bash", detail: "npm test", times: 8 }, fake);
  approvals.close();
  assert.equal((await p1).choice, "none");
  assert.equal((await p2).choice, "none");
  assert.deepEqual(approvals.list(), []);
  store.close();
});
