// Tokens for Codex agents. Codex's hooks don't carry any, but its session logs do: one file per agent.
// Only numbers and the model name are kept. The logs also hold the conversation, which is skipped and never stored.
import { constants } from "node:fs";
import { open, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { complain } from "../term.js";
import type { AgentEvent, CostRecord } from "./normalize.js";
import { folder, word } from "./words.js";

/**
 * OpenAI's API prices in dollars per million tokens: input, cached input, output.
 * From each model's page under https://developers.openai.com/api/docs/models, checked 2026-12-28.
 * A model that isn't listed gets no dollars at all: a wrong price is worse than none.
 */
const PRICES: Record<string, [input: number, cached: number, output: number]> = {
  "gpt-6.3-astra": [8, 0.4, 40],
  "gpt-6.2-astra": [8, 0.4, 40],
  "gpt-6.2-sol": [2, 0.1, 10],
  "gpt-6.1-sol": [2, 0.1, 10],
  "gpt-6.1-terra": [1, 0.05, 5],
  "gpt-6-astra": [10, 1, 50],
  "gpt-6-sol": [2, 0.2, 10],
  "gpt-6-luna": [0.1, 0.01, 0.5],
  "gpt-5.6": [5, 0.5, 30],
  "gpt-5.6-sol": [5, 0.5, 30],
  "gpt-5.6-terra": [2, 0.2, 12],
  "gpt-5.6-luna": [0.2, 0.02, 1.2],
  "gpt-5.5": [5, 0.5, 30],
  "gpt-5.4": [2.5, 0.25, 15],
  "gpt-5.4-mini": [0.75, 0.075, 4.5],
  "gpt-5.3-codex": [1.75, 0.175, 14],
  "gpt-5.2": [1.75, 0.175, 14],
  "gpt-5.1": [1.25, 0.125, 10],
};
/** A request with more input than this costs double for input and half as much again for output. */
const LONG_INPUT = 272_000;
const NEVER_LONG = new Set(["gpt-5.4-mini", "gpt-5.3-codex", "gpt-5.2", "gpt-5.1"]);
/** Writing to the cache costs a quarter more than plain input. */
const CACHE_WRITE = 1.25;

/** One request. As Codex counts it, `input` includes the cached and cache-written tokens, and `output` the reasoning. */
export type Tokens = { input: number; cached: number; written: number; output: number };

/** What a request would cost at API prices, or null for a model without a known price. */
export function estimate(model: string | undefined, t: Tokens): number | null {
  const price = model && Object.hasOwn(PRICES, model) ? PRICES[model] : null;
  if (!price) return null;
  const [input, cached, output] = price, long = t.input > LONG_INPUT && !NEVER_LONG.has(model!);
  const fresh = t.input - t.cached - t.written;
  return ((fresh * input + t.cached * cached + t.written * input * CACHE_WRITE) * (long ? 2 : 1) + t.output * output * (long ? 1.5 : 1)) / 1e6;
}

const count = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : 0);

function tokensOf(u: any): Tokens | null {
  if (!u || typeof u !== "object") return null;
  const input = count(u.input_tokens), cached = Math.min(count(u.cached_input_tokens), input);
  return { input, cached, written: Math.min(count(u.cache_write_input_tokens), input - cached), output: count(u.output_tokens) };
}

const WANTED = ["session_meta", "turn_context", "task_started", "token_count"].map((t) => Buffer.from(`"${t}"`));

/** Adds up one agent's log, line by line. */
export class Tally {
  model?: string;
  readonly sum: Tokens = { input: 0, cached: 0, written: 0, output: 0 };
  private dollars = 0;
  private unpriced = false;
  private id?: string;
  private forked = false;
  private own = true;
  private lastTotal = "";

