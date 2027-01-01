// What happens when an agent does something: note it down, apply the brakes, answer. The same for every tool: what they
// say is turned into one language in events/dialects.ts, and the answers back into theirs in replies.ts.
import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { STOPPED, type Approvals, type Question } from "./approvals.js";
import { LimitTalk, LoopWatch, limitStep, loopStep, loopText } from "./guard.js";
import { Handoffs } from "./handoffs.js";
import { OWN, ownOffice } from "./own.js";
import { CodexUsage } from "../events/codex-usage.js";
import { BadEvent, translate, voiceOf, type Asked, type Usage } from "../events/dialects.js";
import { clip, costsFromOtlp, normalizeHook, type AgentEvent } from "../events/normalize.js";
import type { Pages } from "../server/pages.js";
import { INTRO, VOICES, fromUser, reply, type Verdict } from "./replies.js";
import type { Store } from "../store.js";

/** Dollars with enough decimals that small amounts don't show as $0.00 (same rule as the page). */
export const usd = (n: number) => "$" + n.toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4);

/** The same event can arrive twice when both the plugin and `init` hooks are on. */
const SAME_EVENT_MS = 2000;
const MAX_LATELY = 5000;
/** How many things a lead hears about one sub-agent, latest kept. */
const MAX_NEWS = 5;
const MAX_NEWS_AGENTS = 1000;
/** An agent that said it was alive and is then silent for this long is gone. */
const GONE_MS = 20_000;

export class Hooks {
  private loops: LoopWatch;
  private isOwn: ReturnType<typeof ownOffice>;
  private lately = new Map<string, { at: number; doors: Record<string, number> }>(); // event -> when it first arrived, and how often at which address
  private news = new Map<string, string[]>(); // sub-agent -> what its lead should hear when it reports back
  private later = new Map<string, string[]>(); // agent -> what it should hear as soon as its tool can pass it on
  private beats = new Map<string, number>(); // agent -> when it was last heard, for those that say they're alive
  private looked = Date.now();
  private watch = setInterval(() => this.missing(), 5000).unref();
  private handoffs = new Handoffs();

  /** Codex agents' tokens and estimated dollars, from Codex's own logs. */
  private codex = new CodexUsage((totals) => {
    if (this.store.setUsage(totals)) this.pages.send({ kind: "cost", session_id: totals.session_id });
  });

  constructor(private store: Store, private pages: Pages, private approvals: Approvals, loop: number, port: number) {
    this.loops = new LoopWatch(loop);
    this.isOwn = ownOffice(port);
  }

  /** Take in one event. `door` is the address it came to, /hooks/<door>. Null means there's nothing to say. */
  async handle(door: string, body: Buffer, asked: Asked, res: ServerResponse): Promise<object | null> {
    let said: any;
    try {
      said = JSON.parse(body.toString("utf8") || "{}");
    } catch (err) {
      throw door === "any" ? new BadEvent("That isn't valid JSON") : err;
    }
    if (typeof said?.agentreins_test === "string") return { agentreins_test: said.agentreins_test.slice(0, 100) }; // from `agentreins doctor`: nothing is saved
    const voice = voiceOf(door, said), raw = translate(voice, said, asked);
    if (!raw || this.repeated(door, voice, raw, body)) return null;
    const ev = this.whoDidWhat(voice, raw, asked.project);
    if (!ev) return null;
    const { type } = ev; // a loop changes it on the way
    // Not every tool says when a sub-agent starts. Then its first step does.
    const announced = voice === "claude-code" || voice === "codex" || type === "agent_start" || ev.hook === "alive";
    if (ev.agent_id !== "main" && !announced && !this.store.statusOf(ev.session_id, ev.agent_id)) {
      const hello = await this.take(voice, { ...ev, type: "agent_start", hook: undefined, tool: undefined, summary: undefined }, { cwd: raw.cwd, task: raw.task }, res);
      if (hello?.do === "advise") this.keep(this.later, ev.session_id + ":" + ev.agent_id, hello.text);
    }
    const verdict = await this.take(voice, ev, raw, res);
    return verdict ? reply(voice, type, verdict) : voice === "any" && type === "permission" ? { do: "ask" } : null;
  }

