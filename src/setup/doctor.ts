// Checks every step from an agent to the office, and says how to repair a broken one. Hooks stay silent when the
// office is closed, which is good for the agent, but it also means nobody notices that nothing is being watched.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { get } from "node:http";
import { basename, join, relative, resolve } from "node:path";
import { bold, cmd, DEFAULT_PORT, dim, green, portFlag, red, RUN, version, yellow } from "../term.js";
import { rootOf } from "./agents.js";
import { costTarget, userSettingsPath } from "./cost.js";
import { handler, isOurs, readSettings, timeoutFor, TOOLS } from "./init.js";

/** "problem": agents aren't watched, or not completely. "note": it works, but you may want to know. */
export type Check = { state: "ok" | "note" | "problem"; what: string; text: string; fix?: string };
export type DoctorOptions = { dir: string; /** Without one, the port the project's hooks use. */ port?: number; userSettings?: string };

/** Only an address in the exact shape `init` writes. Doctor calls the address itself and never runs a command from a settings file: a cloned project can put anything there. */
const ADDRESS = /"(http:\/\/127\.0\.0\.1:(\d+)\/hooks\/(?:claude|codex)(?:\?project=[\w%.~!*'()-]*)?)"/;

type Link = { tool: "claude" | "codex"; url: string; port: number; project: string };

