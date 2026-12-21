#!/usr/bin/env node
import { parseArgs } from "node:util";
import { homedir } from "node:os";
import { join } from "node:path";
import { readFileSync } from "node:fs";
import { init, remove } from "./init.js";
import { costOff, costOn } from "./cost.js";

// node:sqlite (used by the server) arrived in Node 22.13. Say so plainly instead of crashing on import.
const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`agentreins needs Node.js 22.13 or later; this is ${process.version}.`);
  process.exit(1);
}

const HELP = `agentreins: a live 3D office where you watch and stop your coding agents and their sub-agents.

Usage:
  npx agentreins [start]          Start the local server and open-office page
  npx agentreins init [dir]       Add hooks to a project's .claude/settings.local.json
  npx agentreins remove [dir]     Remove those hooks again
  npx agentreins cost on|off      Turn token and cost tracking on or off (~/.claude/settings.json)

Options:
  --port <n>       Port (default 7788, or AGENTREINS_PORT)
  --db <path>      History database (default ~/.agentreins/agentreins.db, or AGENTREINS_DB)
  --budget <usd>   start: default budget for each new session; agents stop when it's spent
  --approve-wait <s> start: how long a permission request waits for your answer in the office
                   while the page is open (default 90; 0 = always answer in the terminal)
  --shared         init/remove: use .claude/settings.json (committed, affects teammates)
  --project <name> init: project name shown in the office (default: folder name)
  -v, --version    Print version
  -h, --help       Print this help
`;

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    port: { type: "string" },
    db: { type: "string" },
    budget: { type: "string" },
    "approve-wait": { type: "string" },
    shared: { type: "boolean", default: false },
    project: { type: "string" },
    version: { type: "boolean", short: "v" },
    help: { type: "boolean", short: "h" },
  },
});

const [command = "start", arg] = positionals;
const port = Number(values.port ?? process.env.AGENTREINS_PORT ?? 7788);

try {
  if (values.help) {
    console.log(HELP);
  } else if (values.version) {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    console.log(pkg.version);
  } else if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`invalid port: ${values.port}`);
  } else if (command === "start") {
    const dbPath = values.db ?? process.env.AGENTREINS_DB ?? join(homedir(), ".agentreins", "agentreins.db");
    const budget = values.budget == null ? null : Number(values.budget);
    if (budget !== null && (!Number.isFinite(budget) || budget <= 0)) throw new Error(`invalid budget: ${values.budget}`);
    const approveWait = Number(values["approve-wait"] ?? 90);
    if (!Number.isInteger(approveWait) || approveWait < 0 || approveWait > 110) throw new Error("--approve-wait must be 0 to 110 seconds");
    // Node 22 and 24 call node:sqlite experimental on every run; hide that one warning, keep all others.
    const emitWarning = process.emitWarning;
    process.emitWarning = ((warning: string | Error, ...rest: any[]) =>
      String(warning).startsWith("SQLite is an experimental feature") ? undefined : (emitWarning as any).call(process, warning, ...rest)) as typeof process.emitWarning;
    const { startServer } = await import("./server.js");
    startServer({ port, host: "127.0.0.1", dbPath, defaultBudget: budget, approveWait });
  } else if (command === "init") {
    init({ dir: arg ?? ".", port, shared: values.shared, project: values.project });
  } else if (command === "remove") {
    remove({ dir: arg ?? ".", shared: values.shared });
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
