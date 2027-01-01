// Connects a project's agent tools to the office, and takes the connection out again. It says nothing itself: the command
// line (init.ts) and the page (server.ts) tell people what was done. What differs between the tools stands in tools.ts.
import { accessSync, constants, existsSync, lstatSync, readFileSync, realpathSync, rmdirSync, rmSync, statSync, unlinkSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve, sep } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { DOORS, TOOLS, type Tool } from "../tools.js";
import { rootOf } from "./agents.js";
import { writeAtomic, writeJsonAtomic } from "./files.js";

export type Place = {
  /** The project's folder. */
  dir: string;
  /** Use the settings file that's committed and affects teammates, for the tools that have one. */
  shared?: boolean;
  /** Your home folder; tests use another one. */
  home?: string;
};

const HOOK_DOORS = DOORS.filter((door) => door !== "any").join("|");
const LOCAL = new RegExp(String.raw`\bhttp://(127\.0\.0\.1|localhost)(:\d+)?/hooks/(${HOOK_DOORS})\b`);
/** Tools keep a hook's command under different names. "http" is what 0.1.0 wrote. */
const said = (h: any): string => String((h?.type === "http" ? h.url : h?.command ?? h?.bash) ?? "");
const isOurs = (h: any) => LOCAL.test(said(h));

/** Only an address in the exact shape we write: `doctor` calls it, and a cloned project can put anything in its settings. */
const ADDRESS = new RegExp(String.raw`"(http://127\.0\.0\.1:(\d+)/hooks/(?:${HOOK_DOORS}|any)(?:\?[\w%.~!*'()&=-]*)?)"`);
/** The one that stands in the files of connectors/. */
const OFFICE = /http:\/\/127\.0\.0\.1:7788\/hooks\/any\?agent=\w+/;

/** Seconds the tool waits for an answer. Questions may wait for you in the office (up to 110 s). */
const secondsFor = (event: string) => (event === "PermissionRequest" || event === "PreToolUse" ? 120 : event === "SessionEnd" ? 3 : 10);

/**
 * The hook itself: pass the event on, and print the answer. Claude Code can also send events over HTTP without curl, but
 * then it shows an error under every tool call while the office is closed. This stays silent, and takes about 5 ms.
 * -q and --noproxy keep the user's curl settings and proxy out of it; "|| exit 0" works in sh and in Windows' cmd.
 */
function hookFor({ hooks }: Tool, means: string, url: string): any {
  const seconds = secondsFor(means);
  return hooks!.hook(`curl -q -sf --noproxy "*" -m ${Math.max(1, seconds - 1)} --data-binary @- "${url}" || ${hooks!.nothing ? "echo " + hooks!.nothing : "exit 0"}`, seconds);
}

export function readSettings(file: string): any {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  if (!text.trim()) return {};
  try {
    const settings = JSON.parse(text);
    if (typeof settings === "object" && settings && !Array.isArray(settings)) return settings;
  } catch { /* said below */ }
  throw new Error(`${file} is not valid JSON${/^\s*\/[/*]/m.test(text) ? " (it has comments in it)" : ""}. Fix it first; agentreins won't overwrite it.`);
}

/** The hooks of one event. In most tools they stand in groups, each with a matcher. */
const hooksIn = (list: any, flat?: boolean): any[] => (!Array.isArray(list) ? [] : flat ? list : list.flatMap((g) => (Array.isArray(g?.hooks) ? g.hooks : [])));

/** Where the files of a plugin go: into the project, or into the tool's own folder in your home. */
function baseOf({ plugin }: Tool, { dir, home }: Place): string {
  const at = plugin?.home;
  return !at ? resolve(dir) : home ? join(home, at.folder) : process.env[at.variable] || join(homedir(), at.folder);
}
const pluginFiles = (tool: Tool, base: string): [from: string, file: string][] => Object.entries(tool.plugin?.files ?? {}).map(([from, to]) => [from, join(base, to)]);
const pluginText = (from: string, url: string) => readFileSync(new URL("../../connectors/" + from, import.meta.url), "utf8").replace(OFFICE, () => url);
const read = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : null);
const isOurFile = (text: string | null) => text !== null && /agentreins/i.test(text);

const settingsFile = ({ hooks }: Tool, { dir, shared }: Place) => join(resolve(dir), (shared && hooks!.shared) || hooks!.file);
/** Every settings file that can hold this tool's hooks for a project, the one that counts most first. A tool also looks at the top of a repo. */
export function settingsFiles({ hooks }: Tool, dir: string): string[] {
  const names = hooks ? [hooks.file, ...(hooks.shared ? [hooks.shared] : [])] : [];
  return [...new Set(names.flatMap((name) => [resolve(dir), rootOf(resolve(dir))!].map((d) => join(d, name))))];
}

