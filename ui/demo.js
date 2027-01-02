// A made-up office that runs only in this page, so you can look around before connecting a project.
// It answers the same calls as the real server (see request()) and touches nothing on your machine.
import { emptyState, applyEvent, toDetail } from "./timeline/replay.js";
import { LIMITS, limitShare } from "./lib/labels.js";
import { TOOLS } from "./lib/tools.js";

const SHOP = "demo-shop", API = "demo-api";
const CHECKOUT = "7f3a91c2-demo", SPEED = "b0b52e10-demo", COUPONS = "c4de77aa-demo", UPGRADE = "d1ce0042-demo";
/** What each team runs in: tools from others, one of them with a model on your own computer, and an agent of your own. */
const RUNS = { [CHECKOUT]: "claude-code", [SPEED]: "opencode", [COUPONS]: "support-bot", [UPGRADE]: "codex" };
const MODELS = { "claude-code": ["Opus (demo)", "Sonnet (demo)"], opencode: ["Local model (demo)"], codex: ["GPT (demo)"] };
const isEstimated = (session_id) => RUNS[session_id] === "codex";

/** What each kind of agent keeps doing, in a loop: [tool, summary, seconds]. */
const WORK = {
  main: [["Agent", "Review the webhook handler", 6], ["Read", "src/checkout/session.ts", 5], ["Bash", "git diff --stat", 4], ["TodoWrite", "", 3]],
  Explore: [["Grep", "createPaymentIntent", 5], ["Read", "src/cart/total.ts", 7], ["Glob", "src/**/*.price.ts", 4], ["Read", "src/checkout/address.ts", 6]],
  Plan: [["Read", "docs/checkout.md", 8], ["TodoWrite", "", 5], ["Read", "src/checkout/session.ts", 7]],
  "general-purpose": [["Edit", "src/checkout/stripe.ts", 9], ["Read", "src/checkout/types.ts", 5], ["Write", "src/checkout/webhook.ts", 11], ["Bash", "npx tsc --noEmit", 7]],
  "test-runner": [["Bash", "npm test -- checkout", 13], ["Read", "test/checkout.test.ts", 5], ["Edit", "test/checkout.test.ts", 8], ["Bash", "npm test -- webhook", 11]],
  "web-reader": [["WebFetch", "https://web.dev/articles/lcp", 8], ["WebSearch", "largest contentful paint image priority", 6], ["Read", "app/product/page.tsx", 6]],
};
/** Work for the next sub-agent of each team: [type, task]. They take turns, so somebody is always arriving or finishing. */
const TASKS = {
  [CHECKOUT]: [["general-purpose", "Handle declined cards"], ["Explore", "Find every price format"], ["test-runner", "Test refunds end to end"], ["general-purpose", "Send the order email"], ["web-reader", "Read up on Stripe webhooks"], ["general-purpose", "Save the shipping address"], ["Plan", "Plan the refund flow"]],
  [SPEED]: [["Explore", "Find the largest images"], ["general-purpose", "Load images only when seen"], ["web-reader", "Compare image formats"], ["test-runner", "Measure the page again"]],
  [UPGRADE]: [["general-purpose", "Replace the old crypto calls"], ["test-runner", "Run the tests on Node 24"], ["Explore", "Look for old APIs"]],
};
const ASKS = [
  { tool: "Bash", detail: "npm install stripe @stripe/stripe-js", always: "Bash(npm install:*)" },
  { tool: "Bash", detail: "rm -rf dist && npm run build && git push origin checkout" },
  { tool: "Edit", detail: ".env.local" },
  { tool: "WebFetch", detail: "https://docs.stripe.com/webhooks", always: "WebFetch(domain:docs.stripe.com)" },
];
/** Steps until these finish. The others stay: one is about to reach its limit, and the leads are never done. */
const LAST_STEPS = { a11ce001: 1, f1f10006: 3, d00d0004: 5, e44e0005: 6, aaaa0007: 3 };
/** Real work takes longer. Here a step takes this much of the time written above, so there's always something to see. */
const TEMPO = 0.62;
const LOOP = { kind: "loop", tool: "Bash", detail: "npm test -- checkout", times: 8 };
const NO_LIMITS = { usd: null, minutes: null, calls: null };
/** The demo office is made-up and offline; it uses its own value. The real server serves the same number in /api/project. */
const DEMO_QUIET_AFTER = 600;
const now = () => Date.now() / 1000;