  line(line: Buffer): void {
    if (!WANTED.some((w) => line.includes(w))) return;
    let row: any;
    try { row = JSON.parse(line.toString("utf8")); } catch { return; }
    const p = row?.payload;
    if (!p || typeof p !== "object") return;
    if (row.type === "session_meta") {
      this.id ??= p.id;
      if (p.forked_from_id || p.id !== this.id) this.forked = true;
      if (this.forked) this.own = false;
    } else if (row.type === "turn_context" || (row.type === "event_msg" && p.type === "task_started")) {
      this.model = word(p.model) ?? this.model;
      // A forked agent's log starts with a copy of its parent's turns. Ids are in order of time (UUIDv7), so a turn
      // older than the agent itself isn't its own work.
      if (this.forked && typeof p.turn_id === "string" && this.id) this.own = p.turn_id > this.id;
    } else if (row.type === "event_msg" && p.type === "token_count") {
      const last = tokensOf(p.info?.last_token_usage), total = JSON.stringify(tokensOf(p.info?.total_token_usage));
      if (!last || total === this.lastTotal) return; // the same count is written again when only the rate limits change
      this.lastTotal = total;
      if (this.own) this.add(last);
    }
  }

  private add(t: Tokens): void {
    for (const k of ["input", "cached", "written", "output"] as const) this.sum[k] += t[k];
    const usd = estimate(this.model, t);
    if (usd == null) this.unpriced = true;
    else this.dollars += usd;
  }

  /** Estimated dollars. 0 if any request had no known price, because part of a sum would pass for all of it. */
  get usd(): number { return this.unpriced ? 0 : this.dollars; }
}

const CHUNK = 1 << 20;
/** The lines with counts are short. Of a longer one, like one with a picture in it, nothing is kept. */
const MAX_KEPT = 4 * CHUNK;
/** No line of a real log is as long as this. */
const MAX_LINE = 64 * CHUNK;

/** Something that isn't a log. Whoever sends an event names the file, and it can be anything, also without an end. */
class NoLog extends Error {}

/** Read what was added to a log since `from`. Returns where to go on next time: after the last complete line. */
export async function readLog(file: string, from: number, onLine: (line: Buffer) => void): Promise<number> {
  const f = await open(file, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)); // or a pipe keeps us waiting for someone to write in it
  try {
    if (!(await f.stat()).isFile()) throw new NoLog(`${file} isn't a plain file`);
    let at = from, next = from, parts: Buffer[] = [], size = 0;
    for (;;) {
      const { bytesRead, buffer } = await f.read(Buffer.allocUnsafe(CHUNK), 0, CHUNK, at);
      if (!bytesRead) return next;
      let start = 0;
      for (let nl = buffer.indexOf(10); nl >= 0 && nl < bytesRead; nl = buffer.indexOf(10, start)) {
        const piece = buffer.subarray(start, nl);
        if (size + piece.length <= MAX_KEPT) onLine(parts.length ? Buffer.concat([...parts, piece]) : piece);
        parts = [];
        size = 0;
        start = nl + 1;
        next = at + start;
      }
      if (start < bytesRead) parts.push(buffer.subarray(start, bytesRead));
      size += bytesRead - start;
      if (size > MAX_KEPT) parts = [];
      if (size > MAX_LINE) throw new NoLog(`${file} isn't one of Codex's logs`);
      at += bytesRead;
    }
  } finally {
    await f.close();
  }
}

/** The log of the agent with this id. Its file name ends in the id; a sub-agent's lies in the folder of the day it began. */
export async function findLog(id: string, hints: string[]): Promise<string | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const mine = (name: string) => name.startsWith("rollout-") && name.endsWith(`-${id}.jsonl`);
  const paths = hints.filter((p) => p.endsWith(".jsonl"));
  const exact = paths.find((p) => mine(basename(p)));
  if (exact) return exact;
  const began = new Date(parseInt(id.replaceAll("-", "").slice(0, 12), 16)), two = (n: number) => String(n).padStart(2, "0");
  for (const p of paths) {
    const day = dirname(p), root = dirname(dirname(dirname(day)));
    for (const dir of new Set([day, join(root, String(began.getFullYear()), two(began.getMonth() + 1), two(began.getDate()))])) {
      const name = (await readdir(dir).catch(() => [] as string[])).find(mine);
      if (name) return join(dir, name);
    }
  }
  return null;
}

