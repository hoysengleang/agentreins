// How the page handles the key: links with a made-up one, and a stranger at the address of an office that has closed.
import { test } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { KEY, office, quiet } from "../helpers.js";

quiet();
const NAME = "agentreins.key", FAKE = "a-made-up-key-from-a-website";
const fetchIt = globalThis.fetch;
let pages = 0;

/** The page's own code, as if you had opened `hash` in a browser that knows `kept`. */
async function open(port: number, hash: string, kept: string | null) {
  const storage = new Map(kept ? [[NAME, kept]] : []), g = globalThis as any;
  const at = { hash, pathname: "/", search: "", port: String(port) };
  g.location = at;
  g.history = { replaceState: (_: unknown, __: unknown, url: string) => { assert.equal(url, "/"); at.hash = ""; } };
  Object.defineProperty(g, "localStorage", { configurable: true, value: { getItem: (k: string) => storage.get(k) ?? null, setItem: (k: string, v: string) => void storage.set(k, v) } });
  g.fetch = (path: string, init?: RequestInit) => fetchIt(`http://127.0.0.1:${at.port}${path}`, { ...init, headers: { ...init?.headers, connection: "close" } }); // a new connection each time: here offices come and go
  const fresh = "?page=" + ++pages; // a page that's opened starts from nothing
  const key = await import(`../../ui/key.js${fresh}`), source = (await import("node:fs")).readFileSync(new URL("../../ui/api.js", import.meta.url), "utf8");
  const code = source.replace('"./demo.js"', JSON.stringify(new URL("../../ui/demo.js", import.meta.url))).replace('"./key.js"', JSON.stringify(new URL("../../ui/key.js" + fresh, import.meta.url)));
  const api = await import("data:text/javascript;base64," + Buffer.from(code).toString("base64"));
  return { ...api, key, at, kept: () => storage.get(NAME) ?? null };
}

test("the right link opens the office, and only then is its key kept", async () => {
  const o = await office();
  try {
    const page = await open(o.port, "#key=" + KEY, null);
    assert.deepEqual([page.at.hash, page.kept()], ["", null], "it's out of the address at once");
    assert.deepEqual(await page.api("/api/projects"), []);
    assert.equal(page.kept(), KEY);
  } finally { o.close(); }
});

test("a made-up key in a link doesn't lock you out", async () => {
  const o = await office();
  try {
    const page = await open(o.port, "#key=" + FAKE, KEY);
    assert.deepEqual(await page.api("/api/projects"), [], "it goes on with the key that worked before");
    assert.equal(page.kept(), KEY);
    const stranger = await open(o.port, "#key=" + FAKE, null);
    await assert.rejects(stranger.api("/api/projects"), { locked: true });
    assert.equal(stranger.kept(), null, "and a wrong one is never kept");
  } finally { o.close(); }
});

test("who takes the address of a closed office doesn't get the key", async () => {
  const o = await office(), page = await open(o.port, "", KEY), heard: string[] = [];
  await page.api("/api/projects");
  o.close();
  const answers = [JSON.stringify({ app: "agentreins", version: "0.2.0", proof: "0".repeat(64) }), "[]", "<h1>hi</h1>"];
  const other = createServer((req, res) => { heard.push(req.url + JSON.stringify(req.headers)); res.end(answers[0]); });
  await assert.rejects(page.api("/api/projects"), TypeError, "nobody is there"); // and from now on it's careful
  other.listen(o.port, "127.0.0.1");
  await once(other, "listening");
  try {
    while (answers.length) {
      for (const body of [undefined, { id: "1", choice: "allow" }]) await assert.rejects(page.api("/api/projects", body), { locked: true, stranger: true });
      answers.shift();
    }
  } finally { other.closeAllConnections(); other.close(); await once(other, "close"); }
  assert.ok(heard.length >= 6 && !heard.join().includes(KEY), heard.join("\n"));
  const again = await office({ port: o.port });
  try { assert.deepEqual(await page.api("/api/projects"), [], "your own is recognised when it's back"); } finally { again.close(); }
});