export class DemoOffice {
  constructor(onChange) {
    this.onChange = onChange;
    this.events = []; // oldest first
    this.state = emptyState();
    this.pending = [];
    this.brakes = []; // newest first, as the server sends them
    this.workers = new Map(); // key -> { next, step, asking }
    this.nextId = 1;
    this.asked = 0;
    this.hired = 0;
    this.limits = { [SHOP]: { usd: 1.5, minutes: 45, calls: null }, [API]: NO_LIMITS };
    this.seed();
    this.timer = setInterval(() => this.tick(), 700);
  }
  close() { clearInterval(this.timer); }

  emit(ts, project, session_id, agent_id, agent_type, type, more = {}) {
    const ev = { id: this.nextId++, ts, source: RUNS[session_id], project, session_id, agent_id, agent_type, type, ...more };
    this.events.push(ev);
    if (this.events.length > 3000) this.events.splice(0, 500);
    applyEvent(this.state, ev);
    return ev;
  }
  /** A brake stepped in with event `ev`. The same one going further only changes its last row. */
  brake(ev, kind) {
    const step = ev.decision ?? "ask", b = this.brakes.find((x) => x.session_id === ev.session_id && x.agent_id === ev.agent_id && x.kind === kind && x.step === "advise" && step !== "advise");
    const now = { step, tool: ev.tool, summary: ev.summary, reason: ev.reason };
    if (b) return Object.assign(b, now);
    this.brakes.unshift({ id: ev.id, ts: ev.ts, project: ev.project, session_id: ev.session_id, agent_id: ev.agent_id, agent_type: ev.agent_type, kind, mark: null, ...now });
    return this.brakes[0];
  }
  agent(session_id, agent_id) { return this.state.get(session_id)?.agents.get(agent_id); }

  /** The agent with its limits and how much of them it has used, as the server sends it. */
  withLimits(project, a) {
    a = { ...a, estimated: isEstimated(a.session_id) };
    if (a.agent_id === "main") return { ...a, limits: null };
    const own = a.own ?? NO_LIMITS, all = this.limits[project];
    const until = a.status === "running" || a.status === "waiting" ? now() : a.status === "quiet" ? a.last_seen + DEMO_QUIET_AFTER : a.last_seen;
    return {
      ...a, limit_usd: own.usd, limit_minutes: own.minutes, limit_calls: own.calls,
      limits: Object.fromEntries(LIMITS.map(({ key }) => [key, own[key] ?? all[key]])),
      use: { usd: a.cost_usd, minutes: (until - a.started) / 60, calls: a.tool_calls },
    };
  }

  spend(session_id, agent_id, scale = 1) {
    const a = this.agent(session_id, agent_id), s = this.state.get(session_id).session;
    const out = Math.round((300 + Math.random() * 900) * scale), inp = Math.round((900 + Math.random() * 2500) * scale);
    const [lead, sub = lead] = MODELS[s.source] ?? ["Its own (demo)"], usd = /^Local/.test(lead) ? 0 : (out * 15 + inp * 3) / 1e6 * 0.3;
    a.model ??= agent_id === "main" ? lead : sub;
    a.output_tokens += out; a.input_tokens += inp; a.cache_read_tokens += inp * 9; a.cost_usd += usd; s.cost_usd += usd;
  }

