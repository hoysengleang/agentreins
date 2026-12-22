// Connects a project: adds agentreins hooks to the coding tool's own settings file, and takes them out again.
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { CLAUDE_HOOK_EVENTS, CODEX_HOOK_EVENTS } from "./normalize.js";
import { bold, cmd, dim, portFlag, rows } from "./term.js";

export type InitOptions = {
  dir: string; port: number; project?: string;
  /** Claude Code only: use settings.json, which is committed and affects teammates. */
  shared: boolean;
  codex?: boolean;
};

/** What differs between the tools. Both keep hooks as { hooks: { Event: [{ hooks: [handler] }] } }. */
const TOOLS = {
  claude: { name: "Claude Code", command: "claude", events: CLAUDE_HOOK_EVENTS, file: (shared: boolean) => join(".claude", shared ? "settings.json" : "settings.local.json") },
  codex: { name: "Codex", command: "codex", events: CODEX_HOOK_EVENTS, file: () => join(".codex", "hooks.json") },
};

const LOCAL = /\bhttp:\/\/(127\.0\.0\.1|localhost)(:\d+)?\/hooks\/(claude|codex)\b/;
const isOurs = (h: any) => LOCAL.test(String(h?.type === "http" ? h.url : h?.type === "command" ? h.command : "")); // "http" up to 0.1.0

/**
 * The hook itself: pass the event on, and print the answer. Claude Code can also send events over HTTP without curl, but
 * then it shows an error under every tool call while the office is closed. This stays silent, and takes about 5 ms.
 * -q and --noproxy keep the user's curl settings and proxy out of it; "|| exit 0" works in sh and in Windows' cmd.
 */
const handler = (url: string, timeout: number) => ({
  type: "command", command: `curl -q -sf --noproxy "*" -m ${Math.max(1, timeout - 1)} --data-binary @- "${url}" || exit 0`, timeout,
});

/** Seconds the tool waits for an answer. Questions may wait for you in the office (up to 110 s). */
const timeoutFor = (event: string) => (event === "PermissionRequest" || event === "PreToolUse" ? 120 : event === "SessionEnd" ? 3 : 10);

function readSettings(file: string): any {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} is not valid JSON. Fix it first; agentreins won't overwrite it.`);
  }
}

/** Add agentreins hooks to a project. Leaves every other setting and hook alone. */
export function init(opts: InitOptions): void {
  const tool = opts.codex ? TOOLS.codex : TOOLS.claude;
  const dir = resolve(opts.dir);
  const file = join(dir, tool.file(opts.shared));
  const settings = readSettings(file);
  const project = opts.project ?? basename(dir);
  const url = `http://127.0.0.1:${opts.port}/hooks/${opts.codex ? "codex" : "claude"}?project=${encodeURIComponent(project)}`;

  settings.hooks ??= {};
  let added = 0, updated = 0;
  for (const event of tool.events) {
    const want = handler(url, timeoutFor(event));
    const groups: any[] = (settings.hooks[event] ??= []);
    const ours = groups.flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks.filter(isOurs) : []));
    for (const h of ours) if (JSON.stringify(h) !== JSON.stringify(want)) {
      for (const k of Object.keys(h)) delete h[k];
      Object.assign(h, want);
      updated++;
    }
    if (!ours.length) { groups.push({ hooks: [want] }); added++; }
  }

  if (spawnSync("curl", ["--version"]).error) console.warn(`agentreins needs curl to hear from ${tool.name}, and it isn't installed. Install it, then start ${tool.name} again.`);
  if (!added && !updated) {
    console.log(`${project} is already connected (${file})`);
    return;
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");

  const flag = portFlag(opts.port);
  console.log(`\n  ${bold(`${project} is connected to ${tool.name}`)}\n`);
  rows([
    ["Hooks", [added ? `${added} added` : "", updated ? `${updated} updated` : ""].filter(Boolean).join(", ")],
    ["File", file],
    ["Sends to", `http://127.0.0.1:${opts.port} (this computer only)`],
  ]);
  console.log(`\n  ${bold("Next")}\n`);
  rows([
    ["1", `${cmd(`npx agentreins${flag}`)}  opens the office; leave it running`],
    ["2", `${cmd(tool.command)}  start it again in this project to pick up the hooks`],
    ["3", opts.codex ? `${cmd("/hooks")}  in Codex: look at the new hooks and trust them, or they won't run` : `${cmd(`npx agentreins cost on${flag}`)}  optional, shows tokens and cost`],
  ]);
  console.log(`\n  ${dim(`If the office is closed, ${tool.name} carries on as normal.`)}`);
  console.log(`  ${dim(`Undo: npx agentreins remove${opts.codex ? " --codex" : opts.shared ? " --shared" : ""}`)}\n`);
}

/** Remove only the hooks agentreins added. */
export function remove(opts: Pick<InitOptions, "dir" | "shared" | "codex">): void {
  const tool = opts.codex ? TOOLS.codex : TOOLS.claude;
  const file = join(resolve(opts.dir), tool.file(opts.shared));
  if (!existsSync(file)) {
    console.log(`No ${file}; nothing to remove.`);
    return;
  }
  const settings = readSettings(file);
  let removed = 0;
  for (const event of Object.keys(settings.hooks ?? {})) {
    const groups: any[] = settings.hooks[event];
    if (!Array.isArray(groups)) continue;
    const kept = groups
      .map((g) => {
        if (!Array.isArray(g?.hooks)) return g;
        const hooks = g.hooks.filter((h: any) => !isOurs(h));
        removed += g.hooks.length - hooks.length;
        return { ...g, hooks };
      })
      .filter((g) => !Array.isArray(g?.hooks) || g.hooks.length > 0);
    if (kept.length > 0) settings.hooks[event] = kept;
    else delete settings.hooks[event];
  }
  if (settings.hooks && Object.keys(settings.hooks).length === 0) delete settings.hooks;
  if (removed) writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log(removed > 0 ? `Removed ${removed} agentreins hooks from ${file}` : `No agentreins hooks found in ${file}`);
}
