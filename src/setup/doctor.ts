// Checks every step from an agent to the office, and says how to repair a broken one. Hooks stay silent when the
// office is closed, which is good for the agent, but it also means nobody notices that nothing is being watched.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { basename, join, relative, resolve } from "node:path";
import { bold, cmd, DEFAULT_PORT, dim, green, list, portFlag, red, RUN, version, yellow } from "../term.js";
import { TOOLS, toolOf, type Tool } from "../tools.js";
import { readKey } from "../server/key.js";
import { rootOf } from "./agents.js";
import { isHere, look, readSettings, settingsFiles, switchedOn } from "./connect.js";
import { costTarget, userSettingsPath } from "./cost.js";

/** "problem": agents aren't watched, or not completely. "note": it works, but you may want to know. */
export type Check = { state: "ok" | "note" | "problem"; what: string; text: string; fix?: string };
export type DoctorOptions = { dir: string; /** Without one, the port the project's hooks use. */ port?: number; userSettings?: string; home?: string; /** The office page's. */ key?: string | null };

/** Doctor calls this address itself, and never runs a command from a settings file: a cloned project can put anything there. */
type Link = { tool: Tool; url: string; port: number; project: string | null };

export async function examine({ dir, port: wanted, userSettings = userSettingsPath(), home, key = readKey() }: DoctorOptions): Promise<Check[]> {
  const checks: Check[] = [], links: Link[] = [];
  const add = (state: Check["state"], what: string, text: string, fix?: string) => void checks.push({ state, what, text, ...(fix ? { fix } : {}) });
  dir = resolve(dir);
  if (!existsSync(dir)) throw new Error(`there is no folder ${dir}`);
  const here = resolve(".") === dir ? "" : ` ${relative(".", dir) || dir}`, claudeCode = toolOf("claude-code")!;

  // 1. Is the project connected?
  const settings = new Map<string, any>();
  for (const file of new Set([...TOOLS.flatMap((t) => settingsFiles(t, dir)), userSettings])) {
    try {
      settings.set(file, readSettings(file));
    } catch {
      // Some tools allow comments in theirs. That's only worth a word if our hooks are in it.
      if (file === userSettings || /[\\/]\.(claude|codex)[\\/]/.test(file)) add("problem", "Settings", `${file} is not valid JSON, so its hooks don't run`, "Repair that file, then run this again");
      else if (/\/hooks\/\w+\?project=/.test(readFileSync(file, "utf8"))) add("note", "Settings", `${file} isn't plain JSON, so the hooks in it can't be checked`);
    }
  }
  for (const tool of TOOLS) for (const { file, have, missing, address, same } of look(tool, { dir, home })) {
    const inside = relative(dir, file), where = inside.startsWith("..") ? file : inside, shared = tool.hooks?.shared && file.endsWith("settings.json") ? " --shared" : "";
    const again = `${RUN} init${here} --agent ${tool.command}${shared}${portFlag(address?.port ?? wanted ?? DEFAULT_PORT)}`;
    if (address) links.push({ tool, ...address });
    if (missing.length) add("problem", tool.name, tool.hooks ? `${where} has no agentreins hook for ${missing.join(", ")}` : `${missing.join(", ")} is missing next to ${where}`, again);
    else if (switchedOn(tool, { dir, home }) === false) add("problem", tool.name, `The plugin is in place, but switched off. ${tool.then!.say}`, tool.then!.run);
    else if (!same) add("note", tool.name, `${tool.hooks ? "The hooks in " : ""}${where} differ${tool.hooks ? "" : "s"} from what this version writes`, again);
    else add("ok", tool.name, `${tool.hooks ? `${have} hooks in ${where}` : tool.plugin!.home ? "The plugin is on, for all your projects" : `Connected with ${where}`}`);
  }
  // Claude Code can also be connected with our plugin. The most specific file that says something about a setting wins.
  const root = rootOf(dir) ?? dir; // it keeps settings.local.json at the top of a repo
  const files = [...new Set([join(dir, ".claude", "settings.local.json"), join(root, ".claude", "settings.local.json"), join(dir, ".claude", "settings.json")])];
  const setting = (key: string) => [...files, userSettings].map((f) => [f, settings.get(f)?.[key]] as const).find(([, v]) => v !== undefined);
  const plugins = Object.assign({}, ...[userSettings, ...[...files].reverse()].map((f) => settings.get(f)?.enabledPlugins ?? {}));
  if (Object.entries(plugins).some(([id, on]) => id.startsWith("agentreins@") && on === true)) {
    links.push({ tool: claudeCode, url: `http://127.0.0.1:${DEFAULT_PORT}/hooks/claude`, port: DEFAULT_PORT, project: basename(dir) });
    add("ok", claudeCode.name, "The plugin is on, for all your projects");
  }
  const claude = links.some((l) => l.tool === claudeCode), off = setting("disableAllHooks");
  if (claude && off?.[1] === true) add("problem", claudeCode.name, `All hooks are switched off by disableAllHooks in ${off[0]}`, "Take that line out");
  if (!links.length && !checks.some((c) => c.fix?.includes(" init"))) add("problem", "Project", `${basename(dir)} isn't connected`, `${RUN} init${here}${portFlag(wanted ?? DEFAULT_PORT)}   (for every agent tool on this computer)`);

  const found = await curl(["--version"]);
  if (found) checks.unshift({ state: "ok", what: "curl", text: /^curl (\S+)/.exec(found.out)?.[1] ?? "found" });
  else if (!links.length || links.some((l) => l.tool.hooks)) checks.unshift({ state: "problem", what: "curl", text: "Not found. The hooks use it to reach the office", fix: "Install curl, then run this again" });

  // 2. Is the office open?
  const port = wanted ?? links[0]?.port ?? DEFAULT_PORT, start = `${RUN}${portFlag(port)}`;
  for (const l of links) if (l.port !== port) add("problem", l.tool.name, `It sends to port ${l.port}, and this checks the office on ${port}`, `${RUN} doctor${here} --port ${l.port}`);
  const health = await ask(port, "/api/health"), isOffice = health?.app === "agentreins", projects = health && (await ask(port, "/api/projects", isOffice ? key : null));
  const locked = isOffice && !Array.isArray(projects), older = !isOffice && Array.isArray(projects);
  if (!health) add("problem", "Office", "Closed. Agents carry on, but nothing is recorded and no brake works", start);
  else if (older) add("note", "Office", `Open on port ${port}, but it's an older version, so not everything can be checked`, `Close it with Ctrl+C, then: ${start}`);
  else if (!isOffice) add("problem", "Office", `Something else is using port ${port}`, `${RUN} --port ${port + 1}   (then init with the same --port)`);
  else if (health.version !== version()) add("note", "Office", `Open, but it runs ${health.version} and this is ${version()}`, `Close it with Ctrl+C, then: ${start}`);
  else if (locked) add("note", "Office", `Open at http://127.0.0.1:${port}, but its key isn't the one in your home folder, so not everything can be checked. Did another user start it?`);
  else add("ok", "Office", `Open at http://127.0.0.1:${port}`);

  // 3. Does something an agent does arrive there?
  if (isOffice) {
    const each = links.filter((l, i) => l.port === port && (found || !l.tool.hooks) && links.findIndex((m) => m.tool === l.tool && m.port === port) === i), through: string[] = [];
    for (const { tool, url } of each) {
      const agentreins_test = randomUUID(), body = JSON.stringify({ agentreins_test }); // the way this tool sends it: hooks use curl, a plugin does it itself
      const sent = tool.hooks ? await curl(["-q", "-sf", "--noproxy", "*", "-m", "5", "--data-binary", "@-", url], body) : { out: JSON.stringify(await ask(port, url.slice(url.indexOf("/hooks/")), null, body)), code: null };
      if (sent?.out.includes(agentreins_test)) through.push(tool.name);
      else add("problem", "Test event", `Didn't get through to ${url}${sent?.code ? ` (curl ended with ${sent.code})` : ""}`, "Look for a firewall or proxy that blocks 127.0.0.1");
    }
    if (through.length) add("ok", "Test event", `Went from ${through.join(", ")} to the office and back`);
  }
  // 4. Has a real one been heard from, and which? An older office can only say that somebody was.
  const names = new Set(links.map((l) => l.project ?? basename(dir))), known = (Array.isArray(projects) ? projects : []).filter((p: any) => names.has(p.project)), news = new Map<string, number>();
  if (isOffice) for (const name of names) for (const [source, at] of Object.entries((await ask(port, `/api/tools?project=${encodeURIComponent(name)}`, key))?.heard ?? {})) news.set(source, Math.max(news.get(source) ?? 0, Number(at)));
  const silent = TOOLS.filter((t) => links.some((l) => l.tool === t) && !news.has(t.id));
  if ((isOffice || older) && !locked && links.length) {
    const last = Math.max(0, ...known.map((p: any) => p.last_seen)), now = Date.now() / 1000, start = (tools: Tool[]) => `Start ${list(tools.map((t) => t.name), "or")} again here and give it something to do`;
    if (news.size) add("ok", "Last news", [...news].sort((a, b) => b[1] - a[1]).map(([source, at]) => `${TOOLS.find((t) => t.id === source)?.name ?? source} ${ago(now - at)}`).join(", ") + (silent.length ? `. Nothing yet from ${list(silent.map((t) => t.name), "or")}` : ""));
    else if (last) add("ok", "Last news", `An agent was heard from ${ago(now - last)}`);
    else add("note", "Last news", "No agent heard from yet in this project", start(silent));
  }
  for (const c of checks) { // what a tool still wants from you, until it has been heard from
    const tool = c.state === "ok" && silent.find((t) => t.name === c.what);
    if (tool && tool.then && !tool.then.run) c.text += `. ${tool.then.say}`;
  }

  // 5. Dollars. Only Claude Code needs something switched on for these.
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
  const others = checks.some((c) => TOOLS.some((t) => t.name === c.what)) ? TOOLS.filter((t) => isHere(t, opts.home) && !checks.some((c) => c.what === t.name)) : [];
  if (others.length) console.log(`\n  ${dim(`Also on this computer, but not connected here: ${others.map((t) => t.name).join(", ")}`)}\n  ${cmd(`${RUN} init --agent ${others.map((t) => t.command).join(",")}`)}`);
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

/** Read something from the office, or send it something. Null when nobody answers, and {} for an answer that isn't an office's. */
function ask(port: number, path: string, key: string | null = null, send?: string): Promise<any> {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, path, method: send ? "POST" : "GET", headers: key ? { authorization: `Bearer ${key}` } : {}, agent: false, timeout: 3000 }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part) => { body += part; if (body.length > 5e6) req.destroy(); }).on("error", () => done({})).on("close", () => {
        try { done(res.statusCode === 200 ? JSON.parse(body) ?? {} : {}); } catch { done({}); }
      });
    });
    req.on("timeout", () => req.destroy()).on("error", (err: NodeJS.ErrnoException) => done(err.code === "ECONNREFUSED" ? null : {})).end(send);
  });
}

function ago(seconds: number): string {
  const [n, unit] = seconds < 90 ? [0, ""] : seconds < 5400 ? [seconds / 60, "minute"] : seconds < 129_600 ? [seconds / 3600, "hour"] : [seconds / 86_400, "day"];
  return unit ? `${Math.round(n)} ${unit}${Math.round(n) === 1 ? "" : "s"} ago` : "just now";
}