  /** Twelve minutes of history, so there is something to replay from the first second. */
  seed() {
    const t0 = now() - 12 * 60;
    const crew = [
      [SHOP, COUPONS, "main", null, 0, "Explain how the coupon rules work", 95],
      [SHOP, CHECKOUT, "main", null, 60, "Add Stripe checkout and cover it with tests"],
      [SHOP, CHECKOUT, "a11ce001", "Explore", 85, "Map the cart code"],
      [SHOP, CHECKOUT, "9a1e0008", "web-reader", 65, "Read the Stripe docs", 40, true], // its finish got lost: no news
      [SHOP, CHECKOUT, "b0b00002", "Plan", 98, "Plan the payment steps", 330],
      [SHOP, CHECKOUT, "c0de0003", "general-purpose", 190, "Build the Stripe checkout page"],
      [SHOP, CHECKOUT, "d00d0004", "general-purpose", 240, "Write the webhook handler"],
      [SHOP, CHECKOUT, "e44e0005", "test-runner", 330, "Cover checkout with tests"],
      [SHOP, SPEED, "main", null, 300, "Find out why the product page is slow on mobile"],
      [SHOP, SPEED, "f1f10006", "web-reader", 325, "Find out what slows the first screen"],
      [API, UPGRADE, "main", null, 380, "Upgrade to Node 24 and fix what breaks"],
      [API, UPGRADE, "aaaa0007", "Explore", 400, "List what Node 24 removes"],
    ];
    const past = [];
    for (const [project, sid, aid, type, start, task, lasts, lost] of crew) {
      let t = t0 + start, i = 0;
      const end = lasts ? t + lasts : now() - 1 - Math.random() * 3;
      const work = WORK[type ?? "main"];
      const add = (ts, kind, more) => past.push([ts, project, sid, aid, type, kind, more]);
      if (aid === "main") add(t, "prompt", { summary: task }); else add(t, "agent_start", {});
      t += 2 + Math.random() * 4;
      while (t < end) {
        const [tool, summary, sec] = work[i++ % work.length];
        const d = sec * (0.7 + Math.random() * 0.8);
        add(t, "tool_call", { tool, summary });
        if (t + d < end) add(t + d, type === "test-runner" && i === 3 ? "tool_error" : "tool_result", { tool, summary });
        t += d + 1 + Math.random() * 4;
      }
      if (lost) continue;
      if (lasts) add(end, aid === "main" ? "stop" : "agent_stop", {});
      else this.workers.set(sid + ":" + aid, { project, sid, aid, type, step: i, next: now() + 1 + Math.random() * 5, busy: true, left: LAST_STEPS[aid] });
    }
    // one earlier question, already answered
    past.push([t0 + 455, SHOP, CHECKOUT, "c0de0003", "general-purpose", "permission", { tool: "Bash", summary: "npx prisma migrate dev" }]);
    past.push([t0 + 474, SHOP, CHECKOUT, "c0de0003", "general-purpose", "approval", { tool: "Bash", summary: "npx prisma migrate dev", decision: "allow" }]);
    // and one earlier brake, already judged
    past.push([t0 + 512, SHOP, CHECKOUT, "a11ce001", "Explore", "tool_call", { tool: "Grep", summary: "createPaymentIntent", decision: "advise", reason: "Same call 4 times" }]);
    past.sort((a, b) => a[0] - b[0]);
    for (const [ts, p, sid, aid, type, kind, more] of past) {
      const ev = this.emit(ts, p, sid, aid, type, kind, more);
      if (ev.decision === "advise") this.brake(ev, "loop").mark = "right";
      if (kind === "tool_call") this.spend(sid, aid, aid === "main" ? 1.6 : 1);
    }
    for (const [, sid, aid, , , task] of crew) if (aid !== "main") this.agent(sid, aid).task = task;
    this.state.get(CHECKOUT).session.budget_usd = 5;
    // one agent close to its limit, and one going in circles
    const close = this.agent(CHECKOUT, "c0de0003");
    close.own = { ...NO_LIMITS, calls: Math.ceil(close.tool_calls / 0.84) };
    this.ask(this.workers.get(CHECKOUT + ":e44e0005"), LOOP);
  }

  /** A sub-agent reports back. A while later its lead hands the next task to a new one. */
  finish(key, w) {
    this.emit(now(), w.project, w.sid, w.aid, w.type, "agent_stop");
    this.workers.delete(key);
    const { agents } = this.state.get(w.sid), old = [...agents.values()].filter((a) => a.status === "done");
    for (const a of old.slice(0, Math.max(0, old.length - 24))) agents.delete(a.agent_id); // a demo left open all day stays small
    setTimeout(() => { this.hire(w); this.onChange(); }, 2500 + Math.random() * 3500);
  }
  hire({ project, sid }) {
    const { session: s } = this.state.get(sid), lead = this.workers.get(sid + ":main");
    if (s.stop_requested || !lead || (s.budget_usd != null && s.cost_usd >= s.budget_usd)) return;
    const tasks = TASKS[sid], n = this.hired++, [type, task] = tasks[n % tasks.length], aid = (0x5eed0000 + n).toString(16);
    this.emit(now(), project, sid, "main", null, "tool_call", { tool: "Agent", summary: task });
    this.emit(now(), project, sid, aid, type, "agent_start");
    const a = this.agent(sid, aid), left = 4 + Math.floor(Math.random() * 4);
    a.task = task;
    if (n % 3 === 1) a.own = { ...NO_LIMITS, calls: left + 1 }; // a tight limit: this one is worth a look before it finishes
    this.workers.set(sid + ":" + aid, { project, sid, aid, type, step: n, next: now() + 2, busy: false, left });
  }

