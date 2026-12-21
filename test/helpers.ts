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

// A minimal protobuf writer for OTLP test fixtures.
function varint(n: bigint): Buffer {
  const out: number[] = [];
  let v = BigInt.asUintN(64, n);
  do {
    let b = Number(v & 0x7fn);
    v >>= 7n;
    if (v) b |= 0x80;
    out.push(b);
  } while (v);
  return Buffer.from(out);
}
export const pb = {
  varint: (no: number, n: bigint | number) => Buffer.concat([varint(BigInt(no * 8)), varint(BigInt(n))]),
  double: (no: number, n: number) => { const b = Buffer.alloc(8); b.writeDoubleLE(n); return Buffer.concat([varint(BigInt(no * 8 + 1)), b]); },
  bytes: (no: number, payload: Buffer | string) => {
    const b = Buffer.from(payload);
    return Buffer.concat([varint(BigInt(no * 8 + 2)), varint(BigInt(b.length)), b]);
  },
  msg: (no: number, ...parts: Buffer[]) => pb.bytes(no, Buffer.concat(parts)),
};

/** An OTLP ExportLogsServiceRequest in protobuf, one log record per attribute map. */
export function otlpProto(records: Record<string, string | number | boolean>[]): Buffer {
  const value = (v: string | number | boolean) =>
    typeof v === "string" ? pb.bytes(1, v)
      : typeof v === "boolean" ? pb.varint(2, v ? 1 : 0)
      : Number.isInteger(v) ? pb.varint(3, BigInt(v))
      : pb.double(4, v);
  const logRecords = records.map((r) => pb.msg(2, ...Object.entries(r).map(([k, v]) => pb.msg(6, pb.bytes(1, k), pb.msg(2, value(v))))));
  return pb.msg(1, pb.msg(2, ...logRecords));
}
