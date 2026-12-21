import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { CLAUDE_HOOK_EVENTS } from "./normalize.js";

export type InitOptions = { dir: string; port: number; shared: boolean; project?: string };

const HOOK_PATH = "/hooks/claude";

function settingsPath(dir: string, shared: boolean) {
  return join(dir, ".claude", shared ? "settings.json" : "settings.local.json");
}

function isOurs(hook: any): boolean {
  return hook?.type === "http" && typeof hook.url === "string" && hook.url.includes(HOOK_PATH) &&
    /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(hook.url);
}

function readSettings(file: string): any {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} is not valid JSON. Fix it first; agentreins won't overwrite it.`);
  }
}

/** Add agentreins HTTP hooks to a project's Claude Code settings. Leaves every other setting and hook alone. */
export function init(opts: InitOptions): void {
  const dir = resolve(opts.dir);
  const file = settingsPath(dir, opts.shared);
  const settings = readSettings(file);
  const project = opts.project ?? basename(dir);
  const url = `http://127.0.0.1:${opts.port}${HOOK_PATH}?project=${encodeURIComponent(project)}`;

  settings.hooks ??= {};
  const added: string[] = [];
  let updated = 0;
  for (const event of CLAUDE_HOOK_EVENTS) {
    // A permission request may wait for your answer in the office (up to 110 s), so it gets a longer timeout.
    const timeout = event === "PermissionRequest" ? 120 : 10;
    const groups: any[] = (settings.hooks[event] ??= []);
    const ours = groups.flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks.filter(isOurs) : []));
    if (ours.length) {
      for (const h of ours) if (h.url !== url || h.timeout !== timeout) { h.url = url; h.timeout = timeout; updated++; }
      continue;
    }
    groups.push({ hooks: [{ type: "http", url, timeout }] });
    added.push(event);
  }

  if (added.length === 0 && updated === 0) {
    console.log(`agentreins hooks are already in ${file}`);
    return;
  }
  mkdirSync(join(dir, ".claude"), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log(`${added.length ? "Added" : "Updated"} agentreins hooks in ${file}`);
  if (added.length) console.log(`  added:   ${added.join(", ")}`);
  if (updated) console.log(`  updated: ${updated} existing hook${updated === 1 ? "" : "s"}`);
  console.log(`  sends to ${url}`);
  console.log(`\nIf agentreins isn't running, Claude Code carries on as normal (hooks fail open).`);
  console.log(`Start Claude Code again in this project to pick up the hooks. Undo with: npx agentreins remove`);
  console.log(`To also see tokens and cost per agent: npx agentreins cost on`);
}

/** Remove only the hooks agentreins added. */
export function remove(opts: Pick<InitOptions, "dir" | "shared">): void {
  const file = settingsPath(resolve(opts.dir), opts.shared);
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
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log(removed > 0 ? `Removed ${removed} agentreins hooks from ${file}` : `No agentreins hooks found in ${file}`);
}
