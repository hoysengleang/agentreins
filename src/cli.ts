#!/usr/bin/env node
import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";
import { init, remove } from "./setup/init.js";
import { costOff, costOn } from "./setup/cost.js";
import { doctor } from "./setup/doctor.js";
import { DEFAULT_LOOP } from "./hooks/guard.js";
import { DEFAULT_PORT, RUN, version } from "./term.js";
import { TOOLS } from "./tools.js";

// node:sqlite (used by the server) arrived in Node 22.13. Say so plainly instead of crashing on import.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`agentreins needs Node.js 22.13 or later; this is ${process.version}.`);
  process.exit(1);
}

const HELP = `agentreins: see every sub-agent, and stop the one that's running away.

Usage:
  ${RUN} [start]          Open the office: a page on this computer
  ${RUN} init [dir]       Connect a project: every agent tool it finds on this computer
  ${RUN} remove [dir]     Disconnect it again
  ${RUN} run -- <command> Run any other agent and see it in the office, for example: run -- aider
  ${RUN} cost on|off      Claude Code: turn token and cost tracking on or off (~/.claude/settings.json)
  ${RUN} doctor [dir]     Check that a project's agents really reach the office
  ${RUN} report [dir]     A project's last days in short: work, cost, and brakes right or wrong

Brakes (start). You can change the first four per project, team or agent in the office:
  --budget <usd>         Stop a team when it has spent this much
  --agent-budget <usd>   Limit for each sub-agent: dollars,
  --agent-minutes <n>      minutes of work,
  --agent-calls <n>        and tool calls
  --loop <n>             Ask you when an agent makes the same call n times (default 8; 0 = off)
  --approve-wait <s>     How long a question waits for you in the office (default 90; 0 = don't wait)

Options:
  --port <n>             Port (default 7788, or AGENTREINS_PORT)
  --db <path>            History (default ~/.agentreins/agentreins.db, or AGENTREINS_DB)
  --project <name>       init, run: name shown in the office (default: folder name). report: which project
  --name <name>          run: what to call the agent (default: its command)
  --days <n>             report: how far back, up to 30 days (default 14)
  --agent <names>        init, remove: only these, like claude,codex,opencode. One of ${TOOLS.map((t) => t.command).slice(0, 5).join(", ")},
                           ${TOOLS.map((t) => t.command).slice(5).join(", ")}
  --codex                The same as --agent codex
  --shared               init, remove: use the settings file that's committed and affects teammates (claude, droid)
  -v, --version          Print version
  -h, --help             Print this help

No agents running yet? Start it and add /?demo to the address.
`;

const OPTIONS = {
  port: { type: "string" },
  db: { type: "string" },
  budget: { type: "string" },
  "agent-budget": { type: "string" },
  "agent-minutes": { type: "string" },
  "agent-calls": { type: "string" },
  loop: { type: "string" },
  "approve-wait": { type: "string" },
  agent: { type: "string", multiple: true },
  codex: { type: "boolean", default: false },
  shared: { type: "boolean", default: false },
  project: { type: "string" },
  name: { type: "string" },
  days: { type: "string" },
  version: { type: "boolean", short: "v" },
  help: { type: "boolean", short: "h" },
} as const;

/** `run aider --model x`: what follows `run` belongs to that command, with or without -- in front of it. */
function split(args: string[]): [ours: string[], theirs: string[]] {
  const words = parseArgs({ args, options: OPTIONS, allowPositionals: true, strict: false, tokens: true }).tokens.filter((t) => t.kind === "positional");
  const at = words[0]?.value === "run" ? words[1]?.index ?? args.length : args.length;
  return [args.slice(0, at), args.slice(at)];
}
const [ours, theirs] = split(process.argv.slice(2));

function readArgs() {
  try {
    return parseArgs({ args: ours, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    console.error(`agentreins: ${(err as Error).message.split(". ")[0]}\nSee every option with: ${RUN} --help`);
    process.exit(1);
  }
}

const { values, positionals } = readArgs();
const [command = "start", arg] = positionals;

type Rule = [ok: (n: number) => boolean, words: string];
const ABOVE_0: Rule = [(n) => n > 0, "a number above 0"];
const COUNT: Rule = [(n) => n > 0 && Number.isInteger(n), "a whole number above 0"];
const upTo = (max: number): Rule => [(n) => n >= 0 && n <= max && Number.isInteger(n), `a whole number from 0 to ${max}`];

/** A number option, or null when it isn't given. */
function number(name: "budget" | "agent-budget" | "agent-minutes" | "agent-calls" | "loop" | "approve-wait" | "days", [ok, words]: Rule): number | null {
  const text = values[name], n = Number(text);
  if (text == null) return null;
  if (!text.trim() || !Number.isFinite(n) || !ok(n)) throw new Error(`--${name} must be ${words}`);
  return n;
}
/** Node 22 and 24 call node:sqlite experimental on every run; hide that one warning, keep all others. */
function hideSqliteWarning(): void {
  const emitWarning = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: any[]) =>
    String(warning).startsWith("SQLite is an experimental feature") ? undefined : (emitWarning as any).call(process, warning, ...rest)) as typeof process.emitWarning;
}
const dbPath = values.db ?? process.env.AGENTREINS_DB ?? join(homedir(), ".agentreins", "agentreins.db");
const givenPort = values.port ?? process.env.AGENTREINS_PORT;
const port = Number(givenPort ?? DEFAULT_PORT);

try {
  if (values.help) {
    console.log(HELP);
  } else if (values.version) {
    console.log(version());
  } else if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid port: ${values.port}`);
  } else if (command === "start") {
    const options = {
      port, host: "127.0.0.1", dbPath, defaultBudget: number("budget", ABOVE_0),
      agentLimits: { usd: number("agent-budget", ABOVE_0), minutes: number("agent-minutes", ABOVE_0), calls: number("agent-calls", COUNT) },
      loop: number("loop", upTo(1000)) ?? DEFAULT_LOOP,
      approveWait: number("approve-wait", upTo(110)) ?? 90,
    };
    hideSqliteWarning();
    const { startServer } = await import("./server/server.js"), { officeKey } = await import("./server/key.js");
    startServer({ ...options, key: officeKey() });
  } else if (command === "init") {
    init({ dir: arg ?? ".", port, shared: values.shared, codex: values.codex, agents: values.agent, project: values.project });
  } else if (command === "remove") {
    remove({ dir: arg ?? ".", shared: values.shared, codex: values.codex, agents: values.agent });
  } else if (command === "run") {
    if (!theirs.length) throw new Error(`say what to run, for example: ${RUN} run -- aider`);
    const { run } = await import("./run.js");
    process.exitCode = await run({ command: theirs, port, name: values.name, project: values.project });
  } else if (command === "doctor") {
    if (!(await doctor({ dir: arg ?? ".", port: givenPort == null ? undefined : port }))) process.exitCode = 1;
  } else if (command === "report") {
    const days = number("days", [(n) => n >= 1 && n <= 30 && Number.isInteger(n), "a whole number from 1 to 30"]) ?? 14; // events are kept for 30 days
    hideSqliteWarning();
    const { report } = await import("./report.js");
    if (!report({ dbPath, dir: arg ?? ".", project: values.project, days })) process.exitCode = 1;
  } else if (command === "cost" && arg === "on") {
    costOn(port);
  } else if (command === "cost" && arg === "off") {
    costOff();
  } else {
    console.error(`Unknown command: ${[command, arg].filter(Boolean).join(" ")}\n\n${HELP}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error(`agentreins: ${(err as Error).message}`);
  process.exitCode = 1;
}
