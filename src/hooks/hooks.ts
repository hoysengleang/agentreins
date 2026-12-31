// What happens when an agent does something: note it down, apply the brakes, answer the tool.
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { STOPPED, type Approvals, type Question } from "./approvals.js";
import { LimitTalk, LoopWatch, limitStep, loopStep, loopText } from "./guard.js";
import { CodexUsage } from "../events/codex-usage.js";
import { costsFromOtlp, normalizeHook, type AgentEvent, type AgentTool } from "../events/normalize.js";
import type { Pages } from "../server/pages.js";
import { INTRO, fromUser, reply, stopStaysOn, type Verdict } from "./replies.js";
import type { Store } from "../store.js";

/** Dollars with enough decimals that small amounts don't show as $0.00 (same rule as the page). */
export const usd = (n: number) => "$" + n.toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4);

/** Events whose answer can stop an agent. */
const STOPPABLE = new Set(["tool_call", "tool_result", "tool_error", "agent_start", "permission"]);
/** The same event can arrive twice when both the plugin and `init` hooks are on. */
const SAME_EVENT_MS = 2000;
const MAX_LATELY = 5000;
/** How many things a lead hears about one sub-agent, latest kept. */
const MAX_NEWS = 5;
const MAX_NEWS_AGENTS = 1000;

export class Hooks {
  private loops: LoopWatch;
  private lately = new Map<string, number>(); // event -> when it arrived
  private news = new Map<string, string[]>(); // sub-agent -> what its lead should hear when it reports back

  /** Codex agents' tokens and estimated dollars, from Codex's own logs. */
  private codex = new CodexUsage((totals) => {
    if (this.store.setUsage(totals)) this.pages.send({ kind: "cost", session_id: totals.session_id });
  });

  constructor(private store: Store, private pages: Pages, private approvals: Approvals, loop: number) {
    this.loops = new LoopWatch(loop);
  }

  /** Answer one hook call. Null means "carry on". */
  async handle(source: AgentTool, body: Buffer, project: string | undefined, res: ServerResponse): Promise<object | null> {
    const raw = JSON.parse(body.toString("utf8") || "{}");
    if (typeof raw?.agentreins_test === "string") return { agentreins_test: raw.agentreins_test.slice(0, 100) }; // from `agentreins doctor`: nothing is saved
    if (this.repeated(raw, body)) return null;
    const ev = normalizeHook(raw, source, project);
    const session = this.store.session(ev.session_id);
    const isNew = ev.type === "agent_start" || (ev.type === "prompt" && !session);
    // An agent may move to another folder; its team stays on the floor it started on.
    ev.project = session?.project ?? ev.project;
    const cwd = typeof raw?.cwd === "string" ? raw.cwd : null;
    const who = ev.session_id + ":" + ev.agent_id;

    // A new prompt starts a fresh turn: drop any stop left over from the last one. Codex also sends one when the lead
    // gives a sub-agent work; that concerns only the sub-agent.
    if (ev.type === "prompt") {
      const one = ev.agent_id !== "main";
      this.store.clearStop(ev.session_id, one ? ev.agent_id : undefined);
      this.loops.forget(one ? who : ev.session_id + ":");
    }
    if (ev.type === "agent_stop" || ev.type === "agent_start") this.loops.forget(who);
    if (ev.type === "agent_start") this.news.delete(who);
    if (ev.type === "session_end") {
      this.loops.forget(ev.session_id + ":");
      for (const k of this.news.keys()) if (k.startsWith(ev.session_id + ":")) this.news.delete(k);
    }

    let verdict = this.stopFor(ev) ?? (ev.type === "tool_call" ? this.limitFor(ev) : null);
    if (ev.type === "tool_call" && verdict?.do !== "stop" && verdict?.do !== "deny") verdict = this.loopFor(ev, raw) ?? verdict;
    verdict ??= this.newsFor(ev, raw);
    if (isNew) verdict ??= { do: "advise", text: INTRO };
    this.save(ev, cwd, source);
    if (source === "codex") this.codex.seen(ev, raw);

    if (!verdict && ev.type === "permission" && this.approvals.open) verdict = await this.askPermission(ev, raw, res, source);
    if (!verdict && ev.type === "loop") verdict = await this.askAboutLoop(ev, raw, res, source);
    if (verdict?.do === "stop") this.tellLead(ev, whyItEnded(verdict.text));
    return verdict && reply(source, ev.type === "loop" ? "tool_call" : ev.type, verdict);
  }

  close(): void {
    this.codex.close();
  }

