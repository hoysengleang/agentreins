// Words from agents, and from projects that somebody else made.
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeHook } from "../../src/events/normalize.js";
import { translate } from "../../src/events/dialects.js";
import { among, folder, idOf, plain, word } from "../../src/events/words.js";

test("they can't steer the terminal, or turn the text around them", () => {
  assert.equal(plain("a\u001b[2Jb\u202ec\u0007\u009b31m"), "a [2Jb c 31m");
  assert.equal(plain("Ünï – 日本語 👩‍💻 ok"), "Ünï – 日本語 👩‍💻 ok");
});

test("names, ids and folders are cut to a normal size, and an id has no colon", () => {
  const huge = "x".repeat(3_000_000);
  assert.deepEqual([word("  Bash\n"), word(huge)!.length, word("\u001b"), word(7), word(undefined)], ["Bash", 100, undefined, undefined, undefined]);
  assert.deepEqual([idOf("a:b c\u0000"), idOf(42), idOf(huge)!.length, idOf(" "), idOf({})], ["a-b-c-", "42", 200, undefined, undefined]);
  assert.deepEqual([folder("/home/a/shop"), folder(huge), folder(""), folder(3)], ["/home/a/shop", null, null, null]);
  const ev = normalizeHook({ hook_event_name: "PreToolUse", session_id: "a:b", agent_id: huge, agent_type: huge, tool_name: huge, cwd: "/" + huge, tool_input: { command: huge } }, "claude-code");
  assert.equal(ev.session_id, "a-b");
  assert.ok(JSON.stringify(ev).length < 1500, "nothing of it is saved in full");
  assert.equal(normalizeHook({ hook_event_name: huge, cwd: ["/tmp/shop"] }, "codex").project, "unknown", "a folder that isn't text is no folder");
});

test("a word that every object in JavaScript knows is just a word", () => {
  assert.equal(among({ Bash: "command" }, "Bash"), "command");
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.equal(among({ Bash: "command" }, name), undefined, name);
    assert.equal(normalizeHook({ hook_event_name: name }, "claude-code").type, "other", name);
    assert.equal(translate("gemini", { hook_event_name: name }), null, name);
    assert.deepEqual(translate("any", { event: "tool_call", tool: name, input: "x" }, {})!.tool_input, { input: "x" }, name);
  }
});
