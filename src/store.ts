import { DatabaseSync, type StatementSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, BrakeKind, CostRecord } from "./events/normalize.js";
import { NO_LIMITS, mergeLimits, type Limits, type Use } from "./hooks/guard.js";

export type AgentStatus = "running" | "waiting" | "idle" | "done" | "stopped";

export type AgentRow = {
  session_id: string;
  agent_id: string;
  agent_type: string | null;
  status: AgentStatus;
  started: number;
  last_seen: number;
  tool_calls: number;
  last_tool: string | null;
  last_summary: string | null;
  last_type: string | null;
  stop_requested: number;
  model: string | null;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  /** This agent's own limits. Null = use the project's, 0 = no limit. */
  limit_usd: number | null;
  limit_minutes: number | null;
  limit_calls: number | null;
  /** How far the limit talk has got: see LimitTalk in hooks/guard.ts. */
  limit_stage: number;
  limit_told: number | null;
  /** The work clock stands still while an agent waits for you or has finished. */
  idle_since: number | null;
  idle_s: number;
  /** What its lead asked it to do, in a few words. Null when that isn't certain. See hooks/handoffs.ts. */
  task: string | null;
};

export type SessionRow = {
  session_id: string;
  source: string | null;
  project: string;
  cwd: string | null;
  started: number;
  last_seen: number;
  ended: number | null;
  stop_requested: number;
  cost_usd: number;
  budget_usd: number | null;
};

/**
 * A session as the page sees it. `task` is its first prompt still in the history: what the team is called.
 * `estimated`: its dollars are worked out from tokens (Codex), so they may warn but never stop anyone.
 */
export type TeamRow = SessionRow & { task: string | null; estimated: boolean };

/** Codex doesn't say what a request costs. See events/codex-usage.ts. */
const isEstimated = (source: string | null | undefined) => source === "codex";

/** Seconds a working sub-agent may be silent before it has "no news". The single source of truth: served to the page in /api/project, where ui/timeline/replay.js reads it. */
export const QUIET_AFTER = 10 * 60;

/**
 * An agent as the page sees it. `limits` is null for the lead, whose brake is the team budget. "quiet" is never
 * stored: it's a working sub-agent that hasn't been heard from. It may be busy with a long command, or its finish got lost.
 */
export type AgentView = Omit<AgentRow, "status"> & { status: AgentStatus | "quiet"; limits: Limits | null; use: Use; estimated: boolean };

export type ProjectRow = {
  project: string;
  sessions: number;
  running_agents: number;
  waiting_agents: number;
  cost_usd: number;
  last_seen: number;
};

/** Was it right to step in? Only the user can say. */
export type Mark = "right" | "wrong";

/**
 * One time a brake stepped in, from its first word to the agent (`ts`) until it let go. `step` is how far it got, and
 * `tool`, `summary` and `reason` come from the latest event it's about.
 */
export type BrakeRow = {
  id: number;
  ts: number;
  session_id: string;
  agent_id: string;
  agent_type: string | null;
  kind: BrakeKind;
  step: "advise" | "ask" | "deny" | "stop";
  mark: Mark | null;
  tool: string | null;
  summary: string | null;
  reason: string | null;
};