  /** Add up cost from a telemetry export, and stop teams that pass their budget. */
  costs(otlp: unknown): void {
    const touched = new Set<string>();
    for (const c of costsFromOtlp(otlp)) if (this.store.addCost(c)) touched.add(c.session_id);
    for (const session_id of touched) {
      const s = this.store.session(session_id)!;
      if (s.budget_usd != null && s.cost_usd >= s.budget_usd && !s.stop_requested) {
        this.store.requestStop(session_id);
        this.save({
          v: 0, ts: Date.now() / 1000, source: "agentreins", project: s.project, session_id, agent_id: "main",
          type: "budget", decision: "stop", reason: `Budget of ${usd(s.budget_usd)} reached (${usd(s.cost_usd)} spent)`, brake: { kind: "budget", first: true },
        }, null);
      }
      this.pages.send({ kind: "cost", session_id });
    }
  }

  private repeated(raw: any, body: Buffer): boolean {
    if (raw?.tool_name && !raw.tool_use_id && raw.hook_event_name !== "PermissionRequest") return false; // can't tell two calls apart
    const now = Date.now(), key = createHash("sha1").update(body).digest("base64");
    for (const [k, at] of this.lately) { if (now - at < SAME_EVENT_MS) break; this.lately.delete(k); } // oldest first
    if (this.lately.has(key)) return true;
    while (this.lately.size >= MAX_LATELY) this.lately.delete(this.lately.keys().next().value!);
    this.lately.set(key, now);
    return false;
  }

  private save(ev: AgentEvent, cwd: string | null, source?: AgentTool): void {
    ev.id = this.store.record(ev, cwd);
    if (ev.brake) this.saveBrake(ev, ev.brake);
    if (source && ev.decision === "stop") this.store.markStopped(ev.session_id, ev.agent_id, stopStaysOn(source));
    this.pages.send({ kind: "event", event: ev });
  }

  private saveBrake(ev: AgentEvent, { kind, first }: NonNullable<AgentEvent["brake"]>): void {
    const who = ev.session_id + ":" + ev.agent_id;
    const known = first ? undefined : kind === "loop" ? this.loops.brake(who) : this.store.lastBrake(ev.session_id, ev.agent_id, kind);
    const id = this.store.saveBrake(ev, kind, known);
    if (kind === "loop") this.loops.setBrake(who, id);
  }

  /** A stop from the user, or a team budget that's spent. */
  private stopFor(ev: AgentEvent): Verdict | null {
    if (!STOPPABLE.has(ev.type)) return null;
    const budget = this.store.overBudget(ev.session_id);
    if (budget == null && !this.store.stopPending(ev.session_id, ev.agent_id)) return null;
    ev.decision = "stop";
    ev.reason = budget != null ? `agentreins: session budget of ${usd(budget)} reached` : STOPPED;
    return { do: "stop", text: ev.reason };
  }

  /** Keep something about a sub-agent for its lead, who only sees the sub-agent's report and can't check what it says. */
  private tellLead(ev: AgentEvent, text: string): void {
    if (ev.agent_id === "main") return;
    const who = ev.session_id + ":" + ev.agent_id;
    const items = [...(this.news.get(who) ?? []), text].slice(-MAX_NEWS);
    this.news.delete(who);
    this.news.set(who, items);
    if (this.news.size > MAX_NEWS_AGENTS) this.news.delete(this.news.keys().next().value!);
  }

  /** The user's words for an agent, which its lead gets to hear too. */
  private userSaid(ev: AgentEvent, message: string): string {
    this.tellLead(ev, `The user answered this sub-agent while it worked. ${fromUser(message)}`);
    return fromUser(message);
  }

  /** A sub-agent reports back to its lead: add what the lead should know about it. */
  private newsFor(ev: AgentEvent, raw: any): Verdict | null {
    if (ev.agent_id !== "main" || !this.news.size) return null;
    const done = ev.type === "tool_result" && raw?.tool_response?.status !== "async_launched";
    const id = done ? raw?.tool_response?.agentId : ev.type === "other" ? /<task-id>\s*([^<\s]+)/.exec(raw?.prompt)?.[1] : undefined;
    const who = `${ev.session_id}:${id}`, news = this.news.get(who);
    if (!news) return null;
    this.news.delete(who);
    return { do: "advise", text: news.join("\n") };
  }

  /** A sub-agent near or past its own limit. */
  private limitFor(ev: AgentEvent): Verdict | null {
    const a = this.store.agent(ev.session_id, ev.agent_id, ev.project, ev.ts);
    if (!a?.limits) return null;
    const step = limitStep(a.use, a.limits, a.limit_stage, a.limit_told, ev.ts, a.estimated);
    if (!step) return null;
    if (step.stage !== a.limit_stage) this.store.setLimitStage(ev.session_id, ev.agent_id, step.stage, ev.ts);
    ev.decision = step.do;
    ev.reason = step.note;
    ev.brake = { kind: "limit", first: a.limit_stage === LimitTalk.nothing };
    return { do: step.do, text: step.text };
  }

