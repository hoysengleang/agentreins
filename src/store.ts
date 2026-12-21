import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import type { AgentEvent, CostRecord } from "./normalize.js";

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
};

export type SessionRow = {
  session_id: string;
  project: string;
  cwd: string | null;
  started: number;
  last_seen: number;
  ended: number | null;
  stop_requested: number;
  cost_usd: number;
  budget_usd: number | null;
};

export type ProjectRow = {
  project: string;
  sessions: number;
  running_agents: number;
  waiting_agents: number;
  cost_usd: number;
  last_seen: number;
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
  },
};

const EXTRA = `
CREATE INDEX IF NOT EXISTS events_project ON events(project, id);
CREATE INDEX IF NOT EXISTS events_session ON events(session_id, id);
`;

/** Days of event history to keep. Sessions and agent totals are kept. */
const RETENTION_DAYS = 30;

export class Store {
  private db: DatabaseSync;
  private defaultBudget: number | null;

  constructor(path: string, opts: { defaultBudget?: number | null } = {}) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.defaultBudget = opts.defaultBudget ?? null;
    this.db.exec("PRAGMA journal_mode = WAL;");
    this.migrate();
    this.db.prepare(`DELETE FROM events WHERE ts < ?`).run(Date.now() / 1000 - RETENTION_DAYS * 86400);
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
    return Boolean(this.db.prepare(`SELECT 1 FROM sessions WHERE session_id = ?`).get(session_id));
  }

  /** The folder Claude Code was last started in for this project, where its .claude/ settings live. */
  projectDir(project: string): string | null {
    const r = this.db
      .prepare(`SELECT cwd FROM sessions WHERE project = ? AND cwd IS NOT NULL ORDER BY last_seen DESC LIMIT 1`)
      .get(project) as { cwd: string } | undefined;
    return r?.cwd ?? null;
  }

  session(session_id: string): SessionRow | undefined {
    return this.db.prepare(`SELECT * FROM sessions WHERE session_id = ?`).get(session_id) as SessionRow | undefined;
  }

  /** Save an event and update the session and agent it belongs to. Returns the event id. */
  record(ev: AgentEvent, cwd: string | null): number {
    const { db } = this;
    db.prepare(
      `INSERT INTO sessions (session_id, project, cwd, started, last_seen, budget_usd) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(session_id) DO UPDATE SET last_seen = excluded.last_seen, ended = NULL`,
    ).run(ev.session_id, ev.project, cwd, ev.ts, ev.ts, this.defaultBudget);

    if (ev.type === "session_end") {
      db.prepare(`UPDATE sessions SET ended = ? WHERE session_id = ?`).run(ev.ts, ev.session_id);
    } else if (ev.type !== "budget") {
      const status = agentStatus(ev);
      // 'stopped' sticks until a new prompt or a new start of that agent.
      const unstick = ev.type === "prompt" || ev.type === "agent_start" ? 1 : 0;
      db.prepare(
        `INSERT INTO agents (session_id, agent_id, agent_type, status, started, last_seen, last_type) VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(session_id, agent_id) DO UPDATE SET
           agent_type = COALESCE(excluded.agent_type, agents.agent_type),
           last_seen = excluded.last_seen,
           last_type = excluded.last_type,
           status = CASE WHEN agents.status = 'stopped' AND ? = 0 THEN 'stopped' ELSE excluded.status END`,
      ).run(ev.session_id, ev.agent_id, ev.agent_type ?? null, status, ev.ts, ev.ts, ev.type, unstick);

      if ((ev.type === "tool_call" || ev.type === "permission") && ev.decision !== "stop") {
        db.prepare(
          `UPDATE agents SET last_tool = ?, last_summary = ?${ev.type === "tool_call" ? ", tool_calls = tool_calls + 1" : ""}
           WHERE session_id = ? AND agent_id = ?`,
        ).run(ev.tool ?? null, ev.summary ?? null, ev.session_id, ev.agent_id);
      }
    }

    const r = db
      .prepare(
        `INSERT INTO events (ts, source, project, session_id, agent_id, agent_type, type, hook, tool, summary, decision, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        ev.ts, ev.source, ev.project, ev.session_id, ev.agent_id, ev.agent_type ?? null, ev.type,
        ev.hook ?? null, ev.tool ?? null, ev.summary ?? null, ev.decision ?? null, ev.reason ?? null,
      );
    return Number(r.lastInsertRowid);
  }

  /** Add one model request's tokens and cost. Ignored for sessions agentreins hasn't seen through hooks. */
  addCost(c: CostRecord): boolean {
    if (!this.hasSession(c.session_id)) return false;
    const now = Date.now() / 1000;
    this.db
      .prepare(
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
    this.db.prepare(`UPDATE sessions SET cost_usd = cost_usd + ? WHERE session_id = ?`).run(c.cost_usd, c.session_id);
    return true;
  }

  setBudget(session_id: string, usd: number | null): boolean {
    const r = this.db.prepare(`UPDATE sessions SET budget_usd = ? WHERE session_id = ?`).run(usd, session_id);
    return Number(r.changes) > 0;
  }

  /** Returns the budget if this session has spent at least that much, else null. */
  overBudget(session_id: string): number | null {
    const s = this.db.prepare(`SELECT cost_usd, budget_usd FROM sessions WHERE session_id = ?`).get(session_id) as
      | { cost_usd: number; budget_usd: number | null }
      | undefined;
    return s && s.budget_usd != null && s.cost_usd >= s.budget_usd ? s.budget_usd : null;
  }

  /** Is a stop pending for this agent, either for the agent itself or its whole session? */
  stopPending(session_id: string, agent_id: string): boolean {
    const s = this.db.prepare(`SELECT stop_requested FROM sessions WHERE session_id = ?`).get(session_id) as
      | { stop_requested: number }
      | undefined;
    if (s?.stop_requested) return true;
    const a = this.db
      .prepare(`SELECT stop_requested FROM agents WHERE session_id = ? AND agent_id = ?`)
      .get(session_id, agent_id) as { stop_requested: number } | undefined;
    return Boolean(a?.stop_requested);
  }

  /** Ask for a stop. Without agent_id, every agent in the session stops. Returns false if the target is unknown. */
  requestStop(session_id: string, agent_id?: string): boolean {
    const r = agent_id
      ? this.db.prepare(`UPDATE agents SET stop_requested = 1 WHERE session_id = ? AND agent_id = ?`).run(session_id, agent_id)
      : this.db.prepare(`UPDATE sessions SET stop_requested = 1 WHERE session_id = ?`).run(session_id);
    return Number(r.changes) > 0;
  }

  /** Withdraw a pending stop. Without agent_id, clears the session's and all its agents' stops. */
  clearStop(session_id: string, agent_id?: string): void {
    if (agent_id) {
      this.db.prepare(`UPDATE agents SET stop_requested = 0 WHERE session_id = ? AND agent_id = ?`).run(session_id, agent_id);
      return;
    }
    this.db.prepare(`UPDATE sessions SET stop_requested = 0 WHERE session_id = ?`).run(session_id);
    this.db.prepare(`UPDATE agents SET stop_requested = 0 WHERE session_id = ?`).run(session_id);
  }

  /** Clear a "needs you" flag the user says is already handled (answered in the terminal). */
  dismissWaiting(session_id: string, agent_id: string): boolean {
    const r = this.db
      .prepare(`UPDATE agents SET status = 'running' WHERE session_id = ? AND agent_id = ? AND status = 'waiting'`)
      .run(session_id, agent_id);
    return Number(r.changes) > 0;
  }

  markStopped(session_id: string, agent_id: string): void {
    this.db
      .prepare(`UPDATE agents SET status = 'stopped', stop_requested = 0 WHERE session_id = ? AND agent_id = ?`)
      .run(session_id, agent_id);
  }

  projects(): ProjectRow[] {
    return this.db
      .prepare(
        `SELECT s.project AS project, COUNT(*) AS sessions, MAX(s.last_seen) AS last_seen, SUM(s.cost_usd) AS cost_usd,
           (SELECT COUNT(*) FROM agents a JOIN sessions s2 ON a.session_id = s2.session_id
             WHERE s2.project = s.project AND s2.ended IS NULL AND a.status = 'running') AS running_agents,
           (SELECT COUNT(*) FROM agents a JOIN sessions s2 ON a.session_id = s2.session_id
             WHERE s2.project = s.project AND s2.ended IS NULL AND a.status = 'waiting') AS waiting_agents
         FROM sessions s GROUP BY s.project ORDER BY last_seen DESC`,
      )
      .all() as ProjectRow[];
  }

  project(project: string, eventLimit = 300) {
    const sessions = this.db
      .prepare(`SELECT * FROM sessions WHERE project = ? ORDER BY last_seen DESC LIMIT 12`)
      .all(project) as SessionRow[];
    const ids = sessions.map((s) => s.session_id);
    const agents = ids.length
      ? (this.db
          .prepare(`SELECT * FROM agents WHERE session_id IN (${ids.map(() => "?").join(",")}) ORDER BY started`)
          .all(...ids) as AgentRow[])
      : [];
    const events = this.db
      .prepare(`SELECT * FROM events WHERE project = ? ORDER BY id DESC LIMIT ?`)
      .all(project, eventLimit);
    return {
      sessions: sessions.map((s) => ({ ...s, agents: agents.filter((a) => a.session_id === s.session_id) })),
      events,
    };
  }

  close(): void {
    this.db.close();
  }
}

function agentStatus(ev: AgentEvent): AgentStatus {
  if (ev.type === "agent_stop") return "done";
  if (ev.type === "stop") return "idle";
  if (ev.type === "permission") return "waiting";
  return "running";
}
