// `agentreins report`: one project's last days in a few lines. Did the brakes step in at the right moments?
// It only reads the history, so it works with the office open or closed.
import { existsSync } from "node:fs";
import { basename, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { STOPPED } from "./hooks/approvals.js";
import { usd } from "./hooks/hooks.js";
import { BRAKES, type BrakeRow } from "./store.js";
import { bold, cmd, dim, green, rows, RUN } from "./term.js";

export type Report = {
  sessions: number; subagents: number; calls: number;
  /** Every agent's own working time, added up. */
  seconds: number;
  usd: number;
  /** Codex dollars, worked out from tokens. */
  estimated: number;
  /** Claude Code's sessions: the one tool whose costs have to be switched on. Very old histories have no source, and only knew Claude Code. */
  claude: number;
  brakes: BrakeRow[];
  /** Agents the user stopped, and how many of those no brake had stepped in for. */
  stopped: number; unwarned: number;
};

/** Wait this long for an office that's busy writing. */
const BUSY_MS = 3000;
const MAX_LISTED = 10;

/** SQLite's own read-only mode would leave its -wal and -shm files behind, so this one may write but is told not to. */
function open<T>(path: string, look: (db: DatabaseSync) => T): T {
  const db = new DatabaseSync(path);
  try {
    db.exec(`PRAGMA busy_timeout = ${BUSY_MS}; PRAGMA query_only = ON`);
    return look(db);
  } finally { db.close(); }
}

/** The numbers of one project. A session counts in full if it was active in the last `days`. */
export function read(dbPath: string, project: string, days: number): Report {
  return open(dbPath, (db) => {
    const since = Date.now() / 1000 - days * 86_400;
    const one = (sql: string, ...more: string[]) => db.prepare(sql).get(project, since, ...more) as Record<string, number | null>;
    const s = one(`SELECT COUNT(*) AS n, SUM(CASE WHEN source IS 'codex' THEN 0 ELSE cost_usd END) AS usd, SUM(CASE WHEN source IS 'codex' THEN cost_usd ELSE 0 END) AS estimated, SUM(COALESCE(source, 'claude-code') = 'claude-code') AS claude
      FROM sessions WHERE project = ? AND last_seen >= ?`);
    const a = one(`SELECT SUM(a.agent_id != 'main') AS subagents, SUM(a.tool_calls) AS calls, SUM(MAX(0, COALESCE(a.idle_since, a.last_seen) - a.started - a.idle_s)) AS seconds
      FROM agents a JOIN sessions s ON s.session_id = a.session_id WHERE s.project = ? AND s.last_seen >= ?`);
    const byHand = one(`SELECT COUNT(*) AS n, SUM(NOT EXISTS (SELECT 1 FROM brakes b WHERE b.session_id = x.session_id AND b.agent_id = x.agent_id AND b.ts <= x.ts)) AS unwarned
      FROM (SELECT session_id, agent_id, MIN(ts) AS ts FROM events WHERE project = ? AND ts >= ? AND decision = 'stop' AND reason = ? GROUP BY session_id, agent_id) x`, STOPPED);
    return {
      sessions: s.n ?? 0, usd: s.usd ?? 0, estimated: s.estimated ?? 0, claude: s.claude ?? 0,
      subagents: a.subagents ?? 0, calls: a.calls ?? 0, seconds: a.seconds ?? 0,
      brakes: db.prepare(`${BRAKES} AND b.ts >= ? ORDER BY b.id DESC`).all(project, since) as BrakeRow[],
      stopped: byHand.n ?? 0, unwarned: byHand.unwarned ?? 0,
    };
  });
}

/** The project a folder belongs to: the one last worked on there, or the one with the folder's name. */
function projectOf(dbPath: string, dir: string, name?: string): { project?: string; known: string[] } {
  return open(dbPath, (db) => {
    const worked = db.prepare(`SELECT project, cwd FROM sessions GROUP BY project, cwd ORDER BY MAX(last_seen) DESC`).all() as { project: string; cwd: string | null }[];
    const known = [...new Set(worked.map((w) => w.project))];
    const here = worked.find((w) => w.cwd && relative(w.cwd, dir) === ""); // as paths: on Windows c:\Shop and C:/shop are one folder
    const wanted = name ?? here?.project ?? basename(dir);
    return { project: known.includes(wanted) ? wanted : undefined, known };
  });
}

/** Agents wrote these words, so they mustn't be able to steer the terminal. */
const plain = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g, " ");
const count = (n: number, thing: string) => `${n.toLocaleString("en-US")} ${thing}${n === 1 ? "" : "s"}`;
const lasted = (s: number) => (s < 60 ? "under a minute" : s < 3600 ? `${Math.round(s / 60)}m` : `${Math.floor(s / 3600)}h ${Math.round((s % 3600) / 60)}m`);
const marks = (list: BrakeRow[]) => `${list.length}: ` +
  ([["right", "right"], ["wrong", "wrong"], [null, "not marked"]] as const).map(([mark, words]) => [list.filter((b) => b.mark === mark).length, words]).filter(([n]) => n).map((part) => part.join(" ")).join(", ");

