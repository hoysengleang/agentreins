// What nobody tells us: an agent whose program was closed or crashed. Everything else about hooks is tested through the server.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Approvals } from "../../src/hooks/approvals.js";
import { Hooks } from "../../src/hooks/hooks.js";
import { Pages } from "../../src/server/pages.js";
import { Store } from "../../src/store.js";

/** Hooks with a clock that the test moves. */
function office() {
  const store = new Store(":memory:"), pages = new Pages(), hooks = new Hooks(store, pages, new Approvals(store, pages, 0), 8, 7788);
  const say = (event: string, more: object = {}) => hooks.handle("any", Buffer.from(JSON.stringify({ event, agent: "bot", project: "p", session: "s", ...more })), {}, {} as any);
  const start = Date.now();
  return {
    say, store, hooks,
    /** Look for missing agents, `seconds` after the start. */
    at: (seconds: number) => hooks.missing(start + seconds * 1000),
    said: () => (store.project("p", 50).events as any[]).map((e) => [e.agent_id, e.type, e.summary]).reverse(),
    status: (id = "main") => store.statusOf("s", id),
    close: () => { hooks.close(); store.close(); },
  };
}

test("an agent that said it was alive and then falls silent is gone", async () => {
  const o = office();
  try {
    await o.say("prompt", { text: "Go" });
    await o.say("subagent_start", { subagent: "a1", role: "helper" });
    await o.say("alive");
    await o.say("alive", { subagent: "a1" });
    await o.say("tool_call", { subagent: "a2", tool: "bash", input: "ls" }); // this one says nothing about being alive
    o.at(10); o.at(19);
    assert.deepEqual([o.status(), o.status("a1")], ["running", "running"], "a pause is no reason to worry");
    o.at(24);
    assert.deepEqual([o.status(), o.status("a1"), o.status("a2")], ["idle", "done", "done"], "a lead takes its sub-agents along");
    assert.deepEqual(o.said().slice(-4), [["a1", "agent_stop", "Its program is gone"], ["a2", "agent_stop", "Its program is gone"], ["main", "stop", null], ["main", "session_end", "Its program is gone"]]);
    assert.ok(o.store.session("s")!.ended);
    const lines = o.said().length;
    o.at(40);
    assert.equal(o.said().length, lines, "said once");
  } finally { o.close(); }
});

test("who never says it's alive is not missed, and neither is anyone after this computer slept", async () => {
  const o = office();
  try {
    await o.say("prompt", { text: "Go" });
    o.at(15); o.at(30); o.at(45);
    assert.equal(o.status(), "running", "silence means nothing for an agent that doesn't promise a sign of life");
    await o.say("alive");
    o.at(3600);
    assert.equal(o.status(), "running", "nobody could say anything while the computer slept");
    o.at(3610); o.at(3625);
    assert.equal(o.status(), "idle", "but it had 20 seconds since");
  } finally { o.close(); }
});

test("only an own agent can say it's alive, and looking for the missing survives whatever is in the list", async () => {
  const o = office(), claude = (hook_event_name: string) => o.hooks.handle("claude", Buffer.from(JSON.stringify({ session_id: "a:b", hook_event_name, cwd: "/tmp/p" })), {}, {} as any);
  try {
    await claude("UserPromptSubmit");
    await claude("alive");
    await claude("usage");
    o.at(15); o.at(30); o.at(45);
    assert.equal(o.store.statusOf("a-b", "main"), "running", "nobody missed it");
    assert.deepEqual((o.store.project("p", 50).events as any[]).map((e) => e.type).reverse(), ["prompt", "other", "other"], "those were ordinary events");
  } finally { o.close(); }
});