  ask(w, q = ASKS[this.asked++ % ASKS.length]) {
    const t = now(), kind = q.kind ?? "permission";
    w.asking = true;
    const ev = this.emit(t, w.project, w.sid, w.aid, w.type, kind, { tool: q.tool, summary: q.detail, reason: q.times ? `Same call ${q.times} times` : undefined });
    if (kind === "loop") this.brake(ev, "loop");
    this.pending.push({ kind, times: q.times, id: "demo-" + this.nextId, session_id: w.sid, agent_id: w.aid, agent_type: w.type, project: w.project, tool: q.tool, detail: q.detail, always: q.always ? { label: q.always } : undefined, created: t, expires: t + 90 });
  }

  settle(p, type, more) {
    this.pending = this.pending.filter((x) => x !== p);
    const w = this.workers.get(p.session_id + ":" + p.agent_id);
    if (w) { w.asking = false; w.busy = true; w.next = now() + 4; }
    this.emit(now(), p.project, p.session_id, p.agent_id, p.agent_type, type, { tool: p.tool, summary: p.detail, ...more });
  }

  tick() {
    const t = now();
    let changed = false;
    for (const p of [...this.pending]) if (t > p.expires) { this.settle(p, "approval", p.kind === "loop" ? { decision: "deny", reason: "Nobody answered, so it was told to try something else" } : { decision: "allow", reason: "Answered in the terminal" }); changed = true; }
    for (const [key, w] of this.workers) {
      if (t < w.next || w.asking) continue;
      const { session: s, agents } = this.state.get(w.sid), a = agents.get(w.aid);
      changed = true;
      const over = !isEstimated(w.sid) && s.budget_usd != null && s.cost_usd >= s.budget_usd, share = limitShare(this.withLimits(w.project, a)) ?? 0;
      if (s.stop_requested || a.stop_requested || over || (share >= 1 && !w.busy)) {
        const reason = s.stop_requested || a.stop_requested ? "Stopped from agentreins" : over ? "Budget reached" : "Reached its limit";
        const ev = this.emit(t, w.project, w.sid, w.aid, w.type, "tool_call", { decision: "stop", reason });
        if (!s.stop_requested && !a.stop_requested) this.brake(ev, over ? "budget" : "limit");
        if (share >= 1) { a.own = { usd: 0, minutes: 0, calls: 0 }; w.told = false; } // when it comes back, it may carry on
        a.stop_requested = 0;
        this.workers.delete(key);
        if (![...this.workers.values()].some((o) => o.sid === w.sid)) s.stop_requested = 0;
        // the demo keeps going: they come back after a while
        setTimeout(() => {
          if (s.budget_usd != null && s.cost_usd >= s.budget_usd) return;
          this.emit(now(), w.project, w.sid, w.aid, w.type, w.aid === "main" ? "prompt" : "agent_start", w.aid === "main" ? { summary: "Carry on where you left off" } : {});
          this.workers.set(key, { ...w, next: now() + 3, asking: false, busy: false });
          this.onChange();
        }, 25000);
        continue;
      }
      const work = WORK[w.type ?? "main"], [tool, summary, sec] = work[w.step % work.length];
      if (w.busy) { // finish the step, think for a moment
        this.emit(t, w.project, w.sid, w.aid, w.type, "tool_result", { tool: a.last_tool ?? tool, summary: a.last_summary ?? summary });
        w.busy = false;
        w.next = t + (1 + Math.random() * 3) * TEMPO;
        if (w.left != null && --w.left <= 0) this.finish(key, w);
      } else if (w.aid !== "main" && this.pending.length === 0 && Math.random() < 0.09) {
        this.ask(w);
      } else {
        const warn = share >= 0.8 && !w.told;
        if (warn) w.told = true;
        const ev = this.emit(t, w.project, w.sid, w.aid, w.type, "tool_call", { tool, summary, ...(warn ? { decision: "advise", reason: `Told to wrap up: ${Math.floor(share * 100)}% of its limit used` } : {}) });
        if (warn) this.brake(ev, "limit");
        this.spend(w.sid, w.aid, 0.5);
        w.step++;
        w.busy = true;
        w.next = t + sec * (0.7 + Math.random() * 0.8) * TEMPO;
      }
    }
    if (changed) this.onChange();
  }