const KINDS = [["loop", "Loop brake"], ["limit", "Limits"], ["budget", "Budgets"]] as const;
const STEPS = { advise: "Warned", ask: "Asked you", deny: "Refused", stop: "Stopped" };

function list(title: string, brakes: BrakeRow[]): void {
  if (!brakes.length) return;
  const lines = brakes.slice(0, MAX_LISTED).map((b) => [
    new Date(b.ts * 1000).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }),
    b.agent_id === "main" ? "Lead" : plain(b.agent_type ?? "Sub-agent"), STEPS[b.step],
    plain([b.reason, b.kind === "loop" && [b.tool, b.summary].filter(Boolean).join(" ")].filter(Boolean).join(": ")),
  ]);
  const width = [0, 1, 2].map((i) => Math.max(...lines.map((l) => l[i].length)) + 3);
  console.log(`\n  ${bold(title)}`);
  for (const [when, who, what, why] of lines) console.log(`  ${dim(when.padEnd(width[0]))}${who.padEnd(width[1])}${what.padEnd(width[2])}${why}`);
  if (brakes.length > MAX_LISTED) console.log(`  ${dim(`and ${brakes.length - MAX_LISTED} more`)}`);
}

/** Print the report. Returns false if there's nothing to read. */
export function report(opts: { dbPath: string; dir: string; project?: string; days: number }): boolean {
  const say = (problem: string, fix: string) => { console.error(`\n  ${problem}\n  ${fix}\n`); return false; };
  if (!existsSync(opts.dbPath)) return say(`No history yet in ${opts.dbPath}`, `Open the office and give an agent something to do: ${cmd(RUN)}`);
  try {
    const dir = resolve(opts.dir), { project, known } = projectOf(opts.dbPath, dir, opts.project);
    if (!project) return say(`No agent has worked in ${opts.project ?? basename(dir)} yet`, known.length ? `Known projects: ${known.slice(0, MAX_LISTED).map(plain).join(", ")}. Pick one with ${cmd("--project <name>")}` : `Connect it first: ${cmd(`${RUN} init`)}`);
    const r = read(opts.dbPath, project, opts.days), period = `last ${count(opts.days, "day")}`;
    console.log(`\n  ${green("agentreins report")}  ${bold(plain(project))}, ${period}\n`);
    if (!r.sessions) {
      console.log(`  No agent worked in ${plain(project)} in the ${period}\n`);
      return true;
    }
    const dollars = [r.usd ? usd(r.usd) : "", r.estimated ? `~${usd(r.estimated)} for Codex (an estimate)` : ""].filter(Boolean).join(", and ");
    rows([
      ["Work", [count(r.sessions, "session"), count(r.subagents, "sub-agent"), count(r.calls, "tool call"), `${lasted(r.seconds)} of work`].join(", ")],
      ["Cost", dollars || (r.claude ? `None recorded. To track Claude Code: ${cmd(`${RUN} cost on`)}` : "None recorded")],
      ...KINDS.map(([kind, words]) => [words, r.brakes.filter((b) => b.kind === kind)] as const).filter(([, found]) => found.length).map(([words, found]): [string, string] => [words, marks(found)]),
      ...(r.brakes.length ? [] : [["Brakes", "None stepped in"] as [string, string]]),
      ["By hand", r.stopped ? `You stopped ${count(r.stopped, "agent")}${r.unwarned ? `, ${r.unwarned} of them before any brake stepped in` : ""}` : "You stopped nobody"],
    ]);
    const open = r.brakes.filter((b) => !b.mark);
    list("Wrong", r.brakes.filter((b) => b.mark === "wrong"));
    list("Not marked yet", open);
    if (open.length) console.log(`  ${dim("Was it right to step in? Say so in the office, under Brakes.")}`);
    console.log("");
    return true;
  } catch (err) {
    if (!/no such (table|column)/.test((err as Error).message)) throw err;
    return say("This history was kept by an older version, which didn't count brakes yet", `Open the office once with this one: ${cmd(RUN)}`);
  }
}