export async function examine({ dir, port: wanted, userSettings = userSettingsPath() }: DoctorOptions): Promise<Check[]> {
  const checks: Check[] = [], links: Link[] = [];
  const add = (state: Check["state"], what: string, text: string, fix?: string) => void checks.push({ state, what, text, ...(fix ? { fix } : {}) });
  dir = resolve(dir);
  if (!existsSync(dir)) throw new Error(`there is no folder ${dir}`);
  const here = resolve(".") === dir ? "" : ` ${relative(".", dir) || dir}`;

  const found = await curl(["--version"]);
  if (!found) add("problem", "curl", "Not found. The hooks use it to reach the office", "Install curl, then run this again");
  else add("ok", "curl", /^curl (\S+)/.exec(found.out)?.[1] ?? "found");

  // 1. Is the project connected?
  const root = rootOf(dir) ?? dir; // Claude Code keeps settings.local.json at the top of a repo
  const files = [...new Set([join(dir, ".claude", "settings.local.json"), join(root, ".claude", "settings.local.json"), join(dir, ".claude", "settings.json")])];
  const settings = new Map<string, any>();
  for (const file of [...files, userSettings, join(dir, ".codex", "hooks.json")]) {
    try {
      settings.set(file, readSettings(file));
    } catch {
      add("problem", "Settings", `${file} is not valid JSON, so its hooks don't run`, "Repair that file, then run this again");
    }
  }
  const connection = (tool: Link["tool"], file: string) => {
    const { name, events } = TOOLS[tool], hooks = settings.get(file)?.hooks ?? {};
    const ours = events.map((event) => ({ event, hook: (Array.isArray(hooks[event]) ? hooks[event] : []).flatMap((g: any) => (Array.isArray(g?.hooks) ? g.hooks : [])).find(isOurs) }));
    const have = ours.filter((o) => o.hook);
    if (!have.length) return;
    const flags = tool === "codex" ? " --codex" : file.endsWith("settings.json") ? " --shared" : "";
    const { type, command, url: http } = have[0].hook; // "http" up to 0.1.0
    const address = ADDRESS.exec(type === "http" ? `"${http}"` : String(command)), where = relative(dir, file);
    const again = `${RUN} init${here}${flags}${portFlag(address ? Number(address[2]) : wanted ?? DEFAULT_PORT)}`;
    const url = address?.[1];
    if (url) links.push({ tool, url, port: Number(address[2]), project: new URL(url).searchParams.get("project") ?? basename(dir) });
    const missing = ours.filter((o) => !o.hook).map((o) => o.event);
    if (missing.length) add("problem", name, `${where} has no agentreins hook for ${missing.join(", ")}`, again);
    else if (!url || have.some((o) => JSON.stringify(o.hook) !== JSON.stringify(handler(url, timeoutFor(o.event))))) add("note", name, `The hooks in ${where} differ from what this version writes`, again);
    else add("ok", name, `${have.length} hooks in ${where}${tool === "codex" ? ". They run once you trust them: /hooks in Codex" : ""}`);
  };
  for (const file of files) connection("claude", file);
  // The most specific file that says something about a setting wins.
  const setting = (key: string) => [...files, userSettings].map((f) => [f, settings.get(f)?.[key]] as const).find(([, v]) => v !== undefined);
  const plugins = Object.assign({}, ...[userSettings, ...[...files].reverse()].map((f) => settings.get(f)?.enabledPlugins ?? {}));
  if (Object.entries(plugins).some(([id, on]) => id.startsWith("agentreins@") && on === true)) {
    links.push({ tool: "claude", url: `http://127.0.0.1:${DEFAULT_PORT}/hooks/claude`, port: DEFAULT_PORT, project: basename(dir) });
    add("ok", TOOLS.claude.name, "The plugin is on, for every project");
  }
  connection("codex", join(dir, ".codex", "hooks.json"));
  const claude = links.some((l) => l.tool === "claude"), off = setting("disableAllHooks");
  if (claude && off?.[1] === true) add("problem", TOOLS.claude.name, `All hooks are switched off by disableAllHooks in ${off[0]}`, "Take that line out");
  if (!links.length && !checks.some((c) => c.fix?.includes(" init"))) add("problem", "Project", `${basename(dir)} isn't connected`, `${RUN} init${here}${portFlag(wanted ?? DEFAULT_PORT)}   (Codex: add --codex)`);

  // 2. Is the office open?
  const port = wanted ?? links[0]?.port ?? DEFAULT_PORT, start = `${RUN}${portFlag(port)}`;
  for (const l of links) if (l.port !== port) add("problem", TOOLS[l.tool].name, `Its hooks send to port ${l.port}, and this checks the office on ${port}`, `${RUN} doctor${here} --port ${l.port}`);
  const health = await ask(port, "/api/health"), projects = health && (await ask(port, "/api/projects"));
  const isOffice = health?.app === "agentreins", older = !isOffice && Array.isArray(projects);
  if (!health) add("problem", "Office", "Closed. Agents carry on, but nothing is recorded and no brake works", start);
  else if (older) add("note", "Office", `Open on port ${port}, but it's an older version, so not everything can be checked`, `Close it with Ctrl+C, then: ${start}`);
  else if (!isOffice) add("problem", "Office", `Something else is using port ${port}`, `${RUN} --port ${port + 1}   (then init with the same --port)`);
  else if (health.version !== version()) add("note", "Office", `Open, but it runs ${health.version} and this is ${version()}`, `Close it with Ctrl+C, then: ${start}`);
  else add("ok", "Office", `Open at http://127.0.0.1:${port}`);

  // 3. Does something an agent does arrive there?
  if (isOffice && found) {
    for (const l of links.filter((l, i) => l.port === port && links.findIndex((m) => m.tool === l.tool && m.port === port) === i)) {
      const agentreins_test = randomUUID();
      const sent = await curl(["-q", "-sf", "--noproxy", "*", "-m", "5", "--data-binary", "@-", l.url], JSON.stringify({ agentreins_test }));
      if (sent?.out.includes(agentreins_test)) add("ok", "Test event", `Went from ${TOOLS[l.tool].name}'s hook address to the office and back`);
      else add("problem", "Test event", `Didn't get through to ${l.url} (curl ended with ${sent?.code})`, "Look for a firewall or proxy that blocks 127.0.0.1");
    }
  }
  const names = new Set(links.map((l) => l.project)), known = (Array.isArray(projects) ? projects : []).filter((p: any) => names.has(p.project));
  if ((isOffice || older) && links.length) {
    const last = Math.max(0, ...known.map((p: any) => p.last_seen));
    if (last) add("ok", "Last news", `An agent was heard from ${ago(Date.now() / 1000 - last)}`);
    else add("note", "Last news", "No agent heard from yet in this project", `Start ${links.map((l) => TOOLS[l.tool].command).filter((c, i, all) => all.indexOf(c) === i).join(" or ")} again here and give it something to do`);
  }

  // 4. Dollars. Codex needs nothing for these.
  if (claude && settings.has(userSettings)) {
    const target = costTarget(userSettings), on = `${RUN} cost on${portFlag(port)}`;
    if (target === null) add("note", "Cost", "Off, so dollar limits and budgets don't work for Claude Code", on);
    else if (target === "other") add("note", "Cost", `You have your own telemetry in ${userSettings}, which agentreins leaves alone. So no dollars here`);
    else if (target !== port) add("problem", "Cost", `Dollars go to port ${target}, not to ${port}`, on);
    else if (known.some((p: any) => p.cost_usd > 0)) add("ok", "Cost", "On, and dollars have arrived for this project");
    else add("ok", "Cost", `On${isOffice || older ? ", nothing spent in this project yet" : ""}`);
  }
  return checks;
}