const TABLES: Record<string, Record<string, string>> = {
  events: {
    id: "INTEGER PRIMARY KEY AUTOINCREMENT",
    ts: "REAL NOT NULL",
    source: "TEXT NOT NULL",
    project: "TEXT NOT NULL",
    session_id: "TEXT NOT NULL",
    agent_id: "TEXT NOT NULL",
    agent_type: "TEXT",
    type: "TEXT NOT NULL",
    hook: "TEXT",
    tool: "TEXT",
    summary: "TEXT",
    decision: "TEXT",
    reason: "TEXT",
  },
  sessions: {
    session_id: "TEXT PRIMARY KEY",
    source: "TEXT",
    project: "TEXT NOT NULL",
    cwd: "TEXT",
    started: "REAL NOT NULL",
    last_seen: "REAL NOT NULL",
    ended: "REAL",
    stop_requested: "INTEGER NOT NULL DEFAULT 0",
    cost_usd: "REAL NOT NULL DEFAULT 0",
    budget_usd: "REAL",
  },
  agents: {
    session_id: "TEXT NOT NULL",
    agent_id: "TEXT NOT NULL",
    agent_type: "TEXT",
    status: "TEXT NOT NULL",
    started: "REAL NOT NULL",
    last_seen: "REAL NOT NULL",
    tool_calls: "INTEGER NOT NULL DEFAULT 0",
    last_tool: "TEXT",
    last_summary: "TEXT",
    last_type: "TEXT",
    stop_requested: "INTEGER NOT NULL DEFAULT 0",
    model: "TEXT",
    cost_usd: "REAL NOT NULL DEFAULT 0",
    input_tokens: "INTEGER NOT NULL DEFAULT 0",
    output_tokens: "INTEGER NOT NULL DEFAULT 0",
    cache_read_tokens: "INTEGER NOT NULL DEFAULT 0",
    cache_creation_tokens: "INTEGER NOT NULL DEFAULT 0",
    limit_usd: "REAL",
    limit_minutes: "REAL",
    limit_calls: "INTEGER",
    limit_stage: "INTEGER NOT NULL DEFAULT 0",
    limit_told: "REAL",
    idle_since: "REAL",
    idle_s: "REAL NOT NULL DEFAULT 0",
    task: "TEXT",
  },
  brakes: {
    id: "INTEGER PRIMARY KEY AUTOINCREMENT",
    ts: "REAL NOT NULL",
    project: "TEXT NOT NULL",
    session_id: "TEXT NOT NULL",
    agent_id: "TEXT NOT NULL",
    kind: "TEXT NOT NULL",
    step: "TEXT NOT NULL",
    event_id: "INTEGER NOT NULL",
    mark: "TEXT",
  },
  limits: {
    project: "TEXT PRIMARY KEY",
    usd: "REAL",
    minutes: "REAL",
    calls: "INTEGER",
  },
};

const EXTRA = `
CREATE INDEX IF NOT EXISTS events_project ON events(project, id);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
CREATE INDEX IF NOT EXISTS sessions_project ON sessions(project, last_seen);
CREATE INDEX IF NOT EXISTS agents_id ON agents(agent_id);
`;

/** How long to wait for another office that's just saving something. That takes about a millisecond, and agents wait along. */
const BUSY_MS = 1000;

/** Days of event history to keep. Sessions and agent totals are kept. */
const RETENTION_DAYS = 30;

/** Brakes with what they were about. Also what `agentreins report` reads. */
export const BRAKES = `
SELECT b.id, b.ts, b.session_id, b.agent_id, a.agent_type, b.kind, b.step, b.mark, e.tool, e.summary, e.reason
FROM brakes b JOIN events e ON e.id = b.event_id LEFT JOIN agents a ON a.session_id = b.session_id AND a.agent_id = b.agent_id
WHERE b.project = ?`;
/** How many brakes the page gets, unless it asks for older ones too. */
const BRAKES_SHOWN = 200;

/** It holds your prompts and commands, so other people on this computer may not read it. SQLite gives the files beside it the same rights. */
function onlyForYou(path: string): void {
  for (const file of [path, path + "-wal", path + "-shm"]) try { if (existsSync(file)) chmodSync(file, 0o600); } catch { /* somebody else's file, or a drive without rights */ }
}

export class Store {
  private db: DatabaseSync;
  private statements = new Map<string, StatementSync>();
  private defaultBudget: number | null;
  private defaultLimits: Limits;

