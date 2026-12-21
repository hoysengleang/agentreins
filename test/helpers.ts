import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";

const root = mkdtempSync(join(tmpdir(), "agentreins-test-"));
process.on("exit", () => rmSync(root, { recursive: true, force: true }));

/** A fresh temp folder, deleted when the test process exits. */
export function tempDir(): string {
  return mkdtempSync(join(root, "t-"));
}

/** Silence the CLI's console output for the rest of the test file. */
export function quiet(): void {
  mock.method(console, "log", () => {});
  mock.method(console, "warn", () => {});
  mock.method(console, "error", () => {});
}
