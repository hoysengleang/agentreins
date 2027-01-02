// The commands `init` and `remove`: connect a project's agent tools to the office, or disconnect them, and say what was done.
import { spawnSync } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { TOOLS, toolOf, type Tool } from "../tools.js";
import { plain } from "../events/words.js";
import { bold, cmd, dim, GUIDE, list, portFlag, rows, RUN, yellow } from "../term.js";
import { connect, disconnect, isHere, look, onPath, type Done } from "./connect.js";

export type InitOptions = {
  dir: string; port: number; project?: string;
  /** Use the settings files that are committed and affect teammates, for the tools that have one. */
  shared: boolean;
  codex?: boolean;
  /** Which tools: their ids or commands. Without any, `init` takes every one on this computer. */
  agents?: string[];
  home?: string;
};

/** The tools people named, also as `claude,codex`. Null if they named none. */
function named({ agents, codex }: Pick<InitOptions, "agents" | "codex">): Tool[] | null {
  const words = [...(codex ? ["codex"] : []), ...(agents ?? [])].flatMap((w) => w.toLowerCase().split(",")).map((w) => w.trim()).filter(Boolean);
  if (!words.length) return null;
  return [...new Set(words.map((word) => {
    const tool = toolOf(word);
    if (!tool) throw new Error(`"${word}" isn't in the list: ${TOOLS.map((t) => t.command).join(", ")}.\nAny other agent: ${RUN} run -- <its command>`);
    return tool;
  }))];
}

/** A path as short as people would type it. */
function short(file: string, dir: string, home = homedir()): string {
  const inside = relative(dir, file);
  return !inside.startsWith("..") ? inside : file.startsWith(home + sep) ? join("~", relative(home, file)) : file;
}

/** Add agentreins to a project, for the tools you name or for every one that's here. Leaves every other setting and hook alone. */
export function init(opts: InitOptions): void {
  const dir = resolve(opts.dir), asked = named(opts), here = asked ? [] : TOOLS.filter((t) => isHere(t, opts.home)), done: [Tool, Done][] = [], failed: string[] = [];
  const project = plain(opts.project ?? basename(dir)), flag = portFlag(opts.port), everywhere = here.filter((t) => t.plugin?.home); // these change all your projects at once, so they have to be asked for
  if (!statSync(dir, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`there is no folder ${plain(dir)}`);
  const tools = asked ?? here.filter((t) => !everywhere.includes(t)), more = everywhere.map((t) => `${t.name} is on this computer too. That one works for all your projects at once: ${cmd(`${RUN} init --agent ${t.command}${flag}`)}`);
  if (!tools.length) throw new Error("found no agent it knows by name on this computer, so nothing is connected yet.\n\n" + [
    ...more, `Connect one anyway: ${cmd(`${RUN} init --agent ${TOOLS[0].command}${flag}`)}   (or ${list(TOOLS.slice(1).map((t) => t.command), "or")})`,
    `Any other agent, local or paid: ${cmd(`${RUN} run -- <its command>`)}`, `Your own: ${GUIDE}`].map((line) => `  ${line}`).join("\n"));
  for (const tool of tools) {
    try { done.push([tool, connect(tool, opts)]); } catch (err) { failed.push(plain((err as Error).message)); }
  }
  const hooks = done.filter(([tool]) => tool.hooks);
  if (hooks.length && spawnSync("curl", ["--version"]).error) console.warn(`agentreins needs curl to hear from ${list(hooks.map(([t]) => t.name))}, and it isn't installed. Install it, then start your agents again.`);

  if (done.length && done.every(([, d]) => !d.added && !d.updated)) {
    console.log(`${project} is already connected to ${list(done.map(([t]) => t.name))}`);
  } else if (done.length) {
    const only = done.length === 1 ? done[0][0] : null, untried = done.filter(([t]) => !t.tried), claude = done.some(([t]) => t.id === "claude-code"), names = list(done.map(([t]) => t.name));
    const first = done.flatMap(([{ then }]) => (then?.run ? [`${cmd(then.run)}  ${then.say}`] : [])), later = done.flatMap(([{ then }]) => (then && !then.run ? [then.say] : []));
    console.log(`\n  ${bold(done.every(([t]) => t.plugin?.home) ? `${names} is connected, for all your projects` : `${project} is connected to ${names}`)}\n`);
    rows(done.map(([tool, { files, added, updated }]) => [tool.name, `${short(files[files.length - 1], dir, opts.home)}  ${dim(added ? "added" : updated ? "updated" : "nothing to change")}`]));
    console.log(`\n  ${bold("Next")}\n`);
    rows([
      `${cmd(`${RUN}${flag}`)}  opens the office; leave it running`,
      ...first,
      `${list(done.map(([t]) => (onPath(t.command) ? cmd(t.command) : t.name)), "or")}  start ${only ? "it" : "them"} again in this project to pick up the change`,
      ...later,
      ...(claude ? [`${cmd(`${RUN} cost on${flag}`)}  optional, shows Claude Code's tokens and cost`] : []),
    ].map((text, i): [string, string] => [String(i + 1), text]));
    for (const line of more) console.log(`\n  ${line}`);
    if (untried.length) console.log(`\n  ${yellow("New")}  The part for ${list(untried.map(([t]) => t.name))} follows ${untried.length === 1 ? "its" : "their"} docs and wasn't tried with the real tool yet.`);
    console.log(`\n  ${dim(`If the office is closed, ${only ? only.name + " carries" : "your agents carry"} on as normal.`)}`);
    console.log(`  ${dim(`Another agent, or your own: ${RUN} run -- <its command>`)}`);
    console.log(`  ${dim(`Check that it works: ${RUN} doctor`)}`);
    console.log(`  ${dim(`Undo: ${RUN} remove${opts.shared ? " --shared" : ""}${done.some(([t]) => t.plugin?.home) ? ` --agent ${done.map(([t]) => t.command).join(",")}` : ""}`)}\n`);
  }
  if (failed.length) throw new Error(failed.join("\n"));
}

/** Take out only what agentreins added: for every tool in this project, or for the ones you name. */
export function remove(opts: Pick<InitOptions, "dir" | "shared" | "codex" | "agents" | "home">): void {
  const dir = resolve(opts.dir), tools = named(opts) ?? TOOLS.filter((t) => !t.plugin?.home && (!opts.shared || t.hooks?.shared)), failed: string[] = [];
  const gone: [string, string][] = [];
  for (const tool of tools) {
    try { gone.push(...disconnect(tool, opts).slice(-1).map((file): [string, string] => [tool.name, short(file, dir, opts.home)])); } catch (err) { failed.push(plain((err as Error).message)); }
  }
  const everywhere = gone.length && gone.every(([name]) => TOOLS.some((t) => t.name === name && t.plugin?.home));
  if (gone.length) { console.log(`\n  ${bold(`Removed agentreins from ${everywhere ? `${list(gone.map(([name]) => name))}, for all your projects` : basename(dir)}`)}\n`); rows(gone); console.log(); }
  else if (!failed.length) console.log(`Nothing of agentreins found in ${dir}`);
  for (const tool of TOOLS.filter((t) => t.plugin?.home || t.hooks?.shared)) {
    const [left] = look(tool, opts);
    if (left) console.log(`  ${tool.name} is still connected${tool.plugin?.home ? ", for all your projects" : ""}: ${short(left.file, dir, opts.home)}\n  Take that out too: ${cmd(`${RUN} remove ${tool.plugin?.home ? `--agent ${tool.command}` : "--shared"}`)}\n`);
  }
  if (failed.length) throw new Error(failed.join("\n"));
}
