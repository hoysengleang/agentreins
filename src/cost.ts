import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { bold, dim, rows } from "./term.js";

/**
 * Claude Code ignores telemetry variables in a project's .claude/settings*.json, so cost tracking
 * has to be switched on in the user's own settings file. These are the only keys agentreins writes.
 */
function telemetryEnv(port: number): Record<string, string> {
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: "1",
    OTEL_LOGS_EXPORTER: "otlp",
    OTEL_METRICS_EXPORTER: "none",
    OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: `http://127.0.0.1:${port}/v1/logs`,
    OTEL_LOGS_EXPORT_INTERVAL: "2000",
  };
}

const OUR_ENDPOINT = /^http:\/\/127\.0\.0\.1:\d+\/v1\/logs$/;

export function userSettingsPath(): string {
  return join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "settings.json");
}

function read(file: string): any {
  if (!existsSync(file)) return {};
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    throw new Error(`${file} is not valid JSON. Fix it first; agentreins won't overwrite it.`);
  }
}

function isOurs(env: Record<string, unknown>): boolean {
  return typeof env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT === "string" && OUR_ENDPOINT.test(env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT);
}

export function costOn(port: number, file = userSettingsPath()): void {
  const settings = read(file);
  const env: Record<string, unknown> = (settings.env ??= {});
  const wanted = telemetryEnv(port);

  // Someone else's telemetry setup: leave it alone rather than redirect it.
  if (!isOurs(env)) {
    const theirs = Object.keys(env).filter((k) => k.startsWith("OTEL_") || k === "CLAUDE_CODE_ENABLE_TELEMETRY");
    const shell = Object.keys(process.env).filter((k) => k.startsWith("OTEL_EXPORTER_OTLP"));
    if (theirs.length || shell.length) {
      throw new Error(
        `you already have telemetry set up (${[...theirs, ...shell].join(", ")}). agentreins won't change it.\n` +
          `To use both, point a collector at http://127.0.0.1:${port}/v1/logs over http/json or http/protobuf.`,
      );
    }
  }

  Object.assign(env, wanted);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log(`\n  ${bold("Cost tracking is on")}. Restart Claude Code to apply.\n`);
  console.log(`  Added to ${file}:`);
  rows(Object.entries(wanted));
  console.log(`\n  Numbers go to agentreins on this computer only. It keeps model, tokens and cost per agent,`);
  console.log(`  and ignores sessions from projects without 'init'.`);
  console.log(`\n  ${dim("Undo: npx agentreins cost off")}\n`);
}

export function costOff(file = userSettingsPath()): void {
  const settings = read(file);
  const env = settings.env as Record<string, unknown> | undefined;
  if (!env || !isOurs(env)) {
    console.log(`agentreins cost tracking isn't set in ${file}; nothing to remove.`);
    return;
  }
  for (const k of Object.keys(telemetryEnv(0))) delete env[k];
  if (Object.keys(env).length === 0) delete settings.env;
  writeFileSync(file, JSON.stringify(settings, null, 2) + "\n");
  console.log(`Cost tracking off. Removed agentreins telemetry settings from ${file}. Restart Claude Code to apply.`);
}