  constructor(path: string, opts: { defaultBudget?: number | null; defaultLimits?: Limits } = {}) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true, mode: 0o700 });
    this.db = new DatabaseSync(path);
    if (path !== ":memory:") onlyForYou(path);
    this.defaultBudget = opts.defaultBudget ?? null;
    this.defaultLimits = opts.defaultLimits ?? NO_LIMITS;
    // Every hook waits for its event to be saved, so saving has to be quick. With NORMAL a power cut can lose the
    // last few events, but never damages the file. Another office on another port may be writing to the same history.
    this.db.exec(`PRAGMA busy_timeout = ${BUSY_MS}; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;`);
    this.migrate();
    for (const table of ["events", "brakes"]) this.sql(`DELETE FROM ${table} WHERE ts < ?`).run(Date.now() / 1000 - RETENTION_DAYS * 86400);
  }

  /** A prepared statement, kept for next time. */
  private sql(text: string): StatementSync {
    let st = this.statements.get(text);
    if (!st) this.statements.set(text, (st = this.db.prepare(text)));
    return st;
  }

  /** Run several writes as one, which is both safer and several times faster. */
  private together<T>(work: () => T): T {
    this.db.exec("BEGIN IMMEDIATE"); // take the turn to write now: after reading first, SQLite refuses at once instead of waiting
    try {
      const result = work();
      this.db.exec("COMMIT");
      return result;
    } catch (err) {
      this.db.exec("ROLLBACK");
      throw err;
    }
  }

  /** Create tables, and add any columns an older database is missing. */
  private migrate() {
    for (const [table, cols] of Object.entries(TABLES)) {
      const pk = table === "agents" ? ", PRIMARY KEY (session_id, agent_id)" : "";
      const defs = Object.entries(cols).map(([c, t]) => `${c} ${t}`).join(", ");
      this.db.exec(`CREATE TABLE IF NOT EXISTS ${table} (${defs}${pk})`);
      const have = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((r) => r.name));
      for (const [c, t] of Object.entries(cols)) {
        if (!have.has(c)) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} ${t.replace(" PRIMARY KEY AUTOINCREMENT", "")}`);
      }
    }
    this.db.exec(EXTRA);
  }

  hasSession(session_id: string): boolean {
    return Boolean(this.sql(`SELECT 1 FROM sessions WHERE session_id = ?`).get(session_id));
  }

  /** The folder an agent was last started in for this project: the settings of its tools live there. */
  projectDir(project: string): string | null {
    const r = this
      .sql(`SELECT cwd FROM sessions WHERE project = ? AND cwd IS NOT NULL ORDER BY last_seen DESC LIMIT 1`)
      .get(project) as { cwd: string } | undefined;
    return r?.cwd ?? null;
  }

  /** When each agent tool was last heard, in one project or anywhere: name -> seconds. */
  heard(project: string | null): Record<string, number> {
    const rows = this.sql(`SELECT source, MAX(last_seen) AS at FROM sessions WHERE (? IS NULL OR project = ?) AND source IS NOT NULL GROUP BY source`).all(project, project) as { source: string; at: number }[];
    return Object.fromEntries(rows.map((r) => [r.source, r.at]));
  }

  session(session_id: string): SessionRow | undefined {
    return this.sql(`SELECT * FROM sessions WHERE session_id = ?`).get(session_id) as SessionRow | undefined;
  }

  /** Undefined for an agent nobody has heard of. */
  statusOf(session_id: string, agent_id: string): AgentStatus | undefined {
    const r = this.sql(`SELECT status FROM agents WHERE session_id = ? AND agent_id = ?`).get(session_id, agent_id) as { status: AgentStatus } | undefined;
    return r?.status;
  }

  /** The session of the lead, if this session is really one of its sub-agents. */
  leadOf(session_id: string): string | undefined {
    const r = this.sql(`SELECT session_id FROM agents WHERE agent_id = ? AND session_id != ? ORDER BY last_seen DESC LIMIT 1`).get(session_id ?? "", session_id ?? "") as { session_id: string } | undefined;
    return r?.session_id;
  }

  /** The sub-agents of a team that haven't finished, oldest first. */
  atWork(session_id: string): Pick<AgentRow, "agent_id" | "agent_type" | "task">[] {
    return this.sql(`SELECT agent_id, agent_type, task FROM agents WHERE session_id = ? AND agent_id != 'main' AND status IN ('running', 'waiting') ORDER BY started`).all(session_id ?? "") as ReturnType<Store["atWork"]>;
  }

  /** An agent at work says it's still there. That's news, but nothing for the history. */
  touch(session_id: string, agent_id: string, now = Date.now() / 1000): void {
    this.sql(`UPDATE agents SET last_seen = ? WHERE session_id = ? AND agent_id = ? AND status IN ('running', 'waiting')`).run(now, session_id, agent_id);
    this.sql(`UPDATE sessions SET last_seen = ? WHERE session_id = ? AND ended IS NULL`).run(now, session_id);
  }

  /** Save an event and update the session and agent it belongs to. Returns the event id. ui/timeline/replay.js mirrors these rules. */
  record(ev: AgentEvent, cwd: string | null): number {
    return this.together(() => this.write(ev, cwd));
  }

  private write(ev: AgentEvent, cwd: string | null): number {
    this.sql(
      `INSERT INTO sessions (session_id, source, project, cwd, started, last_seen, budget_usd) VALUES (?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET last_seen = excluded.last_seen, ended = NULL`,
    ).run(ev.session_id, ev.source, ev.project, cwd, ev.ts, ev.ts, this.defaultBudget);

    if (ev.type === "session_end") {
      this.sql(`UPDATE sessions SET ended = ? WHERE session_id = ?`).run(ev.ts, ev.session_id);
    } else if (ev.type !== "budget") {
      const status = agentStatus(ev, isResult(ev) ? this.statusOf(ev.session_id, ev.agent_id) : undefined);
      // 'stopped' sticks until a new prompt or a new start of that agent.
      const unstick = ev.type === "prompt" || ev.type === "agent_start" ? 1 : 0;
      const idle = status === "running" ? null : ev.ts;
      // The clock stops when there's no news. A result shows a tool was running all along, so then the silence was work.
      const paused = ev.agent_id !== "main" && !isResult(ev) ? 1 : 0;
      const track = (ev.type === "tool_call" || ev.type === "permission" || ev.type === "loop") && ev.decision !== "stop" && ev.decision !== "deny" ? 1 : 0;
      const bump = track && ev.type !== "permission" ? 1 : 0;
      this.sql(
        `INSERT INTO agents (session_id, agent_id, agent_type, status, started, last_seen, tool_calls, last_tool, last_summary, last_type, idle_since)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, agent_id) DO UPDATE SET
           idle_s = CASE WHEN agents.status = 'stopped' AND ? = 0 THEN agents.idle_s
             ELSE agents.idle_s + MAX(0, COALESCE(excluded.last_seen - agents.idle_since, ? * MAX(0, excluded.last_seen - agents.last_seen - ${QUIET_AFTER}))) END,
           idle_since = CASE WHEN agents.status = 'stopped' AND ? = 0 THEN agents.idle_since ELSE excluded.idle_since END,
           agent_type = COALESCE(excluded.agent_type, agents.agent_type),
           last_seen = excluded.last_seen,
           last_type = excluded.last_type,
           tool_calls = agents.tool_calls + ?,
           last_tool = CASE WHEN ? = 1 THEN excluded.last_tool ELSE agents.last_tool END,
           last_summary = CASE WHEN ? = 1 THEN excluded.last_summary ELSE agents.last_summary END,
           status = CASE WHEN agents.status = 'stopped' AND ? = 0 THEN 'stopped' ELSE excluded.status END`,
      ).run(
        ev.session_id, ev.agent_id, ev.agent_type ?? null, status, ev.ts, ev.ts, bump, track ? ev.tool ?? null : null, track ? ev.summary ?? null : null, ev.type, idle,
        unstick, paused, unstick, bump, track, track, unstick,
      );

      // someone who comes back after reaching a limit is told about it again before being stopped
      if (ev.type === "agent_start") this.setLimitStage(ev.session_id, ev.agent_id, 0, ev.ts);
    }

    const r = this
      .sql(
        `INSERT INTO events (ts, source, project, session_id, agent_id, agent_type, type, hook, tool, summary, decision, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ev.ts, ev.source, ev.project, ev.session_id, ev.agent_id, ev.agent_type ?? null, ev.type,
        ev.hook ?? null, ev.tool ?? null, ev.summary ?? null, ev.decision ?? null, ev.reason ?? null,
      );
    return Number(r.lastInsertRowid);
  }

  /**
   * A brake stepped in with saved event `ev`, or went a step further if it's `known`. One row per brake, however many
   * steps it takes, so the user has to say only once whether it was right. Returns its id.
   */
  saveBrake(ev: AgentEvent, kind: BrakeKind, known?: number): number {
    const step = ev.decision ?? "ask", event = ev.id!;
    if (known != null) {
      this.sql(`UPDATE brakes SET step = ?, event_id = ? WHERE id = ?`).run(step, event, known);
      return known;
    }
    const r = this.sql(`INSERT INTO brakes (ts, project, session_id, agent_id, kind, step, event_id) VALUES (?, ?, ?, ?, ?, ?, ?)`)
      .run(ev.ts, ev.project, ev.session_id, ev.agent_id, kind, step, event);
    return Number(r.lastInsertRowid);
  }

  /** The latest brake of this kind for an agent. */
  lastBrake(session_id: string, agent_id: string, kind: BrakeKind): number | undefined {
    const r = this.sql(`SELECT id FROM brakes WHERE session_id = ? AND agent_id = ? AND kind = ? ORDER BY id DESC LIMIT 1`).get(session_id, agent_id, kind) as { id: number } | undefined;
    return r?.id;
  }

  /** The user says whether a brake was right. Null takes the mark back. Returns false if there's no such brake. */
  markBrake(id: number, mark: Mark | null): boolean {
    return Number(this.sql(`UPDATE brakes SET mark = ? WHERE id = ?`).run(mark, id).changes) > 0;
  }

  /** Add one model request's tokens and cost. Ignored for sessions agentreins hasn't seen through hooks. */
  addCost(c: CostRecord): boolean {
    if (!this.hasSession(c.session_id)) return false;
    this.together(() => this.writeCost(c));
    return true;
  }

  private writeCost(c: CostRecord): void {
    const now = Date.now() / 1000;
    this
      .sql(
        `INSERT INTO agents (session_id, agent_id, status, started, last_seen, model, cost_usd, input_tokens, output_tokens, cache_read_tokens, cache_creation_tokens)
         VALUES (?, ?, 'running', ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, agent_id) DO UPDATE SET
           model = COALESCE(excluded.model, agents.model),
           cost_usd = agents.cost_usd + excluded.cost_usd,
           input_tokens = agents.input_tokens + excluded.input_tokens,
           output_tokens = agents.output_tokens + excluded.output_tokens,
           cache_read_tokens = agents.cache_read_tokens + excluded.cache_read_tokens,
           cache_creation_tokens = agents.cache_creation_tokens + excluded.cache_creation_tokens`,
      )
      .run(
        c.session_id, c.agent_id, now, now, c.model ?? null, c.cost_usd,
        c.input_tokens, c.output_tokens, c.cache_read_tokens, c.cache_creation_tokens,
      );
    this.sql(`UPDATE sessions SET cost_usd = cost_usd + ? WHERE session_id = ?`).run(c.cost_usd, c.session_id);
  }

  /** Set an agent's totals so far, for a source that counts up by itself. Returns false if nothing changed. */
  setUsage(c: CostRecord): boolean {
    return this.together(() => {
      // Plain ? only: Node 22.13 can't bind numbered parameters.
      const now = [c.cost_usd, c.input_tokens, c.output_tokens, c.cache_read_tokens, c.cache_creation_tokens];
      const r = this.sql(
        `UPDATE agents SET model = COALESCE(?, model), cost_usd = ?, input_tokens = ?, output_tokens = ?, cache_read_tokens = ?, cache_creation_tokens = ?
         WHERE session_id = ? AND agent_id = ?
           AND (model IS NOT COALESCE(?, model) OR cost_usd != ? OR input_tokens != ? OR output_tokens != ? OR cache_read_tokens != ? OR cache_creation_tokens != ?)`,
      ).run(c.model ?? null, ...now, c.session_id, c.agent_id, c.model ?? null, ...now);
      if (!Number(r.changes)) return false;
      this.sql(`UPDATE sessions SET cost_usd = (SELECT SUM(cost_usd) FROM agents WHERE session_id = ?) WHERE session_id = ?`).run(c.session_id, c.session_id);
      return true;
    });
  }

  /** The limits every sub-agent in a project works under, unless it has its own. */
  projectLimits(project: string): Limits {
    const r = this.sql(`SELECT usd, minutes, calls FROM limits WHERE project = ?`).get(project) as Limits | undefined;
    return mergeLimits(r, this.defaultLimits);
  }

  /** Set a project's limits. Null falls back to what the server was started with, 0 means no limit. */
  setProjectLimits(project: string, l: Limits): boolean {
    if (!this.sql(`SELECT 1 FROM sessions WHERE project = ? LIMIT 1`).get(project)) return false;
    this.sql(
      `INSERT INTO limits (project, usd, minutes, calls) VALUES (?, ?, ?, ?)
       ON CONFLICT(project) DO UPDATE SET usd = excluded.usd, minutes = excluded.minutes, calls = excluded.calls`,
    ).run(project, l.usd, l.minutes, l.calls);
    this.sql(`UPDATE agents SET limit_stage = 0, limit_told = NULL WHERE session_id IN (SELECT session_id FROM sessions WHERE project = ? AND ended IS NULL)`).run(project);
    return true;
  }

  /** Set one sub-agent's own limits. Null falls back to the project's, 0 means no limit. */
  setAgentLimits(session_id: string, agent_id: string, l: Limits): boolean {
    const r = this
      .sql(`UPDATE agents SET limit_usd = ?, limit_minutes = ?, limit_calls = ?, limit_stage = 0, limit_told = NULL WHERE session_id = ? AND agent_id = ? AND agent_id != 'main'`)
      .run(l.usd, l.minutes, l.calls, session_id, agent_id);
    return Number(r.changes) > 0;
  }

  /** Remember that a sub-agent has been told about its limit. */
  setLimitStage(session_id: string, agent_id: string, stage: number, ts: number): void {
    this.sql(`UPDATE agents SET limit_stage = ?, limit_told = ? WHERE session_id = ? AND agent_id = ?`).run(stage, ts, session_id, agent_id);
  }

  agent(session_id: string, agent_id: string, project: string, now: number): AgentView | undefined {
    const a = this.sql(`SELECT * FROM agents WHERE session_id = ? AND agent_id = ?`).get(session_id, agent_id) as AgentRow | undefined;
    return a && view(a, this.projectLimits(project), now, isEstimated(this.session(session_id)?.source));
  }

  setBudget(session_id: string, usd: number | null): boolean {
    const r = this.sql(`UPDATE sessions SET budget_usd = ? WHERE session_id = ?`).run(usd, session_id);
    return Number(r.changes) > 0;
  }

  /** Returns the budget if this session has spent at least that much, else null. Never for estimated dollars. */
  overBudget(session_id: string): number | null {
    const s = this.sql(`SELECT source, cost_usd, budget_usd FROM sessions WHERE session_id = ?`).get(session_id) as
      | { source: string | null; cost_usd: number; budget_usd: number | null }
      | undefined;
    return s && !isEstimated(s.source) && s.budget_usd != null && s.cost_usd >= s.budget_usd ? s.budget_usd : null;
  }

  /** Is a stop pending for this agent, either for the agent itself or its whole session? */
  stopPending(session_id: string, agent_id: string): boolean {
    const s = this.sql(`SELECT stop_requested FROM sessions WHERE session_id = ?`).get(session_id) as
      | { stop_requested: number }
      | undefined;
    if (s?.stop_requested) return true;
    const a = this
      .sql(`SELECT stop_requested FROM agents WHERE session_id = ? AND agent_id = ?`)
      .get(session_id, agent_id) as { stop_requested: number } | undefined;
    return Boolean(a?.stop_requested);
  }

  /** Ask for a stop. Without agent_id, every agent in the session stops. Returns false if the target is unknown. */
  requestStop(session_id: string, agent_id?: string): boolean {
    const r = agent_id
      ? this.sql(`UPDATE agents SET stop_requested = 1 WHERE session_id = ? AND agent_id = ?`).run(session_id, agent_id)
      : this.sql(`UPDATE sessions SET stop_requested = 1 WHERE session_id = ?`).run(session_id);
    return Number(r.changes) > 0;
  }

  /** Withdraw a pending stop. Without agent_id, clears the session's and all its agents' stops. */
  clearStop(session_id: string, agent_id?: string): void {
    if (agent_id) {
      this.sql(`UPDATE agents SET stop_requested = 0 WHERE session_id = ? AND agent_id = ?`).run(session_id, agent_id);
      return;
    }
    this.sql(`UPDATE sessions SET stop_requested = 0 WHERE session_id = ?`).run(session_id);
    this.sql(`UPDATE agents SET stop_requested = 0 WHERE session_id = ?`).run(session_id);
  }

  /** Clear a "needs you" flag the user says is already handled (answered in the terminal). */
  dismissWaiting(session_id: string, agent_id: string): boolean {
    const r = this
      .sql(`UPDATE agents SET status = 'running' WHERE session_id = ? AND agent_id = ? AND status = 'waiting'`)
      .run(session_id, agent_id);
    return Number(r.changes) > 0;
  }

  /** What a sub-agent was asked to do. */
  setTask(session_id: string, agent_id: string, task: string): void {
    this.sql(`UPDATE agents SET task = ? WHERE session_id = ? AND agent_id = ?`).run(task, session_id, agent_id);
  }

  /** `keep` leaves the stop in force, for tools that can only be refused one call at a time. */
  markStopped(session_id: string, agent_id: string, keep = false): void {
    this
      .sql(`UPDATE agents SET status = 'stopped', stop_requested = ${keep ? 1 : 0}, idle_since = COALESCE(idle_since, last_seen) WHERE session_id = ? AND agent_id = ?`)
      .run(session_id, agent_id);
  }

  projects(now = Date.now() / 1000): ProjectRow[] {
    const active = new Map<string, [running: number, waiting: number]>();
    for (const r of this.sql(
      `SELECT s.project AS project,
         SUM(a.status = 'running' AND (a.agent_id = 'main' OR a.last_seen >= ?)) AS running_agents,
         SUM(a.status = 'waiting') AS waiting_agents
       FROM sessions s JOIN agents a ON a.session_id = s.session_id
       WHERE s.ended IS NULL AND a.status IN ('running', 'waiting')
       GROUP BY s.project`,
    ).all(now - QUIET_AFTER) as { project: string; running_agents: number; waiting_agents: number }[]) {
      active.set(r.project, [r.running_agents || 0, r.waiting_agents || 0]);
    }
    return (this.sql(
      `SELECT project, COUNT(*) AS sessions, MAX(last_seen) AS last_seen, SUM(cost_usd) AS cost_usd
       FROM sessions GROUP BY project ORDER BY last_seen DESC`,
    ).all() as Omit<ProjectRow, "running_agents" | "waiting_agents">[]).map((p) => {
      const [running_agents, waiting_agents] = active.get(p.project) ?? [0, 0];
      return { ...p, running_agents, waiting_agents };
    });
  }

  /** One project for the page. `after` leaves out events the page already has. */
  project(project: string, eventLimit = 300, after = 0, now = Date.now() / 1000, brakeLimit = BRAKES_SHOWN) {
    const limits = this.projectLimits(project);
    const brakes = this.sql(`SELECT COUNT(*) AS total, COALESCE(SUM(mark IS NULL), 0) AS unmarked FROM brakes WHERE project = ?`).get(project) as { total: number; unmarked: number };
    const sessions = this
      .sql(
        `SELECT s.*, (SELECT summary FROM events e WHERE e.session_id = s.session_id AND e.type = 'prompt' AND e.summary IS NOT NULL ORDER BY e.id LIMIT 1) AS task
         FROM sessions s WHERE s.project = ? ORDER BY s.last_seen DESC LIMIT 12`,
      )
      .all(project) as Omit<TeamRow, "estimated">[];
    const bySession = new Map<string, AgentView[]>();
    if (sessions.length) {
      const ids = sessions.map((s) => s.session_id), estimated = new Map(sessions.map((s) => [s.session_id, isEstimated(s.source)]));
      for (const a of this.sql(`SELECT * FROM agents WHERE session_id IN (${ids.map(() => "?").join(",")}) ORDER BY started`).all(...ids) as AgentRow[]) {
        let list = bySession.get(a.session_id);
        if (!list) bySession.set(a.session_id, (list = []));
        list.push(view(a, limits, now, estimated.get(a.session_id)!));
      }
    }
    const events = after > 0
      ? this.sql(`SELECT * FROM events WHERE project = ? AND id > ? ORDER BY id ASC LIMIT ?`).all(project, after, eventLimit).reverse()
      : this.sql(`SELECT * FROM events WHERE project = ? AND id > ? ORDER BY id DESC LIMIT ?`).all(project, after, eventLimit);
    return {
      limits,
      sessions: sessions.map((s): TeamRow & { agents: AgentView[] } => ({ ...s, estimated: isEstimated(s.source), agents: bySession.get(s.session_id) ?? [] })),
      events,
      brakes: this.sql(`${BRAKES} ORDER BY b.id DESC LIMIT ?`).all(project, brakeLimit) as BrakeRow[],
      brakes_total: brakes.total,
      brakes_unmarked: brakes.unmarked,
      has_more: after > 0 && events.length === eventLimit,
    };
  }

  close(): void {
    this.statements.clear();
    this.db.close();
  }
}

