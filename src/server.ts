import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { extname } from "node:path";
import { randomUUID } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { Store } from "./store.js";
import { listAgents, hireAgent } from "./agents.js";
import { costsFromOtlp, normalizeClaude, type AgentEvent } from "./normalize.js";
import { decodeOtlpLogs } from "./otlp-proto.js";

const MAX_BODY = 5 * 1024 * 1024;
const STOP_REASON = "Stopped from agentreins";

/** Dollars with enough decimals that small amounts don't show as $0.00 (same rule as the page). */
const usd = (n: number) => "$" + n.toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4);

export type ServerOptions = {
  port: number; host: string; dbPath: string; defaultBudget: number | null;
  /** Seconds a permission request waits for an answer in the office before Claude Code asks in the terminal. 0 = never wait. */
  approveWait: number;
};

/** A permission request held open while the user decides in the office. Kept in memory only. */
type Pending = {
  id: string; session_id: string; agent_id: string; agent_type?: string; project: string;
  tool?: string; detail: string; always?: { label: string; update: object };
  created: number; expires: number; answer: (body: object | null) => void;
};

/** What the user is being asked to allow, in full (not clipped like the stored summary). */
function requestDetail(raw: any): string {
  const input = raw?.tool_input;
  if (!input || typeof input !== "object") return "";
  const main = input.command ?? input.file_path ?? input.url ?? input.query ?? input.pattern;
  const text = typeof main === "string" ? main : JSON.stringify(input);
  return text.length > 2000 ? text.slice(0, 1999) + "…" : text;
}

/** Claude Code's own "always allow" suggestion for this request, if it offers one. */
function alwaysOption(raw: any): Pending["always"] {
  const s = Array.isArray(raw?.permission_suggestions)
    ? raw.permission_suggestions.find((p: any) => p?.type === "addRules" && p?.behavior === "allow" && Array.isArray(p.rules))
    : undefined;
  if (!s) return undefined;
  const label = s.rules.map((r: any) => (r.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r.toolName))).join(", ");
  return { label, update: s };
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

/** Load the web page's files once at startup; only these exact names are ever served. */
function loadUi(): Map<string, { type: string; body: Buffer }> {
  const dir = new URL("../ui/", import.meta.url);
  const files = new Map<string, { type: string; body: Buffer }>();
  for (const name of readdirSync(dir)) {
    const type = TYPES[extname(name)];
    if (type) files.set("/" + name, { type, body: readFileSync(new URL(name, dir)) });
  }
  files.set("/", files.get("/index.html")!);
  return files;
}

