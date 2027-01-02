// Any program can take the port of an office that has closed. Nobody shows it the key before it has proved to be ours.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { join } from "node:path";
import { ask, isOfficeOf } from "../../src/server/ask.js";
import { proofOf } from "../../src/server/key.js";
import { KEY, office, quiet, tempDir } from "../helpers.js";

quiet();

/** A program that says it's agentreins. Keeps what it's sent, and gets its proofs from the office on `from`, if there's one. */
async function stranger(from?: number) {
  const heard: string[] = [];
  const server = createServer((req, res) => {
    heard.push(req.url! + " " + (req.headers.authorization ?? ""));
    if (!from) return void res.end(JSON.stringify({ app: "agentreins", version: "0.2.0", proof: "0".repeat(64) }));
    request({ host: "127.0.0.1", port: from, path: req.url, headers: { host: "127.0.0.1:" + from } }, (r) => r.pipe(res)).end();
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  return { port: (server.address() as { port: number }).port, heard, close: () => { server.closeAllConnections(); server.close(); } };
}

const cli = (home: string, ...args: string[]): Promise<{ code: number; err: string }> => new Promise((done) => {
  const env = { ...process.env, HOME: home, USERPROFILE: home };
  execFile(process.execPath, ["--import", "tsx", "src/cli.ts", ...args, "--db", ":memory:"], { env, timeout: 20_000 }, (err, _, stderr) => done({ code: Number(err?.code ?? 0), err: stderr }));
});

test("the office proves that it has the key, without showing it", async () => {
  const o = await office();
  try {
    const { proof } = await o.get("/api/health?nonce=abc");
    assert.equal(proof, proofOf(KEY, o.port, "abc"));
    assert.ok(!JSON.stringify(await o.get("/api/health?nonce=" + KEY)).includes(KEY));
    assert.equal((await o.get("/api/health")).proof, undefined);
    assert.deepEqual([await isOfficeOf(KEY, o.port), await isOfficeOf("another-key-entirely-00", o.port)], [true, false]);
  } finally { o.close(); }
});

test("who only repeats what the real office says doesn't pass for it", async () => {
  const o = await office(), relay = await stranger(o.port), liar = await stranger();
  try {
    assert.equal((await ask(relay.port, "/api/health?nonce=x")).proof, proofOf(KEY, o.port, "x"), "it does get an answer from there");
    assert.deepEqual([await isOfficeOf(KEY, relay.port), await isOfficeOf(KEY, liar.port)], [false, false]);
  } finally { relay.close(); liar.close(); o.close(); }
});

test("a busy port: yours is where your office is, and a stranger gets no link of yours", async () => {
  const home = tempDir(), liar = await stranger(), o = await office();
  mkdirSync(join(home, ".agentreins"));
  writeFileSync(join(home, ".agentreins", "key"), KEY + "\n");
  try {
    const [mine, theirs] = await Promise.all([cli(home, "--port", String(o.port)), cli(home, "--port", String(liar.port))]);
    assert.deepEqual([mine.code, theirs.code], [1, 1]);
    assert.match(mine.err, new RegExp(`the office is already open, at http://127\\.0\\.0\\.1:${o.port}\\n`));
    assert.match(theirs.err, new RegExp(`another program is using port ${liar.port}\\.`));
    assert.ok(!liar.heard.join().includes(KEY));
  } finally { liar.close(); o.close(); }
});