const isResult = (ev: AgentEvent) => ev.type === "tool_result" || ev.type === "tool_error";

function agentStatus(ev: AgentEvent, before?: AgentStatus): AgentStatus {
  // Claude Code can send the result of a sub-agent's last step after the sub-agent has finished. That's not new work.
  if (before === "done" && isResult(ev)) return "done";
  if (ev.type === "agent_stop") return "done";
  if (ev.type === "stop") return "idle";
  if (ev.type === "permission") return "waiting";
  if (ev.type === "loop" && ev.decision !== "deny") return "waiting";
  return "running";
}

function view(a: AgentRow, project: Limits, now: number, estimated: boolean): AgentView {
  const newsUntil = a.agent_id === "main" ? Infinity : a.last_seen + QUIET_AFTER;
  const status = a.status === "running" && now > newsUntil ? "quiet" : a.status;
  const seconds = Math.max(0, (a.idle_since ?? Math.min(now, newsUntil)) - a.started - a.idle_s);
  const own = { usd: a.limit_usd, minutes: a.limit_minutes, calls: a.limit_calls };
  return { ...a, status, estimated, use: { usd: a.cost_usd, minutes: seconds / 60, calls: a.tool_calls }, limits: a.agent_id === "main" ? null : mergeLimits(own, project) };
}