export function startServer(opts: ServerOptions) {
  const store = new Store(opts.dbPath, { defaultBudget: opts.defaultBudget });
  const clients = new Set<ServerResponse>();
  const ui = loadUi();
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, `[::1]:${opts.port}`]);
  let warnedFormat = false;
  const pending = new Map<string, Pending>();

  function publicPending(p: Pending) {
    const { answer, ...rest } = p;
    void answer;
    return { ...rest, always: p.always ? { label: p.always.label } : undefined };
  }

  /** Answer a held permission request and record what the user chose. */
  function settle(p: Pending, choice: "allow" | "always" | "deny" | "terminal" | "stop", message?: string) {
    pending.delete(p.id);
    let body: object | null = null;
    if (choice === "allow" || choice === "always") {
      body = { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "allow", ...(choice === "always" && p.always ? { updatedPermissions: [p.always.update] } : {}) } } };
    } else if (choice === "deny" || choice === "stop") {
      const msg = choice === "stop" ? `${STOP_REASON}.` : message?.trim() || "The user denied this in agentreins.";
      body = { hookSpecificOutput: { hookEventName: "PermissionRequest", decision: { behavior: "deny", message: msg, ...(choice === "stop" ? { interrupt: true } : {}) } } };
    }
    p.answer(body);
    if (choice !== "terminal") {
      const ev: AgentEvent = {
        v: 0, ts: Date.now() / 1000, source: "agentreins", project: p.project, session_id: p.session_id, agent_id: p.agent_id,
        agent_type: p.agent_type, type: "approval", tool: p.tool, summary: p.detail.slice(0, 200),
        decision: choice === "allow" || choice === "always" ? "allow" : "deny",
        reason: choice === "always" ? `Always allow ${p.always?.label ?? ""}`.trim() : choice === "stop" ? STOP_REASON : message?.trim() || undefined,
      };
      ev.id = store.record(ev, null);
      broadcast({ kind: "event", event: ev });
    }
    broadcast({ kind: "approval" });
  }

  function broadcast(msg: object) {
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const c of clients) c.write(line);
  }

  function stopResponse(reason: string, isToolCall: boolean): object {
    const base = { continue: false, stopReason: reason };
    if (!isToolCall) return base;
    return {
      ...base,
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        permissionDecision: "deny",
        permissionDecisionReason: `${reason}. Do not retry; the user asked this agent to stop.`,
      },
    };
  }

  /** Decide what to tell Claude Code, record the event, and return the hook response body (or null for none). */
  function handleClaudeHook(raw: any, project: string | undefined, res: ServerResponse): object | null | Promise<object | null> {
    const ev = normalizeClaude(raw, project);

    // A new prompt from the user starts a fresh turn: drop any stop left over from the last one.
    if (ev.type === "prompt") store.clearStop(ev.session_id);

    let response: object | null = null;
    const stoppable = ["tool_call", "tool_result", "tool_error", "agent_start", "permission"].includes(ev.type);
    if (stoppable) {
      const budget = store.overBudget(ev.session_id);
      const reason = budget != null ? `agentreins: session budget of ${usd(budget)} reached` : STOP_REASON;
      if (budget != null || store.stopPending(ev.session_id, ev.agent_id)) {
        ev.decision = "stop";
        ev.reason = reason;
        response = stopResponse(reason, ev.type === "tool_call");
      }
    }

    ev.id = store.record(ev, typeof raw?.cwd === "string" ? raw.cwd : null);
    if (ev.decision === "stop") store.markStopped(ev.session_id, ev.agent_id);
    broadcast({ kind: "event", event: ev satisfies AgentEvent });

    // Someone is watching the office: hold the permission request so they can answer it there.
    if (ev.type === "permission" && !response && opts.approveWait > 0 && clients.size > 0) {
      return new Promise((resolve) => {
        const now = Date.now() / 1000;
        const p: Pending = {
          id: randomUUID(), session_id: ev.session_id, agent_id: ev.agent_id, agent_type: ev.agent_type, project: ev.project,
          tool: ev.tool, detail: requestDetail(raw), always: alwaysOption(raw), created: now, expires: now + opts.approveWait,
          answer: (body) => { clearTimeout(timer); resolve(body); },
        };
        // No answer in time: hand the question back to Claude Code's own prompt.
        const timer = setTimeout(() => pending.has(p.id) && settle(p, "terminal"), opts.approveWait * 1000);
        // Claude Code stopped waiting (its hook timeout, or the session ended): drop the request.
        res.on("close", () => {
          if (!res.writableEnded && pending.delete(p.id)) { clearTimeout(timer); broadcast({ kind: "approval" }); }
        });
        pending.set(p.id, p);
        broadcast({ kind: "approval" });
      });
    }
    return response;
  }

  /** Add up cost from a telemetry export, and stop sessions that pass their budget. */
  function handleOtlpLogs(body: any) {
    const touched = new Set<string>();
    for (const c of costsFromOtlp(body)) if (store.addCost(c)) touched.add(c.session_id);
    for (const session_id of touched) {
      const s = store.session(session_id)!;
      if (s.budget_usd != null && s.cost_usd >= s.budget_usd && !s.stop_requested) {
        store.requestStop(session_id);
        const ev: AgentEvent = {
          v: 0, ts: Date.now() / 1000, source: "agentreins", project: s.project, session_id, agent_id: "main",
          type: "budget", decision: "stop", reason: `Budget of ${usd(s.budget_usd)} reached (${usd(s.cost_usd)} spent)`,
        };
        ev.id = store.record(ev, null);
        broadcast({ kind: "event", event: ev });
      }
      broadcast({ kind: "cost", session_id });
    }
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");

    // Only answer requests addressed to this machine by name, which blocks DNS-rebinding pages.
    if (!allowedHosts.has(req.headers.host ?? "")) return send(res, 403, "forbidden host");

    try {
      if (req.method === "POST" && url.pathname === "/hooks/claude") {
        let body: object | null = null;
        try {
          body = await handleClaudeHook(await readJson(req), url.searchParams.get("project") ?? undefined, res);
        } catch (err) {
          console.error("agentreins: bad hook input:", (err as Error).message); // never block Claude on bad input
        }
        if (body) return sendJson(res, 200, body);
        res.writeHead(200).end(); // empty body = no decision
        return;
      }

      if (req.method === "POST" && url.pathname === "/v1/logs") {
        // OTLP over HTTP: http/json or http/protobuf, either one optionally gzipped. Reply in the same format.
        const type = String(req.headers["content-type"]);
        const protobuf = type.startsWith("application/x-protobuf");
        const reply = () => (protobuf ? res.writeHead(200, { "content-type": "application/x-protobuf" }).end() : sendJson(res, 200, {}));
        if (!protobuf && !type.startsWith("application/json")) {
          if (!warnedFormat) console.warn(`agentreins: ignoring telemetry sent as ${type}; use http/json or http/protobuf.`);
          warnedFormat = true;
          req.resume();
          return reply();
        }
        try {
          let body = await readBody(req);
          if (req.headers["content-encoding"] === "gzip") body = gunzipSync(body, { maxOutputLength: MAX_BODY });
          handleOtlpLogs(protobuf ? decodeOtlpLogs(body) : JSON.parse(body.toString("utf8") || "{}"));
        } catch (err) {
          console.error("agentreins: bad telemetry:", (err as Error).message);
        }
        return reply();
      }

      if (req.method === "GET" && ui.has(url.pathname)) {
        const f = ui.get(url.pathname)!;
        res.writeHead(200, { "content-type": f.type, "cache-control": "no-store" }).end(f.body);
        return;
      }

      if (req.method === "GET" && url.pathname === "/stream") {
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": connected\n\n");
        clients.add(res);
        const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
        req.on("close", () => {
          clearInterval(ping);
          clients.delete(res);
        });
        return;
      }

      if (req.method === "GET" && url.pathname === "/api/projects") return sendJson(res, 200, store.projects());

      if (req.method === "GET" && url.pathname === "/api/project") {
        const name = url.searchParams.get("name");
        if (!name) return send(res, 400, "missing name");
        const approvals = [...pending.values()].filter((p) => p.project === name).map(publicPending);
        return sendJson(res, 200, { now: Date.now() / 1000, approvals, ...store.project(name) });
      }

      if (req.method === "GET" && url.pathname === "/api/agents") {
        const name = url.searchParams.get("project");
        if (!name) return send(res, 400, "missing project");
        return sendJson(res, 200, listAgents(store.projectDir(name)));
      }

      if (req.method === "POST" && url.pathname.startsWith("/api/")) {
        // JSON-only plus an Origin check: a plain web form or another site can't trigger these.
        if (!String(req.headers["content-type"]).startsWith("application/json")) return send(res, 415, "json only");
        const origin = req.headers.origin;
        if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ""))) return send(res, 403, "forbidden origin");
        const body = (await readJson(req)) as { session_id?: unknown; agent_id?: unknown; usd?: unknown; id?: unknown; choice?: unknown; message?: unknown; project?: unknown };

        if (url.pathname === "/api/decide") {
          const p = typeof body.id === "string" ? pending.get(body.id) : undefined;
          if (!p) return send(res, 404, "that request was already answered or has expired");
          const choice = body.choice;
          if (choice !== "allow" && choice !== "always" && choice !== "deny" && choice !== "terminal") return send(res, 400, "bad choice");
          if (choice === "always" && !p.always) return send(res, 400, "no always-allow option for this request");
          settle(p, choice, typeof body.message === "string" ? body.message.slice(0, 500) : undefined);
          return sendJson(res, 200, { ok: true });
        }

        if (url.pathname === "/api/agents") {
          if (typeof body.project !== "string") return send(res, 400, "missing project");
          const result = hireAgent(store.projectDir(body.project), body);
          if (!result.ok) return send(res, result.status, result.error);
          broadcast({ kind: "agents" });
          return sendJson(res, 200, result);
        }

        if (typeof body.session_id !== "string") return send(res, 400, "missing session_id");
        const session_id = body.session_id;
        const agent = typeof body.agent_id === "string" ? body.agent_id : undefined;

        if (url.pathname === "/api/stop") {
          if (!store.requestStop(session_id, agent)) return send(res, 404, "unknown session or agent");
          for (const p of [...pending.values()]) if (p.session_id === session_id && (!agent || p.agent_id === agent)) settle(p, "stop");
        } else if (url.pathname === "/api/dismiss") {
          if (!agent || !store.dismissWaiting(session_id, agent)) return send(res, 404, "nothing waiting there");
        } else if (url.pathname === "/api/unstop") {
          store.clearStop(session_id, agent);
        } else if (url.pathname === "/api/budget") {
          const usd = body.usd === null ? null : Number(body.usd);
          if (usd !== null && (!Number.isFinite(usd) || usd < 0)) return send(res, 400, "usd must be a number >= 0 or null");
          if (!store.setBudget(session_id, usd)) return send(res, 404, "unknown session");
          // Raising the budget above what's spent lifts a budget stop.
          const s = store.session(session_id)!;
          if (usd === null || s.cost_usd < usd) store.clearStop(session_id);
        } else {
          return send(res, 404, "not found");
        }
        broadcast({ kind: "control", session_id });
        return sendJson(res, 200, { ok: true });
      }

      send(res, 404, "not found");
    } catch (err) {
      console.error("agentreins:", err);
      if (!res.headersSent) send(res, 500, "error");
    }
  });

  server.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EADDRINUSE") {
      console.error(`agentreins: port ${opts.port} is busy. Is agentreins already running? Try --port.`);
      process.exit(1);
    }
    throw err;
  });

  server.listen(opts.port, opts.host, () => {
    console.log(`agentreins running on http://127.0.0.1:${opts.port}`);
    console.log(`history: ${opts.dbPath}`);
    if (opts.defaultBudget != null) console.log(`default budget per session: $${opts.defaultBudget}`);
  });

  const shutdown = () => {
    for (const c of clients) c.end();
    server.close();
    store.close();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  return server;
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) return void chunks.push(chunk);
      // Too big: stop keeping it, but drain the rest so the kept-alive connection stays usable.
      req.off("data", onData).resume();
      reject(new Error("body too large"));
    };
    req.on("data", onData).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
  });
}

async function readJson(req: IncomingMessage): Promise<any> {
  return JSON.parse((await readBody(req)).toString("utf8") || "{}");
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

function send(res: ServerResponse, status: number, text: string) {
  res.writeHead(status, { "content-type": "text/plain" }).end(text);
}