/** Print the checkup. Returns false if something needs repair. */
export async function doctor(opts: DoctorOptions): Promise<boolean> {
  const checks = await examine(opts), width = Math.max(...checks.map((c) => c.what.length)) + 3;
  const color = { ok: green, note: yellow, problem: red };
  console.log(`\n  ${bold(`agentreins ${version()}`)}  ${dim(`checking ${resolve(opts.dir)}`)}\n`);
  for (const c of checks) {
    console.log(`  ${color[c.state](c.state.padEnd(10))}${dim(c.what.padEnd(width))}${c.text}`);
    if (c.fix) console.log(`  ${" ".repeat(10 + width)}${cmd(c.fix)}`);
  }
  const problems = checks.filter((c) => c.state === "problem").length;
  console.log(`\n  ${problems ? bold(`${problems} ${problems === 1 ? "problem" : "problems"} to repair`) : green("Your agents reach the office")}\n`);
  return !problems;
}

/** Run curl the way a hook does, but without a shell. Null when it isn't installed. */
function curl(args: string[], input = ""): Promise<{ code: number | null; out: string } | null> {
  return new Promise((done) => {
    const child = spawn("curl", args, { stdio: ["pipe", "pipe", "ignore"] });
    let out = "";
    child.stdout.setEncoding("utf8").on("data", (part) => (out += part));
    child.on("error", () => done(null)).on("close", (code) => done({ code, out }));
    child.stdin.on("error", () => {}).end(input); // curl may be gone before it has read everything
  });
}

/** Read something from the office. Null when nobody answers, and {} for an answer that isn't an office's. */
function ask(port: number, path: string): Promise<any> {
  return new Promise((done) => {
    const req = get({ host: "127.0.0.1", port, path, agent: false, timeout: 3000 }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part) => { body += part; if (body.length > 5e6) req.destroy(); }).on("error", () => done({})).on("close", () => {
        try { done(res.statusCode === 200 ? JSON.parse(body) ?? {} : {}); } catch { done({}); }
      });
    });
    req.on("timeout", () => req.destroy()).on("error", (err: NodeJS.ErrnoException) => done(err.code === "ECONNREFUSED" ? null : {}));
  });
}

function ago(seconds: number): string {
  const [n, unit] = seconds < 90 ? [0, ""] : seconds < 5400 ? [seconds / 60, "minute"] : seconds < 129_600 ? [seconds / 3600, "hour"] : [seconds / 86_400, "day"];
  return unit ? `${Math.round(n)} ${unit}${Math.round(n) === 1 ? "" : "s"} ago` : "just now";
}
