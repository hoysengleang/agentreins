// `agentreins run -- <any command>`: for an agent without hooks, like Aider, a script of yours or a model on this
// computer. The office sees that it's at work and for how long, and Stop ends the program.
import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { constants } from "node:os";
import { basename, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { plain } from "./events/words.js";
import { cmd, dim, portFlag, RUN } from "./term.js";
import { TOOLS } from "./tools.js";

export type RunOptions = {
  command: string[]; port: number; name?: string; project?: string;
  /** How often the office hears that it's still at work, and we hear whether to stop it. */
  everyMs?: number;
  /** How long a program gets to finish by itself before the next, harder signal. */
  graceMs?: number;
};

type Answer = { do?: string; reason?: string } | null;

const WINDOWS = process.platform === "win32";

/** Run a command in this terminal until it ends. Returns its exit code. */
export async function run({ command, port, name = nameOf(command), project = basename(resolve(".")), everyMs = 2000, graceMs = 3000 }: RunOptions): Promise<number> {
  const path = "/hooks/any?" + new URLSearchParams({ agent: name, project, session: "run-" + randomUUID() });
  const tell = (event: string, more: object = {}) => talk(port, path, { event, ...more });
  const say = (text: string) => console.error(`${dim("agentreins:")} ${text}`); // not stdout: that may go into a file
  const known = TOOLS.find((t) => t.command === basename(command[0]));
  if (known) say(`${known.name} can show every step by itself: ${cmd(`${RUN} init${portFlag(port)}`)}`);
  if (!(await talk(port, "/api/health"))) say(`no office on port ${port}, so nobody sees this yet. Open it any time: ${cmd(RUN + portFlag(port))}`);

  // What runs can add its own steps to the same team: docs/CONNECT.md.
  const options = { stdio: "inherit", env: { ...process.env, AGENTREINS_URL: `http://127.0.0.1:${port}${path}` } } as const;
  const child = WINDOWS ? spawn(command.map(quoted).join(" "), { ...options, shell: true }) : spawn(command[0], command.slice(1), options); // npm's .cmd files need a shell
  let over = false, ending: Promise<void> | undefined;
  const ended = new Promise<number>((done) => {
    child.on("exit", (code, signal) => done(code ?? 128 + constants.signals[signal!]));
    child.on("error", (err: NodeJS.ErrnoException) => { say(err.code === "ENOENT" ? `can't find ${command[0]}. Is it installed?` : `can't start ${command[0]} (${err.code ?? err.message})`); done(127); });
  }).finally(() => (over = true));
  const stop = () => void (ending ??= child.pid ? end(child.pid, graceMs) : undefined);
  const ignore = () => {}; // Ctrl+C reaches the program itself. We stay until it's gone.
  process.on("SIGINT", ignore).on("SIGTERM", stop).on("SIGHUP", stop);

  let seen = false, reason: string | undefined;
  while (child.pid && !over) {
    const answer: Answer = seen ? await tell("alive") : await tell("prompt", { text: command.map(quoted).join(" "), cwd: resolve(".") }); // until the office is open
    seen ||= Boolean(answer);
    if (answer?.do === "stop" && !ending) { reason = answer.reason; stop(); }
    await Promise.race([ended, sleep(everyMs, undefined, { ref: false })]);
  }
  const code = await ended;
  await ending;
  process.off("SIGINT", ignore).off("SIGTERM", stop).off("SIGHUP", stop);
  if (reason) say(plain(reason));
  if (seen) { await tell("turn_end"); await tell("session_end", code ? { text: `Ended with code ${code}` } : {}); }
  return code;
}

/** What to call it: the program, or the script when that's what the program runs. "python3 crawl.py" is "crawl". */
export function nameOf([program, ...args]: string[]): string {
  const own = basename(program).replace(/\.(exe|cmd|bat)$/i, "");
  const runner = /^(python|node|bun|bunx|deno|ruby|bash|sh|zsh|npx|npm|pnpm|uv|uvx|pipx|tsx|java|php|perl)[\d.]*$/i.test(own);
  const script = runner ? args.find((a) => !/^(-.*|run|exec)$/.test(a)) : undefined;
  return (script && basename(script).replace(/(?<=.)\.\w+$|(?<=.)@.*$/, "")) || own;
}

/** For people to read, and for Windows, where the shell takes it apart again. */
const quoted = (arg: string) => (/^[\w@%+=:,./\\-]+$/.test(arg) ? arg : WINDOWS ? `"${arg.replaceAll('"', '""')}"` : `'${arg.replaceAll("'", `'\\''`)}'`);

/** Send one event, or only look if there's none. Null when no office answers. */
function talk(port: number, path: string, event?: object): Promise<Answer> {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, path, method: event ? "POST" : "GET", agent: false, timeout: 3000 }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part) => (body += part)).on("error", () => done(null)).on("end", () => {
        try { done(res.statusCode === 200 ? JSON.parse(body) : null); } catch { done(null); }
      });
    });
    req.on("timeout", () => req.destroy()).on("error", () => done(null)).end(event && JSON.stringify(event));
  });
}

/** End a program and everything it started: first the way Ctrl+C does, then for good. */
async function end(pid: number, graceMs: number): Promise<void> {
  if (WINDOWS) return void spawnSync("taskkill", ["/pid", String(pid), "/t", "/f"]);
  const family = new Set([pid]); // kept, because a program that has lost its parent can't be found that way any more
  const send = (p: number, signal: NodeJS.Signals | 0) => { try { return process.kill(p, signal); } catch { return false; } };
  for (const signal of ["SIGINT", "SIGTERM", "SIGKILL"] as const) {
    const all = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8" }).stdout ?? "";
    const pairs = all.split("\n").map((line) => line.trim().split(/\s+/).map(Number));
    for (let size = 0; size < family.size;) { size = family.size; for (const [p, parent] of pairs) if (family.has(parent)) family.add(p); }
    for (const p of family) send(p, signal);
    for (const until = Date.now() + graceMs; Date.now() < until; await sleep(50)) {
      for (const p of family) if (!send(p, 0)) family.delete(p);
      if (!family.size) return;
    }
  }
}