  /** The event, with what the store knows about whoever did it. Null when that can't be told. */
  private whoDidWhat(voice: string, raw: any, project: string | undefined): AgentEvent | null {
    if ((voice === "cursor" || voice === "droid") && !raw.agent_id) { // a sub-agent of theirs can have a session of its own
      const lead = this.store.leadOf(raw.session_id);
      if (lead) Object.assign(raw, { agent_id: raw.session_id, session_id: lead }, /^(Stop|SessionEnd)$/.test(raw.hook_event_name) && { hook_event_name: "SubagentStop" });
    }
    if (voice === "cursor" && raw.hook_event_name === "SubagentStop" && !raw.agent_id) { // it says what has finished, not who
      const able = this.store.atWork(raw.session_id).filter((a) => !raw.agent_type || a.agent_type === raw.agent_type), task = clip(raw.task);
      const one = able.find((a) => a.task === task) ?? (able.length === 1 && !(task && able[0].task) ? able[0] : undefined);
      if (!one) return null;
      raw.agent_id = one.agent_id;
    }
    const ev = normalizeHook(raw, voice === "any" ? raw.agent : voice, voice === "any" ? raw.project : project), session = this.store.session(ev.session_id);
    // An agent may move to another folder, or a tool may be run by another; its team stays what and where it was.
    ev.project = session?.project ?? ev.project;
    ev.source = session?.source ?? ev.source;
    return ev;
  }

  private async take(voice: string, ev: AgentEvent, raw: any, res: ServerResponse): Promise<Verdict | null> {
    const { hears, waits, stops } = VOICES[voice], { type } = ev, who = ev.session_id + ":" + ev.agent_id;
    const session = this.store.session(ev.session_id), cwd = typeof raw?.cwd === "string" ? raw.cwd : null, usage: Usage | undefined = voice === "any" ? raw.usage : undefined;
    const isNew = type === "agent_start" || (type === "prompt" && !session);
    if (session && (ev.hook === "alive" || this.beats.has(who))) this.beats.set(who, Date.now());

    // An own agent says what it used, or only that it's still there. Neither is a step worth a line in the history.
    if (ev.hook === "usage" || ev.hook === "alive") {
      if (ev.hook === "usage" && !session) this.save(ev, cwd, voice);
      if (usage) this.used(ev, usage);
      if (ev.hook === "alive") this.store.touch(ev.session_id, ev.agent_id);
      const stop = this.store.session(ev.session_id) ? this.stopFor(ev) : null;
      if (stop && this.store.statusOf(ev.session_id, ev.agent_id) !== "stopped") { this.save(ev, cwd, voice); this.tellLead(ev, whyItEnded(stop.text)); }
      return stop;
    }

    // A new prompt starts a fresh turn: drop any stop left over from the last one. Codex also sends one when the lead
    // gives a sub-agent work; that concerns only the sub-agent.
    if (type === "prompt") {
      const one = ev.agent_id !== "main";
      this.store.clearStop(ev.session_id, one ? ev.agent_id : undefined);
      this.loops.forget(one ? who : ev.session_id + ":");
    }
    if (type === "agent_stop" || type === "agent_start") this.loops.forget(who);
    if (type === "tool_result") this.loops.answered(who, ev.tool, raw.tool_input, raw.tool_response ?? raw.tool_output ?? raw.tool_result);
    if (type === "tool_error") this.loops.failed(who, ev.tool, raw.tool_input);
    if (type === "agent_start") this.news.delete(who);
    if (type === "session_end") {
      this.loops.forget(ev.session_id + ":");
      for (const kept of [this.news, this.later]) for (const k of kept.keys()) if (k.startsWith(ev.session_id + ":")) kept.delete(k);
    }
    if (usage && session) this.used(ev, usage); // first, so a budget that's spent now counts at once

    let verdict = (stops.includes(type) ? this.stopFor(ev) : null) ?? (type === "tool_call" ? this.ownFor(ev, raw) : null) ?? (type === "tool_call" ? this.limitFor(ev, !hears.length) : null);
    if (type === "tool_call" && verdict?.do !== "stop" && verdict?.do !== "deny") verdict = this.loopFor(ev, raw, !hears.length) ?? verdict;
    verdict ??= this.newsFor(voice, ev, raw);
    if (isNew) verdict ??= { do: "advise", text: INTRO };
    const given = this.handoffs.seen(ev, raw);
    if (given?.type) ev.agent_type = given.type;
    this.save(ev, cwd, voice);
    const task = (type === "agent_start" && clip(raw?.task)) || given?.task;
    if (task) this.store.setTask(ev.session_id, given?.agent_id ?? ev.agent_id, task);
    if (usage && !session) this.used(ev, usage);
    if (voice === "codex") this.codex.seen(ev, raw);

    if (!verdict && type === "permission" && this.approvals.open && raw.wait !== 0) verdict = await this.askPermission(ev, raw, res, voice);
    if (!verdict && ev.type === "loop") verdict = await this.askAboutLoop(ev, raw, res, voice);
    if (verdict?.do === "stop") this.tellLead(ev, whyItEnded(verdict.text));

    if (verdict?.do === "advise" && !hears.includes(type)) {
      if (waits) this.keep(this.later, who, verdict.text);
      verdict = null;
    }
    const kept = this.later.get(who);
    if (!kept || (verdict ? verdict.do !== "advise" && verdict.do !== "deny" : !hears.includes(type))) return verdict;
    this.later.delete(who);
    return { do: verdict?.do === "deny" ? "deny" : "advise", text: [...kept, ...(verdict && "text" in verdict ? [verdict.text] : [])].join("\n\n") };
  }