export type Done = { /** Every file that now holds a part of the connection. */ files: string[]; added: number; updated: number };

/** Connect one tool. Leaves every other setting and hook alone, and doesn't touch a file that's already right. */
export function connect(tool: Tool, place: Place & { port: number; project?: string }): Done {
  const { hooks: kind, plugin } = tool, done: Done = { files: [], added: 0, updated: 0 };
  const name = plugin?.home ? null : `project=${encodeURIComponent(place.project ?? basename(resolve(place.dir)))}`;
  const url = `http://127.0.0.1:${place.port}/hooks/${tool.door}?` + (kind ? [name] : [`agent=${tool.id}`, name]).filter(Boolean).join("&");

  if (kind) {
    const file = settingsFile(tool, place), settings = { ...kind.start, ...readSettings(file) };
    let { added, updated } = done;
    settings.hooks ??= {};
    for (const [event, means] of Object.entries(tool.events)) {
      const want = hookFor(tool, means, url), list = (settings.hooks[event] ??= []);
      if (!Array.isArray(list)) throw new Error(`${file}: hooks.${event} isn't a list. Fix it first; agentreins won't overwrite it.`);
      const ours = hooksIn(list, kind.flat).filter(isOurs);
      for (const h of ours) if (JSON.stringify(h) !== JSON.stringify(want)) {
        for (const k of Object.keys(h)) delete h[k];
        Object.assign(h, want);
        updated++;
      }
      if (!ours.length) { list.push(kind.flat ? want : { hooks: [want] }); added++; }
    }
    if (added || updated) writeJsonAtomic(file, settings);
    done.files.push(file);
    Object.assign(done, { added, updated });
  }
  for (const [from, file] of pluginFiles(tool, baseOf(tool, place))) {
    const want = pluginText(from, url), have = read(file);
    done.files.push(file);
    if (have === want) continue;
    if (have !== null && !isOurFile(have)) throw new Error(`${file} is somebody else's. Move it first; agentreins won't overwrite it.`);
    writeAtomic(file, want);
    if (have === null) done.added++; else done.updated++;
  }
  return done;
}

/** Take out only what `connect` put in, and files and folders that hold nothing else. Returns the files it changed. */
export function disconnect(tool: Tool, place: Place): string[] {
  const files: string[] = [], base = baseOf(tool, place);
  if (tool.hooks) {
    const { flat, start = {} } = tool.hooks, file = settingsFile(tool, place), settings = readSettings(file), hooks = settings.hooks ?? {};
    let found = false;
    const left = (list: any[]) => list.filter((h) => !isOurs(h) || !(found = true));
    for (const event of Object.keys(hooks)) {
      if (!hooksIn(hooks[event], flat).some(isOurs)) continue;
      hooks[event] = flat ? left(hooks[event]) : hooks[event].map((g: any) => (Array.isArray(g?.hooks) ? { ...g, hooks: left(g.hooks) } : g)).filter((g: any) => !Array.isArray(g?.hooks) || g.hooks.length);
      if (!hooks[event].length) delete hooks[event];
    }
    if (found) {
      if (!Object.keys(hooks).length) delete settings.hooks;
      if (isDeepStrictEqual(settings, start) && !lstatSync(file).isSymbolicLink()) take(file, resolve(place.dir));
      else writeJsonAtomic(file, settings);
      files.push(file);
    }
  }
  for (const [, file] of pluginFiles(tool, base)) {
    if (!isOurFile(read(file))) continue;
    if (basename(dirname(file)) === "agentreins") rmSync(join(dirname(file), "__pycache__"), { recursive: true, force: true }); // Python's copies of our file
    take(file, base);
    files.push(file);
  }
  return files;
}

/** Delete a file of ours, and the folders above it that are empty then, but never `top` itself. */
function take(file: string, top: string): void {
  unlinkSync(file);
  for (let dir = dirname(file); dir.startsWith(top + sep); dir = dirname(dir)) {
    try { rmdirSync(dir); } catch { return; } // something else is in it
  }
}

export type Found = {
  file: string;
  /** How many hooks, or files of a plugin. */
  have: number;
  missing: string[];
  /** Null if it doesn't look like something we wrote. */
  address: { url: string; port: number; project: string | null } | null;
  /** Everything is there, exactly as this version writes it. */
  same: boolean;
};

function addressIn(text: string): Found["address"] {
  const [, url, port] = ADDRESS.exec(text) ?? [];
  return url ? { url, port: Number(port), project: new URL(url).searchParams.get("project") } : null;
}