  /** The server's API, answered from memory. */
  async request(path, body) {
    const url = new URL(path, "http://demo"), q = url.searchParams;
    const all = toDetail(this.state, now(), [], DEMO_QUIET_AFTER);
    if (url.pathname === "/api/projects") {
      return [SHOP, API].map((project) => {
        const mine = all.sessions.filter((s) => s.project === project), agents = mine.filter((s) => !s.ended).flatMap((s) => s.agents);
        return { project, sessions: mine.length, running_agents: agents.filter((a) => a.status === "running").length, waiting_agents: agents.filter((a) => a.status === "waiting").length, cost_usd: mine.reduce((n, s) => n + s.cost_usd, 0) };
      });
    }
    if (url.pathname === "/api/approvals") return structuredClone(this.pending);
    if (url.pathname === "/api/project") {
      const name = q.get("name"), events = this.events.filter((e) => e.project === name).slice(-Number(q.get("events") ?? 300)).reverse();
      const sessions = all.sessions.filter((s) => s.project === name).map((s) => ({ ...s, estimated: isEstimated(s.session_id), agents: s.agents.map((a) => this.withLimits(name, a)) }));
      const brakes = this.brakes.filter((b) => b.project === name);
      return structuredClone({ ...all, events, sessions, limits: this.limits[name], brakes, brakes_total: brakes.length, brakes_unmarked: brakes.filter((b) => !b.mark).length, approvals: this.pending.filter((p) => p.project === name), quiet_after: DEMO_QUIET_AFTER });
    }
    if (url.pathname === "/api/tools") {
      const project = q.get("project") ?? SHOP, heard = Object.fromEntries(all.sessions.filter((s) => s.project === project).map((s) => [s.source, s.last_seen]));
      const tools = Object.entries(TOOLS).map(([id, [name]]) => ({ id, name, command: id, tried: true, found: /^(claude|codex|open|hermes)/.test(id), everywhere: id === "hermes", connected: heard[id] ? "yes" : "no", file: "", off: false }));
      return { now: now(), dir: "~/" + project, project, tools, heard };
    }
    if (url.pathname === "/api/connect") throw new Error("This is the demo office, so nothing gets connected. Leave the demo to connect your own agents.");
    if (url.pathname === "/api/agents" && !body) {
      return { project: [{ name: "test-runner", description: "Runs the tests and fixes failures. Use after code changes.", tools: "Read, Edit, Bash", scope: "project" }], personal: [{ name: "web-reader", description: "Reads documentation and articles, then reports back.", tools: "WebFetch, WebSearch", model: "haiku", scope: "personal" }], tools: ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "WebFetch", "WebSearch", "TodoWrite"], models: ["inherit", "sonnet", "opus", "haiku", "fable"], projectDir: null };
    }
    if (url.pathname === "/api/agents") throw new Error("This is the demo office, so nobody can be hired here. Connect a project first.");
    if (url.pathname === "/api/mark") {
      this.brakes.find((b) => b.id === body.id).mark = body.mark;
      this.onChange();
      return { ok: true };
    }
    const entry = this.state.get(body?.session_id);
    if (url.pathname === "/api/decide") {
      const p = this.pending.find((x) => x.id === body.id);
      if (!p) throw new Error("that request was already answered or has expired");
      const yes = body.choice !== "deny";
      this.settle(p, "approval", { decision: yes ? "allow" : "deny", reason: body.choice === "always" ? "Always allow " + p.always?.label : body.choice === "terminal" ? "Answered in the terminal" : body.message || undefined });
    } else if (url.pathname === "/api/stop") {
      if (body.agent_id) entry.agents.get(body.agent_id).stop_requested = 1; else entry.session.stop_requested = 1;
      for (const p of [...this.pending]) if (p.session_id === body.session_id && (!body.agent_id || p.agent_id === body.agent_id)) this.settle(p, "approval", { decision: "deny", reason: "Stopped from agentreins" });
    } else if (url.pathname === "/api/unstop") {
      if (body.agent_id) entry.agents.get(body.agent_id).stop_requested = 0; else entry.session.stop_requested = 0;
    } else if (url.pathname === "/api/limits") {
      const l = { usd: body.usd ?? null, minutes: body.minutes ?? null, calls: body.calls ?? null };
      if (body.agent_id) entry.agents.get(body.agent_id).own = l; else this.limits[body.project] = l;
    } else if (url.pathname === "/api/budget") {
      entry.session.budget_usd = body.usd;
    } else if (url.pathname === "/api/dismiss") {
      entry.agents.get(body.agent_id).status = "running";
    }
    this.onChange();
    return { ok: true };
  }
}
