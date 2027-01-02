// Matching a lead's hand-offs to the sub-agents that start on them.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Handoffs } from "../../src/hooks/handoffs.js";
import type { AgentEvent, EventType } from "../../src/events/normalize.js";

const ev = (type: EventType, extra: Partial<AgentEvent> = {}): AgentEvent =>
  ({ v: 0, ts: 1, source: "claude-code", project: "shop", session_id: "s1", agent_id: "main", type, ...extra });
const give = (h: Handoffs, id: string, type: string | undefined, task: string, extra: Partial<AgentEvent> = {}) =>
  h.seen(ev("tool_call", { tool: "Agent", summary: task, ...extra }), { tool_use_id: id, tool_input: { subagent_type: type } });
const start = (h: Handoffs, agent_id: string, agent_type: string) => h.seen(ev("agent_start", { agent_id, agent_type }), {});
const result = (h: Handoffs, id: string, agentId: string | undefined, task: string) =>
  h.seen(ev("tool_result", { tool: "Agent", summary: task }), { tool_use_id: id, tool_response: { agentId } });

test("the only open hand-off of its kind belongs to the agent that starts", () => {
  const h = new Handoffs();
  assert.equal(give(h, "1", "Explore", "Map the cart"), null);
  give(h, "2", undefined, "Build the page"); // no type means general-purpose
  assert.deepEqual(start(h, "a", "Explore"), { agent_id: "a", task: "Map the cart" });
  assert.deepEqual(start(h, "b", "general-purpose"), { agent_id: "b", task: "Build the page" });
  assert.equal(start(h, "c", "Explore"), null, "a hand-off is used once");
});

test("a result that names the agent settles it, before or after the agent starts", () => {
  const h = new Handoffs();
  give(h, "1", "Plan", "One");
  give(h, "2", "Plan", "Two");
  assert.equal(start(h, "a", "Plan"), null);
  assert.deepEqual(result(h, "2", "a", "Two"), { agent_id: "a", task: "Two" });
  assert.deepEqual(result(h, "1", "b", "One"), { agent_id: "b", task: "One" });
  assert.deepEqual(start(h, "b", "Plan"), { agent_id: "b", task: "One" });
});

test("refused, finished and old hand-offs name nobody", () => {
  const h = new Handoffs();
  give(h, "1", "Explore", "Refused", { decision: "deny" });
  assert.equal(start(h, "a", "Explore"), null);
  give(h, "2", "Explore", "Failed");
  assert.equal(result(h, "2", undefined, "Failed"), null);
  assert.equal(start(h, "b", "Explore"), null);
  give(h, "3", "Explore", "Before the next prompt");
  h.seen(ev("prompt", { summary: "something else" }), {});
  assert.equal(start(h, "c", "Explore"), null);
  give(h, "4", "Explore", "Another session's");
  assert.equal(h.seen(ev("agent_start", { session_id: "s2", agent_id: "d", agent_type: "Explore" }), {}), null);
});
