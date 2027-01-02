// The office's web server: which address does what. The work itself is in hooks/ and store.ts.
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { readFileSync, readdirSync } from "node:fs";
import { basename, extname } from "node:path";
import { promisify } from "node:util";
import { gunzip } from "node:zlib";
import { hireAgent, listAgents } from "../setup/agents.js";
import { connect, disconnect, overview, projectFolder } from "../setup/connect.js";
import { Approvals } from "../hooks/approvals.js";
import { DEFAULT_LOOP, NO_LIMITS, describeLimits, type Limits } from "../hooks/guard.js";
import { Hooks, usd } from "../hooks/hooks.js";
import { nothing } from "../hooks/replies.js";
import { MAX_BODY, readBody, readJson, sendJson, sendText } from "./http.js";
import { proofOf, sameKey } from "./key.js";
import { isOfficeOf } from "./ask.js";
import { BadEvent } from "../events/dialects.js";
import { decodeOtlpLogs } from "../events/otlp-proto.js";
import { plain } from "../events/words.js";
import { Pages } from "./pages.js";
import { Store, QUIET_AFTER } from "../store.js";
import { DOORS, toolOf } from "../tools.js";
import { bold, cmd, complain, dim, green, GUIDE, portFlag, rows, RUN, version } from "../term.js";

export type ServerOptions = {
  port: number; host: string; dbPath: string; defaultBudget: number | null;
  /** Only a page that has this may read along and press buttons. */
  key: string;
  /** Limits for every sub-agent, unless its project or the agent itself has others. */
  agentLimits?: Limits;
  /** How many times an agent may make the same call before it has to ask. 0 = never step in. */
  loop?: number;
  /** Seconds a question waits for an answer in the office before the coding tool asks in the terminal. 0 = never wait. */
  approveWait: number;
  /** The folder the office was started in: the page can connect it before any project is known. */
  startedIn?: string;
  /** Your home folder; tests use another one. */
  home?: string;
};

const LOCKED = "This office is locked. Its terminal shows the link that opens it.";
/** No other site may show the office in a frame (it could trick you into clicking Approve), and the page loads nothing from elsewhere. */
const PAGE_SAFETY = {
  "content-security-policy": "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
  "x-frame-options": "DENY",
  "x-content-type-options": "nosniff",
};

/** One address per tool whose hooks we know, and /hooks/any for everyone else. */
const HOOKS = new Map(DOORS.map((door) => ["/hooks/" + door, door]));
const gunzipAsync = promisify(gunzip);
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
};

/** Load the web page's files once at startup; only these exact names are ever served. */
function loadUi(): Map<string, { type: string; body: Buffer }> {
  const dir = new URL("../../ui/", import.meta.url);
  const files = new Map<string, { type: string; body: Buffer }>();
  for (const found of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const name = found.replaceAll("\\", "/"), type = TYPES[extname(name)]; // Windows lists office\room.js
    if (type) files.set("/" + name, { type, body: readFileSync(new URL(name, dir)) });
  }
  files.set("/", files.get("/index.html")!);
  return files;
}