/** What stands of ours for one tool in this project. Empty if it isn't connected; a file that can't be read counts as not. */
export function look(tool: Tool, place: Place): Found[] {
  const found: Found[] = [], files = (base: string) => pluginFiles(tool, base).map(([from, file]) => ({ from, file, text: read(file) }));
  for (const file of settingsFiles(tool, place.dir)) {
    let hooks: any;
    try { hooks = readSettings(file).hooks ?? {}; } catch { continue; }
    const all = Object.entries(tool.events).map(([event, means]) => ({ event, means, hook: hooksIn(hooks[event], tool.hooks!.flat).find(isOurs) })), have = all.filter((o) => o.hook);
    if (!have.length) continue;
    const { hook } = have[0], address = addressIn(hook.type === "http" ? `"${hook.url}"` : said(hook)), beside = files(resolve(place.dir));
    const missing = [...all.filter((o) => !o.hook).map((o) => o.event), ...beside.filter((f) => f.text === null).map((f) => basename(f.file))];
    found.push({
      file, have: have.length, missing, address,
      same: !!address && !missing.length && have.every((o) => JSON.stringify(o.hook) === JSON.stringify(hookFor(tool, o.means, address.url))) && beside.every((f) => f.text === pluginText(f.from, address.url)),
    });
  }
  if (!tool.hooks) for (const base of new Set(tool.plugin?.home ? [baseOf(tool, place)] : [resolve(place.dir), rootOf(resolve(place.dir))!])) {
    const all = files(base), have = all.filter((f) => isOurFile(f.text)), address = have.map((f) => addressIn(f.text!)).find(Boolean) ?? null;
    if (have.length) found.push({
      file: have[have.length - 1].file, have: have.length, missing: all.filter((f) => !have.includes(f)).map((f) => basename(f.file)), address,
      same: !!address && all.every((f) => f.text === pluginText(f.from, address.url)),
    });
  }
  return found;
}

/** Whether a plugin that has to be switched on is. Null for all the others. */
export function switchedOn(tool: Tool, place: Place): boolean | null {
  const on = tool.plugin?.on;
  return on ? on.is(read(join(baseOf(tool, place), on.file)) ?? "") : null;
}

/** Is this program on this computer? Only looks for it, and never starts it. */
export function onPath(command: string, path = process.env.PATH ?? ""): boolean {
  const ends = process.platform === "win32" ? (process.env.PATHEXT ?? ".EXE;.CMD;.BAT").split(";") : [""];
  return path.split(delimiter).some((dir) => dir && ends.some((end) => {
    const file = join(dir, command + end);
    try { accessSync(file, constants.X_OK); return statSync(file).isFile(); } catch { return false; }
  }));
}

export const isHere = (tool: Tool, home = homedir()): boolean => onPath(tool.command) || (!!tool.app && existsSync(join(home, tool.app)));

/** The folder of a project that the page may connect: the top of its repo, and never your whole home, anything above it or a whole drive. */
export function projectFolder(dir: string | null, home = homedir()): string | null {
  if (!dir || !existsSync(dir)) return null;
  const real = (d: string) => (existsSync(d) ? realpathSync(d) : d), mine = real(home) + sep;
  return [rootOf(resolve(dir))!, resolve(dir)].find((d) => dirname(d) !== d && !mine.startsWith(real(d).replace(/[\\/]$/, "") + sep)) ?? null;
}

export type ToolState = Pick<Tool, "id" | "name" | "tried" | "then"> & {
  /** On this computer. */
  found: boolean;
  /** What to type to start it. Null if that program isn't here, for example because it's an app. */
  command: string | null;
  /** Connecting it once is enough for every project. */
  everywhere: boolean;
  /** "old": there's a connection, but not to this office, or not as this version writes it. */
  connected: "yes" | "old" | "no";
  /** Where it stands. */
  file: string | null;
  /** Still has to be switched on, with then.run. */
  off: boolean;
};

/** For the page: every tool, and whether it's connected to the office on `port`. */
export function overview(dir: string | null, port: number, home?: string): ToolState[] {
  return TOOLS.map((tool) => {
    const { id, name, command, tried, then } = tool, everywhere = !!tool.plugin?.home, place = { dir: dir ?? "", home };
    const all = dir || everywhere ? look(tool, place) : [], good = all.find((f) => f.same && f.address!.port === port);
    return { id, name, tried, then, found: isHere(tool, home), command: onPath(command) ? command : null, everywhere, connected: good ? "yes" : all.length ? "old" : "no", file: (good ?? all[0])?.file ?? null, off: !!good && switchedOn(tool, place) === false };
  });
}