  close(): void {
    clearInterval(this.watch);
    this.codex.close();
  }

  /** Whoever said they were alive and no longer does: their program was closed or crashed, so nobody else will tell us. */
  missing(now = Date.now()): void {
    const slept = now - this.looked > GONE_MS; // this computer did, and they did too
    this.looked = now;
    for (const [who, at] of this.beats) {
      if (slept) this.beats.set(who, now);
      if (slept || now - at < GONE_MS) continue;
      this.beats.delete(who);
      const [session_id, agent_id] = who.split(":"), { source, project, ended } = this.store.session(session_id)!;
      if (ended || !/^(running|waiting)$/.test(this.store.statusOf(session_id, agent_id) ?? "")) continue;
      const isLead = agent_id === "main", tell = (agent_id: string, type: "stop" | "agent_stop" | "session_end") =>
        this.save({ v: 0, ts: now / 1000, source: source ?? "agentreins", project, session_id, agent_id, type, ...(type === "stop" ? {} : { summary: "Its program is gone" }) }, null);
      for (const id of isLead ? this.store.atWork(session_id).map((a) => a.agent_id) : [agent_id]) tell(id, "agent_stop"); // a lead takes its sub-agents along
      if (isLead) { tell(agent_id, "stop"); tell(agent_id, "session_end"); }
    }
  }

  /** Add up cost from a telemetry export, and stop teams that pass their budget. */
  costs(otlp: unknown): void {
    const touched = new Set<string>();
    for (const c of costsFromOtlp(otlp)) if (this.store.addCost(c)) touched.add(c.session_id);
    for (const session_id of touched) this.spent(session_id);
  }

  /** The same from an agent that says itself what it used. */
  private used({ session_id, agent_id }: AgentEvent, { total, ...usage }: Usage): void {
    const cost = { session_id, agent_id, ...usage };
    if (total ? this.store.setUsage(cost) : this.store.addCost(cost)) this.spent(session_id);
  }