export function startServer(opts: ServerOptions) {
  const agentLimits = opts.agentLimits ?? NO_LIMITS;
  const store = new Store(opts.dbPath, { defaultBudget: opts.defaultBudget, defaultLimits: agentLimits });
  const pages = new Pages();
  const approvals = new Approvals(store, pages, opts.approveWait);
  const hooks = new Hooks(store, pages, approvals, opts.loop ?? DEFAULT_LOOP, opts.port);
  const ui = loadUi();
  const allowedHosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`, `[::1]:${opts.port}`]);

  /** The page sends its key along, and its live stream has it in the address. Agents need none: they can tell the office something, not read it. */
  const hasKey = (req: IncomingMessage, url: URL) =>
    sameKey(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? (url.pathname === "/stream" ? url.searchParams.get("key") : null) ?? "", opts.key);

  const server = createServer(async (req, res) => {
    // Only answer requests addressed to this machine by name, which blocks DNS-rebinding pages.
    if (!allowedHosts.has(req.headers.host ?? "")) return sendText(res, 403, "forbidden host");
    // Browsers say which site a request comes from. Only the office's own page may talk to us; curl sends no Origin.
    const origin = req.headers.origin;
    if (origin && !allowedHosts.has(origin.replace(/^https?:\/\//, ""))) return sendText(res, 403, "forbidden origin");
    if (!URL.canParse(req.url ?? "", "http://localhost")) return sendText(res, 400, "bad address"); // "//" isn't one
    const url = new URL(req.url!, "http://localhost");

    try {
      if (req.method === "GET") return get(url, req, res);
      const door = HOOKS.get(url.pathname);
      if (req.method === "POST" && door) return await hook(door, url, req, res);
      if (req.method === "POST" && url.pathname === "/v1/logs") return await telemetry(req, res);
      if (req.method === "POST" && url.pathname.startsWith("/api/")) {
        if (!hasKey(req, url)) return sendText(res, 401, LOCKED);
        // JSON only: a plain web form can't trigger these.
        if (!String(req.headers["content-type"]).startsWith("application/json")) return sendText(res, 415, "json only");
        const problem = control(url.pathname, await readJson(req), res);
        if (problem) sendText(res, problem.status, problem.error);
        return;
      }
      sendText(res, 404, "not found");
    } catch (err) {
      console.error("agentreins:", ((err as Error).stack ?? String(err)).split("\n").map(plain).join("\n"));
      if (!res.headersSent) sendText(res, 500, "error");
    }
  });

  /** What the page reads. */
  function get(url: URL, req: IncomingMessage, res: ServerResponse): void {
    const q = url.searchParams, file = ui.get(url.pathname);
    if (file) return void res.writeHead(200, { "content-type": file.type, "cache-control": "no-store", ...PAGE_SAFETY }).end(file.body);
    if (url.pathname === "/api/health") {
      const nonce = q.get("nonce");
      return sendJson(res, 200, { app: "agentreins", version: version(), ...(nonce ? { proof: proofOf(opts.key, opts.port, nonce) } : {}) });
    }
    if (!hasKey(req, url)) return sendText(res, 401, LOCKED);
    switch (url.pathname) {
      case "/stream": return pages.add(res);
      case "/api/projects": return sendJson(res, 200, store.projects());
      // Every open question on every floor, so one never waits unseen behind another project's tab.
      case "/api/approvals": return sendJson(res, 200, approvals.list());
      case "/api/project": {
        const name = q.get("name"), limit = Math.trunc(Number(q.get("events") ?? 300)), after = Math.trunc(Number(q.get("after") ?? 0)), brakes = Number(q.get("brakes"));
        if (!name) return sendText(res, 400, "missing name");
        const detail = store.project(name, limit >= 1 && limit <= 2000 ? limit : 300, after > 0 ? after : 0, undefined, Number.isSafeInteger(brakes) && brakes > 0 ? brakes : undefined);
        return sendJson(res, 200, { now: Date.now() / 1000, approvals: approvals.list(name), quiet_after: QUIET_AFTER, ...detail });
      }
      case "/api/tools": {
        const project = q.get("project"), dir = folderOf(project);
        return sendJson(res, 200, { now: Date.now() / 1000, dir, project: project ?? (dir && basename(dir)), tools: overview(dir, opts.port, opts.home), heard: store.heard(project) });
      }
      case "/api/agents": {
        const name = q.get("project");
        return name ? sendJson(res, 200, listAgents(store.projectDir(name))) : sendText(res, 400, "missing project");
      }
      default: return sendText(res, 404, "not found");
    }
  }

  /** Where a project's agent tools can be connected from the page. Without a project: where the office was started. */
  const folderOf = (project: string | null | undefined) => projectFolder(project ? store.projectDir(project) : opts.startedIn ?? process.cwd(), opts.home);

  /** An agent did something. Without anything to say it carries on, and nothing here may ever block one by accident. */
  async function hook(door: string, url: URL, req: IncomingMessage, res: ServerResponse): Promise<void> {
    const asked = Object.fromEntries(["agent", "project", "session"].map((k) => [k, url.searchParams.get(k) ?? undefined]));
    let answer: object | null = null;
    try {
      answer = await hooks.handle(door, await readBody(req), asked, res);
    } catch (err) {
      // Still "continue": a mistake in what an agent tells us may never keep it from its work.
      if (err instanceof BadEvent) return sendJson(res, 400, { do: "continue", error: err.message, guide: GUIDE });
      complain("bad hook input", err);
    }
    answer ??= nothing(door);
    if (answer) sendJson(res, 200, answer);
    else res.writeHead(200).end();
  }

  /** OTLP over HTTP: http/json or http/protobuf, either one optionally gzipped. Replies in the same format. */
  let warnedFormat = false;
  async function telemetry(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const type = String(req.headers["content-type"]), protobuf = type.startsWith("application/x-protobuf");
    if (protobuf || type.startsWith("application/json")) {
      try {
        let body = await readBody(req);
        if (req.headers["content-encoding"] === "gzip") body = await gunzipAsync(body, { maxOutputLength: MAX_BODY });
        hooks.costs(protobuf ? decodeOtlpLogs(body) : JSON.parse(body.toString("utf8") || "{}"));
      } catch (err) {
        complain("bad telemetry", err);
      }
    } else {
      if (!warnedFormat) console.warn(`agentreins: ignoring telemetry sent as ${plain(type).slice(0, 100)}; use http/json or http/protobuf.`);
      warnedFormat = true;
      req.resume();
    }
    if (protobuf) res.writeHead(200, { "content-type": "application/x-protobuf" }).end();
    else sendJson(res, 200, {});
  }

  /** What the user does on the page. Answers itself, or returns what was wrong. */
  function control(path: string, body: any, res: ServerResponse): { status: number; error: string } | null {
    const wrong = (status: number, error: string) => ({ status, error });
    const text = (v: unknown) => (typeof v === "string" && v ? v : undefined);
    const session = text(body.session_id), agent = text(body.agent_id), project = text(body.project);

    if (path === "/api/decide") {
      const problem = approvals.answer(body.id, body.choice, text(body.message)?.slice(0, 500));
      if (!problem) sendJson(res, 200, { ok: true });
      return problem;
    }
    if (path === "/api/mark") {
      const { id, mark } = body;
      if (!Number.isSafeInteger(id) || (mark !== "right" && mark !== "wrong" && mark !== null)) return wrong(400, "mark must be right, wrong or null");
      if (!store.markBrake(id, mark)) return wrong(404, "unknown brake");
      pages.send({ kind: "mark" });
      sendJson(res, 200, { ok: true });
      return null;
    }
    if (path === "/api/connect") {
      const tool = toolOf(String(body.tool)), dir = folderOf(project), place = { dir: dir ?? "", home: opts.home };
      if (!tool) return wrong(400, "unknown tool");
      if (!dir && !tool.plugin?.home) return wrong(404, "agentreins doesn't know the folder of this project. Run init there instead.");
      try {
        const files = body.on === false ? disconnect(tool, place) : connect(tool, { ...place, port: opts.port, project }).files;
        pages.send({ kind: "tools" });
        sendJson(res, 200, { ok: true, files });
      } catch (err) {
        return wrong(409, (err as Error).message);
      }
      return null;
    }
    if (path === "/api/agents") {
      if (!project) return wrong(400, "missing project");
      const result = hireAgent(store.projectDir(project), body);
      if (!result.ok) return wrong(result.status, result.error);
      pages.send({ kind: "agents" });
      sendJson(res, 200, result);
      return null;
    }
    if (path === "/api/limits") {
      const limits = readLimits(body);
      if (!limits) return wrong(400, "limits must be numbers >= 0 or null");
      if (project && !session) {
        if (!store.setProjectLimits(project, limits)) return wrong(404, "unknown project");
      } else {
        if (!session || !agent || !store.setAgentLimits(session, agent, limits)) return wrong(404, "unknown sub-agent");
        store.clearStop(session, agent);
      }
    } else {
      if (!session) return wrong(400, "missing session_id");
      if (path === "/api/stop") {
        if (!store.requestStop(session, agent)) return wrong(404, "unknown session or agent");
        approvals.stop(session, agent);
      } else if (path === "/api/dismiss") {
        if (!agent || !store.dismissWaiting(session, agent)) return wrong(404, "nothing waiting there");
      } else if (path === "/api/unstop") {
        store.clearStop(session, agent);
      } else if (path === "/api/budget") {
        const budget = body.usd === null ? null : Number(body.usd);
        if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) return wrong(400, "usd must be a number above 0 or null");
        if (!store.setBudget(session, budget)) return wrong(404, "unknown session");
        // Raising the budget above what's spent lifts a budget stop.
        if (budget === null || store.session(session)!.cost_usd < budget) store.clearStop(session);
      } else {
        return wrong(404, "not found");
      }
    }
    pages.send({ kind: "control", session_id: session });
    sendJson(res, 200, { ok: true });
    return null;
  }

  const home = `http://127.0.0.1:${opts.port}`;
  /** The address with the key in it, but only for a person at a terminal: a program that starts the office, like an agent, gets it without. */
  const link = (to: NodeJS.WriteStream) => cmd(to.isTTY ? `${home}/#key=${opts.key}` : home);

  server.on("error", async (err: NodeJS.ErrnoException) => {
    if (server.listening) return complain("can't take a connection", err); // it's open already, and the others go on
    if (err.code !== "EADDRINUSE") complain(`can't open the office on port ${opts.port}`, err);
    else if (await isOfficeOf(opts.key, opts.port)) console.error(`agentreins: the office is already open, at ${link(process.stderr)}\nTo open another one, add --port and a number.`);
    else console.error(`agentreins: another program is using port ${opts.port}. To use another port, add --port and a number.`); // no link: it would hand your key to that program
    process.exit(1);
  });

  server.listen(opts.port, opts.host, () => {
    const info: [string, string][] = [["Office", link(process.stdout)], ["", dim(process.stdout.isTTY ? "This link lets your browser in. It remembers that, so once is enough" : `Locked? Run ${RUN}${portFlag(opts.port)} in your own terminal to see the link that opens it`)], ["History", opts.dbPath]];
    if (opts.defaultBudget != null) info.push(["Budget", `${usd(opts.defaultBudget)} for each new session`]);
    const limits = describeLimits(agentLimits);
    if (limits) info.push(["Limits", `${limits} for each sub-agent`]);
    if (store.projects().length === 0) { // only until the first project is connected
      info.push(["Connect", `${cmd(`${RUN} init${portFlag(opts.port)}`)}  in your project folder`]);
      info.push(["Demo", cmd(`${home}/?demo`)]);
    }
    console.log(`\n  ${green("agentreins")}  ${bold("The office is open")}\n`);
    rows(info);
    console.log(`\n  ${dim("Ctrl+C closes the office. Your agents carry on without it.")}\n`);
  });

  const shutdown = () => {
    approvals.close(); // settle held questions so their hooks answer and the connections close
    pages.close();
    hooks.close();
    server.close(() => {
      store.close();
      process.exit(0);
    });
    // Never hang on a stuck connection or a hook that ignores its reply.
    setTimeout(() => process.exit(0), 2000).unref();
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  // A paused office takes in what agents say and never answers: each of them would wait two minutes for every call.
  process.on("SIGTSTP", () => console.log("\n  The office stays open: paused, it would hold up your agents. To close it, press Ctrl+C. If you see a prompt, type fg first.\n"));
  return server;
}

/** The three limits from a request. Leaving one out is the same as null: use the default. */
function readLimits(body: any): Limits | null {
  const read = (v: unknown) => (v == null ? null : typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : NaN);
  const l = { usd: read(body?.usd), minutes: read(body?.minutes), calls: read(body?.calls) };
  return Object.values(l).some(Number.isNaN) ? null : l;
}
