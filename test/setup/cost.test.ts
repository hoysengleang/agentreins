import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { costOff, costOn } from "../../src/setup/cost.js";
import { quiet, tempDir } from "../helpers.js";

quiet();

// costOn refuses when the shell already exports an OTLP endpoint; keep the test run independent of that.
for (const k of Object.keys(process.env)) if (k.startsWith("OTEL_EXPORTER_OTLP")) delete process.env[k];

let file: string;
beforeEach(() => {
  file = join(tempDir(), "settings.json");
});
const read = () => JSON.parse(readFileSync(file, "utf8"));

const OURS = {
  CLAUDE_CODE_ENABLE_TELEMETRY: "1",
  OTEL_LOGS_EXPORTER: "otlp",
  OTEL_METRICS_EXPORTER: "none",
  OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: "http/json",
  OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "http://127.0.0.1:7788/v1/logs",
  OTEL_LOGS_EXPORT_INTERVAL: "2000",
};

test("cost on adds the six telemetry keys and keeps the rest", () => {
  writeFileSync(file, JSON.stringify({ theme: "dark", env: { FOO: "bar" } }));
  costOn(7788, file);
  assert.deepEqual(read(), { theme: "dark", env: { FOO: "bar", ...OURS } });
});

test("cost on creates the settings file if there is none", () => {
  costOn(7788, file);
  assert.deepEqual(read(), { env: OURS });
});

test("cost on again with a new port updates the endpoint", () => {
  costOn(7788, file);
  costOn(9000, file);
  assert.equal(read().env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, "http://127.0.0.1:9000/v1/logs");
});

test("cost on refuses to touch someone else's telemetry", () => {
  const before = JSON.stringify({ env: { OTEL_EXPORTER_OTLP_ENDPOINT: "https://collector.example.com" } });
  writeFileSync(file, before);
  assert.throws(() => costOn(7788, file), /already have telemetry/);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("cost on refuses when the shell exports an OTLP endpoint", () => {
  process.env.OTEL_EXPORTER_OTLP_ENDPOINT = "https://collector.example.com";
  try {
    assert.throws(() => costOn(7788, file), /OTEL_EXPORTER_OTLP_ENDPOINT/);
    assert.equal(existsSync(file), false);
  } finally {
    delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
  }
});

test("cost off removes only what cost on added", () => {
  writeFileSync(file, JSON.stringify({ theme: "dark", env: { FOO: "bar" } }));
  costOn(7788, file);
  costOff(file);
  assert.deepEqual(read(), { theme: "dark", env: { FOO: "bar" } });
});

test("cost off drops an empty env block", () => {
  costOn(7788, file);
  costOff(file);
  assert.deepEqual(read(), {});
});

test("cost off leaves someone else's telemetry alone", () => {
  const before = JSON.stringify({ env: { CLAUDE_CODE_ENABLE_TELEMETRY: "1", OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: "https://collector.example.com/v1/logs" } });
  writeFileSync(file, before);
  costOff(file);
  assert.equal(readFileSync(file, "utf8"), before);
});

test("atomic writes preserve file mode and leave no temp files behind", () => {
  writeFileSync(file, JSON.stringify({ theme: "dark" }));
  chmodSync(file, 0o600);
  costOn(7788, file);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(file)), ["settings.json"]);
  costOff(file);
  if (process.platform !== "win32") assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dirname(file)), ["settings.json"]);
});