  private spent(session_id: string): void {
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

  private repeated(door: string, voice: string, raw: any, body: Buffer): boolean {
    if (door === "any") return false;
    // Cursor and Copilot also run the hooks they find in Claude Code's settings: then one step comes in through both doors.
    const both = voice === "cursor" || voice === "copilot";
    if (!both && raw?.tool_name && !raw.tool_use_id && raw.hook_event_name !== "PermissionRequest") return false; // can't tell two calls apart
    const now = Date.now();
    const key = createHash("sha1").update(both ? JSON.stringify([voice, raw.session_id, raw.agent_id, raw.hook_event_name, raw.tool_use_id, raw.tool_name, raw.tool_input, raw.prompt]) : body).digest("base64");
    for (const [k, { at }] of this.lately) { if (now - at < SAME_EVENT_MS) break; this.lately.delete(k); } // oldest first
    const seen = this.lately.get(key) ?? { at: now, doors: {} }, times = (seen.doors[door] ?? 0) + 1;
    if (this.lately.has(key) && !both) return true;
    seen.doors[door] = times;
    while (this.lately.size >= MAX_LATELY) this.lately.delete(this.lately.keys().next().value!);
    this.lately.set(key, seen);
    return Object.entries(seen.doors).some(([other, n]) => other !== door && n >= times); // two equal calls at one door are two calls
  }

  private save(ev: AgentEvent, cwd: string | null, voice?: string): void {
    ev.id = this.store.record(ev, cwd);
    if (ev.brake) this.saveBrake(ev, ev.brake);
    if (voice && ev.decision === "stop") this.store.markStopped(ev.session_id, ev.agent_id, VOICES[voice].staysOn);
    this.pages.send({ kind: "event", event: ev });
  }

  private saveBrake(ev: AgentEvent, { kind, first }: NonNullable<AgentEvent["brake"]>): void {
    const who = ev.session_id + ":" + ev.agent_id;
    const known = first ? undefined : kind === "loop" ? this.loops.brake(who) : this.store.lastBrake(ev.session_id, ev.agent_id, kind);
    const id = this.store.saveBrake(ev, kind, known);
    if (kind === "loop") this.loops.setBrake(who, id);
  }

  /** A stop from the user, or a team budget that's spent. */
  private stopFor(ev: AgentEvent): Extract<Verdict, { do: "stop" }> | null {
    const budget = this.store.overBudget(ev.session_id);
    if (budget == null && !this.store.stopPending(ev.session_id, ev.agent_id)) return null;
    ev.decision = "stop";
    ev.reason = budget != null ? `agentreins: session budget of ${usd(budget)} reached` : STOPPED;
    return { do: "stop", text: ev.reason };
  }

  /** Keep something about a sub-agent for its lead, who only sees the sub-agent's report and can't check what it says. */
  private tellLead(ev: AgentEvent, text: string): void {
    if (ev.agent_id !== "main") this.keep(this.news, ev.session_id + ":" + ev.agent_id, text);
  }

  private keep(where: Map<string, string[]>, who: string, text: string): void {
    const items = [...(where.get(who) ?? []), text].slice(-MAX_NEWS);
    where.delete(who); // so the map stays ordered by last use
    where.set(who, items);
    if (where.size > MAX_NEWS_AGENTS) where.delete(where.keys().next().value!);
  }

  /** The user's words for an agent, which its lead gets to hear too. */
  private userSaid(ev: AgentEvent, message: string): string {
    this.tellLead(ev, `The user answered this sub-agent while it worked. ${fromUser(message)}`);
    return fromUser(message);
  }

  /** A sub-agent reports back to its lead: add what the lead should know about it. */
  private newsFor(voice: string, ev: AgentEvent, raw: any): Verdict | null {
    if (ev.agent_id !== "main" || !this.news.size) return null;
    const done = ev.type === "tool_result" && raw?.tool_response?.status !== "async_launched";
    const id = done ? raw?.tool_response?.agentId : ev.type === "other" ? /<task-id>\s*([^<\s]+)/.exec(raw?.prompt)?.[1] : undefined;
    // Only Claude Code says whose report this is. For the others: everyone in the team who has ended by now.
    const ended = (key: string) => key.startsWith(ev.session_id + ":") && /^(done|stopped)$/.test(this.store.statusOf(ev.session_id, key.slice(ev.session_id.length + 1)) ?? "");
    const from = voice === "claude-code" || id ? [`${ev.session_id}:${id}`] : /^tool_(result|error)$/.test(ev.type) ? [...this.news.keys()].filter(ended) : [];
    const news = from.flatMap((who) => this.news.get(who) ?? []);
    for (const who of from) this.news.delete(who);
    return news.length ? { do: "advise", text: news.join("\n") } : null;
  }

  /** An agent that uses the office itself, to answer its own question or to lift its own limit. */
  private ownFor(ev: AgentEvent, raw: any): Verdict | null {
    if (!this.isOwn(raw?.tool_input)) return null;
    ev.decision = "deny";
    ev.reason = OWN.reason;
    return { do: "deny", text: OWN.text };
  }

  /** A sub-agent near or past its own limit. */
  private limitFor(ev: AgentEvent, deaf: boolean): Verdict | null {
    const a = this.store.agent(ev.session_id, ev.agent_id, ev.project, ev.ts);
    if (!a?.limits) return null;
    const step = limitStep(a.use, a.limits, a.limit_stage, a.limit_told, ev.ts, a.estimated);
    if (!step || (deaf && step.do === "advise")) return null;
    if (step.stage !== a.limit_stage) this.store.setLimitStage(ev.session_id, ev.agent_id, step.stage, ev.ts);
    ev.decision = step.do;
    ev.reason = step.note;
    ev.brake = { kind: "limit", first: a.limit_stage === LimitTalk.nothing };
    return { do: step.do, text: step.text };
  }

  /** An agent making the same call over and over. The first time it goes too far, the user is asked (null, type "loop"). */
  private loopFor(ev: AgentEvent, raw: any, deaf: boolean): Verdict | null {
    const lead = ev.agent_id === "main" ? undefined : ev.session_id + ":main";
    const times = this.loops.count(ev.session_id + ":" + ev.agent_id, ev.tool, raw?.tool_input, typeof raw?.cwd === "string" ? raw.cwd : undefined, lead);
    const step = loopStep(times, this.loops.max);
    if (!step || (step === "advise" && (deaf || !this.loops.needsAdvice(ev.session_id + ":" + ev.agent_id)))) return null; // no use, and the history shouldn't say it was warned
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

  private stoppedFromAsk(ev: AgentEvent, voice: string): Verdict {
    this.store.markStopped(ev.session_id, ev.agent_id, VOICES[voice].staysOn);
    this.pages.send({ kind: "control", session_id: ev.session_id });
    return { do: "stop", text: STOPPED };
  }

  /** Someone is watching the office: hold the request so they can answer it there. */
  private async askPermission(ev: AgentEvent, raw: any, res: ServerResponse, voice: string): Promise<Verdict | null> {
    const always = alwaysOption(raw);
    const { choice, message } = await this.approvals.ask({ ...this.question(ev, raw, "permission"), always }, res, raw.wait);
    if (choice === "none") return null;
    if (choice === "stop") return this.stoppedFromAsk(ev, voice);
    if (choice === "deny") return { do: "deny", text: message ? this.userSaid(ev, message) : "The user denied this in agentreins." };
    return { do: "allow", always: choice === "always" ? always?.update : undefined };
  }

  private async askAboutLoop(ev: AgentEvent, raw: any, res: ServerResponse, voice: string): Promise<Verdict | null> {
    const times = this.loops.max;
    const { choice, message } = await this.approvals.ask({ ...this.question(ev, raw, "loop"), times }, res, raw.wait);
    if (choice === "stop") return this.stoppedFromAsk(ev, voice);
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

/** The tool's own "always allow" suggestion for this request, if it offers one. */
function alwaysOption(raw: any): Question["always"] {
  if (raw?.always) return { label: String(raw.always).slice(0, 200), update: true };
  const s = Array.isArray(raw?.permission_suggestions)
    ? raw.permission_suggestions.find((p: any) => p?.type === "addRules" && p?.behavior === "allow" && Array.isArray(p.rules))
    : undefined;
  if (!s) return undefined;
  const label = s.rules.map((r: any) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName))).join(", ");
  return { label, update: s };
}
