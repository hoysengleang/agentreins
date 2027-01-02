import { test } from "node:test";
import assert from "node:assert/strict";

let pages = 0;

/** The page as it starts in a browser that kept this. */
async function open(kept: Map<string, string>) {
  (globalThis as any).location = { hash: "", search: "", pathname: "/", port: "" };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v) } });
  return import(`../../ui/state.js?page=${++pages}`);
}

test("what you chose is still chosen when you open the page again", async () => {
  const kept = new Map<string, string>(), first = await open(kept);
  assert.deepEqual([first.state.mode, first.state.folded], ["office", { office: false, board: true }]);
  first.save("mode", "board");
  first.save("folded", { office: true, board: true });
  const again = await open(kept);
  assert.deepEqual([again.state.mode, again.state.folded], ["board", { office: true, board: true }]);
  kept.set("agentreins.folded", "{half a word");
  assert.deepEqual((await open(kept)).state.folded, { office: false, board: true });
});