/** Codex writes the count around the time its hook runs, so wait a moment before reading. */
const SOON = 400;
/** The last count of a turn can come later. */
const LATER = 3000;
const MAX_LOGS = 500;
/** Codex names the same one or two paths each time. */
const MAX_HINTS = 10;

type Log = { session_id: string; agent_id: string; hints: Set<string>; file?: string; /** That file isn't a log: don't look again. */ no?: boolean; at: number; tally: Tally; queued?: boolean; timer?: NodeJS.Timeout; last?: NodeJS.Timeout };

/** Follows the logs of the Codex agents the office hears from. */
export class CodexUsage {
  private logs = new Map<string, Log>();
  private closed = false;
  private turn = Promise.resolve();

  /** `save` gets an agent's totals so far, not what was added. */
  constructor(private save: (totals: CostRecord) => void, private wait = { soon: SOON, later: LATER }) {}

  /** A Codex agent did something, so there may be new tokens. */
  seen(ev: AgentEvent, raw: any): void {
    if (this.closed) return;
    const who = ev.session_id + ":" + ev.agent_id;
    let log = this.logs.get(who);
    if (!log) log = { session_id: ev.session_id, agent_id: ev.agent_id, hints: new Set(), at: 0, tally: new Tally() };
    else this.logs.delete(who);
    this.logs.set(who, log); // most recent last
    if (!log.file) for (const p of [raw?.agent_transcript_path, raw?.transcript_path].map(folder)) if (p && log.hints.size < MAX_HINTS) log.hints.add(p);
    const l = log, ends = ev.type === "stop" || ev.type === "agent_stop" || ev.type === "session_end";
    l.timer ??= setTimeout(() => { l.timer = undefined; this.queue(l); }, this.wait.soon).unref();
    if (ends) {
      clearTimeout(l.last);
      l.last = setTimeout(() => this.queue(l), this.wait.later).unref();
    }
    // Forgetting a log is safe: it's read from the start next time, and totals replace totals.
    if (this.logs.size > MAX_LOGS) this.logs.delete(this.logs.keys().next().value!);
  }

  close(): void {
    this.closed = true;
    for (const l of this.logs.values()) { clearTimeout(l.timer); clearTimeout(l.last); }
    this.logs.clear();
  }

  /** One log at a time: there can be many, and long ones. */
  private queue(l: Log): void {
    if (l.queued) return;
    l.queued = true;
    this.turn = this.turn.then(() => { l.queued = false; return this.read(l); });
  }

  private async read(l: Log): Promise<void> {
    if (l.no || this.closed) return;
    try {
      l.file ??= (await findLog(l.agent_id === "main" ? l.session_id : l.agent_id, [...l.hints])) ?? undefined;
      if (!l.file) return; // `codex exec --ephemeral` keeps no log
      const before = l.at;
      l.at = await readLog(l.file, l.at, (line) => l.tally.line(line));
      const { sum, usd, model } = l.tally;
      if (l.at === before || !sum.output || this.closed) return;
      this.save({
        session_id: l.session_id, agent_id: l.agent_id, model, cost_usd: usd,
        // counted the way Claude Code does: "input" is what didn't come from the cache
        input_tokens: sum.input - sum.cached - sum.written, output_tokens: sum.output, cache_read_tokens: sum.cached, cache_creation_tokens: sum.written,
      });
    } catch (err) {
      l.at = 0; // some lines may have been counted already, so start over
      l.tally = new Tally();
      l.no = err instanceof NoLog;
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") complain("can't read a Codex log", err);
    }
  }
}
