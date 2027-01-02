// How fast is the office? Fills a throwaway database, starts the built server on it and times the calls that matter.
//
//   npm run bench                     100,000 events in the history
//   npm run bench -- 500000           more history
//   npm run bench -- 100000 ../old    another build, to compare (a folder with dist/ and ui/)
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import http from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const events = Number(process.argv[2] ?? 100_000);
const build = resolve(process.argv[3] ?? ".");
const PROJECTS = 15, PER_SESSION = 400, port = 7900 + Math.floor(Math.random() * 90);
const dir = mkdtempSync(join(tmpdir(), "agentreins-bench-")), db = join(dir, "bench.db");

/** The office page's. Versions before 0.2.0 have none. */
const key = () => { try { return readFileSync(join(dir, ".agentreins", "key"), "utf8").trim(); } catch { return ""; } };

await fill();
const server = spawn(process.execPath, [join(build, "dist/cli.js"), "--port", String(port), "--db", db], { stdio: "ignore", env: { ...process.env, HOME: dir, USERPROFILE: dir } }); // so it makes its own key
try {
  await ready();
  const fresh = new http.Agent({ keepAlive: false }), kept = new http.Agent({ keepAlive: true });
  const hook = (i, agent) => call("POST", "/hooks/claude?project=proj-1", agent, {
    session_id: `live${i % 5}`, cwd: "/tmp/proj-1", hook_event_name: "PreToolUse", tool_name: "Bash", tool_use_id: `t${Math.random()}`,
    tool_input: { command: `npm test -- ${i}` }, ...(i % 3 ? { agent_id: `a${i % 3}`, agent_type: "Explore" } : {}),
  });
  await timed(100, (i) => hook(i, fresh)); // warm up

  report("One hook, on a new connection", await timed(500, (i) => hook(i, fresh)));
  const started = performance.now();
  await Promise.all(Array.from({ length: 20 }, async (_, worker) => { for (let i = 0; i < 100; i++) await hook(worker * 100 + i, kept); }));
  console.log(`${"20 agents at once".padEnd(34)} ${Math.round(2000 / ((performance.now() - started) / 1000)).toLocaleString("en")} hooks per second`);
  report("Project list", await timed(50, () => call("GET", "/api/projects", kept)));
  report("Open a project (1,000 events)", await timed(50, () => call("GET", "/api/project?name=proj-1&events=1000", kept)));
  report("Refresh it (only what's new)", await timed(50, () => call("GET", `/api/project?name=proj-1&events=1000&after=${2 ** 40}`, kept)));
  kept.destroy();
} finally {
  server.kill();
  rmSync(dir, { recursive: true, force: true });
}

/** A history shaped like real use: 15 projects, 400 events a session, a lead and three sub-agents in each. */
async function fill() {
  const { Store } = await import(pathToFileURL(join(build, "dist/store.js")).href);
  const store = new Store(db), now = Date.now() / 1000, tools = ["Bash", "Read", "Edit", "Grep"];
  store.db.exec("PRAGMA synchronous = OFF"); // only while filling: the server sets its own
  for (let i = 0; i < events; i++) {
    const session = Math.floor(i / PER_SESSION), k = i % PER_SESSION, project = session % PROJECTS;
    store.record({
      v: 0, ts: now - 25 * 86400 * (1 - i / events), source: "claude-code", project: `proj-${project}`, session_id: `s${session}`,
      agent_id: k % 4 ? `a${k % 4}` : "main", agent_type: k % 4 ? "Explore" : undefined, hook: "bench", tool: tools[k % 4],
      type: k === 0 ? "prompt" : k % 2 ? "tool_call" : "tool_result", summary: k === 0 ? "Add checkout and cover it with tests" : `src/checkout/Form.tsx ${k}`,
    }, `/tmp/proj-${project}`);
  }
  store.close();
  console.log(`${events.toLocaleString("en")} events in the history\n`);
}

async function ready() {
  for (let i = 0; i < 500; i++) {
    try { return await call("GET", "/api/projects"); } catch { await new Promise((r) => setTimeout(r, 20)); }
  }
  throw new Error("the server didn't start: run `npm run build` first");
}

function call(method, path, agent, body) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: "127.0.0.1", port, method, path, agent, headers: { "content-type": "application/json", authorization: `Bearer ${key()}` } }, (res) => res.on("end", resolve).resume());
    req.on("error", reject);
    req.end(body && JSON.stringify(body));
  });
}

async function timed(n, run) {
  const ms = [];
  for (let i = 0; i < n; i++) { const t = performance.now(); await run(i); ms.push(performance.now() - t); }
  return ms.sort((a, b) => a - b);
}

function report(what, ms) {
  const at = (p) => ms[Math.floor(ms.length * p)].toFixed(1);
  console.log(`${what.padEnd(34)} ${at(0.5)} ms   (95% under ${at(0.95)} ms)`);
}