  /** An agent making the same call over and over. The first time it goes too far, the user is asked (null, type "loop"). */
  private loopFor(ev: AgentEvent, raw: any): Verdict | null {
    const lead = ev.agent_id === "main" ? undefined : ev.session_id + ":main";
    const times = this.loops.count(ev.session_id + ":" + ev.agent_id, ev.tool, raw?.tool_input, typeof raw?.cwd === "string" ? raw.cwd : undefined, lead);
    const step = loopStep(times, this.loops.max);
    if (!step) return null;
    ev.reason = `Same call ${times} times`;
    ev.brake = { kind: "loop", first: false };
    if (step === "advise" || step === "stop") {
      ev.decision = step;
      return { do: step, text: step === "stop" ? `Kept repeating the same call (${times} times)` : loopText(times) };
    }
    ev.type = "loop";
    if (step === "ask" && this.approvals.open) return null;
    ev.decision = "deny";
    return { do: "deny", text: loopText(times) };
  }

  private question(ev: AgentEvent, raw: any, kind: Question["kind"]): Question {
    const preview = kind === "permission" ? previewOf(ev.tool, raw) : undefined;
    return { kind, session_id: ev.session_id, agent_id: ev.agent_id, agent_type: ev.agent_type, project: ev.project, tool: ev.tool, detail: detailOf(raw), ...(preview ? { preview } : {}) };
  }

  private stoppedFromAsk(ev: AgentEvent, source: AgentTool): Verdict {
    this.store.markStopped(ev.session_id, ev.agent_id, stopStaysOn(source));
    this.pages.send({ kind: "control", session_id: ev.session_id });
    return { do: "stop", text: STOPPED };
  }

  /** Someone is watching the office: hold the request so they can answer it there. */
  private async askPermission(ev: AgentEvent, raw: any, res: ServerResponse, source: AgentTool): Promise<Verdict | null> {
    const always = alwaysOption(raw);
    const { choice, message } = await this.approvals.ask({ ...this.question(ev, raw, "permission"), always }, res);
    if (choice === "none") return null;
    if (choice === "stop") return this.stoppedFromAsk(ev, source);
    if (choice === "deny") return { do: "deny", text: message ? this.userSaid(ev, message) : "The user denied this in agentreins." };
    return { do: "allow", always: choice === "always" ? always?.update : undefined };
  }

  private async askAboutLoop(ev: AgentEvent, raw: any, res: ServerResponse, source: AgentTool): Promise<Verdict | null> {
    const times = this.loops.max;
    const { choice, message } = await this.approvals.ask({ ...this.question(ev, raw, "loop"), times }, res);
    if (choice === "stop") return this.stoppedFromAsk(ev, source);
    if (choice === "allow") { this.loops.forget(ev.session_id + ":" + ev.agent_id); return null; }
    return { do: "deny", text: message ? `${this.userSaid(ev, message)}\n\n${loopText(times)}` : loopText(times) };
  }
}

/** Without this, a lead that gets nothing back from a sub-agent takes it for a failure. */
const whyItEnded = (reason: string) =>
  reason === STOPPED ? "The user stopped this sub-agent in agentreins, so it ended without a report. That was the user's choice, not a failure."
    : `agentreins stopped this sub-agent, so it ended without a report. ${reason}.`;

function clipPreview(text: string): string {
  return text.length > 2000 ? text.slice(0, 1999) + "…" : text;
}

/** Live-only Edit/Write/MultiEdit content preview for approval cards (never stored in SQLite). */
function previewOf(tool: string | undefined, raw: any): string | undefined {
  const input = raw?.tool_input;
  if (!input || typeof input !== "object") return undefined;
  const diff = (e: any) => [
    ...(typeof e?.old_string === "string" && e.old_string ? e.old_string.split("\n").map((l: string) => "- " + l) : []),
    ...(typeof e?.new_string === "string" && e.new_string ? e.new_string.split("\n").map((l: string) => "+ " + l) : []),
  ].join("\n");
  if (tool === "Edit") return clipPreview(diff(input)) || undefined;
  if (tool === "MultiEdit" && Array.isArray(input.edits)) return clipPreview(input.edits.map(diff).filter(Boolean).join("\n---\n")) || undefined;
  if (tool === "Write" && typeof input.content === "string" && input.content) return clipPreview(input.content);
  return undefined;
}

/** What the user is being asked about, in full (not clipped like the stored summary). */
function detailOf(raw: any): string {
  const input = raw?.tool_input;
  if (!input || typeof input !== "object") return "";
  const main = input.command ?? input.file_path ?? input.url ?? input.query ?? input.pattern;
  const text = typeof main === "string" ? main : JSON.stringify(input);
  return clipPreview(text);
}

/** Claude Code's own "always allow" suggestion for this request, if it offers one. */
function alwaysOption(raw: any): Question["always"] {
  const s = Array.isArray(raw?.permission_suggestions)
    ? raw.permission_suggestions.find((p: any) => p?.type === "addRules" && p?.behavior === "allow" && Array.isArray(p.rules))
    : undefined;
  if (!s) return undefined;
  const label = s.rules.map((r: any) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName))).join(", ");
  return { label, update: s };
}
