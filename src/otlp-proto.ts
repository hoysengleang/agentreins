/**
 * Just enough protobuf to read an OTLP ExportLogsServiceRequest (http/protobuf), so agentreins
 * needs no protobuf library. It returns the same shape as the http/json export, with only the
 * parts `costsFromOtlp` reads: resourceLogs[].scopeLogs[].logRecords[].attributes[].
 *
 * Field numbers from opentelemetry-proto (collector/logs/v1, logs/v1, common/v1):
 *   ExportLogsServiceRequest.resource_logs = 1, ResourceLogs.scope_logs = 2, ScopeLogs.log_records = 2,
 *   LogRecord.attributes = 6, KeyValue.key = 1 / value = 2,
 *   AnyValue.string_value = 1 / bool_value = 2 / int_value = 3 / double_value = 4.
 */

type Field = { no: number; wire: number; varint?: bigint; bytes?: Buffer };

function* fields(buf: Buffer): Generator<Field> {
  let pos = 0;
  const varint = (): bigint => {
    let out = 0n;
    for (let shift = 0n; ; shift += 7n) {
      if (shift > 63n || pos >= buf.length) throw new Error("bad protobuf varint");
      const b = buf[pos++];
      out |= BigInt(b & 0x7f) << shift;
      if (!(b & 0x80)) return out;
    }
  };
  const take = (n: number): Buffer => {
    if (n < 0 || pos + n > buf.length) throw new Error("truncated protobuf");
    return buf.subarray(pos, (pos += n));
  };
  while (pos < buf.length) {
    const tag = Number(varint());
    const no = Math.floor(tag / 8), wire = tag % 8;
    if (wire === 0) yield { no, wire, varint: varint() };
    else if (wire === 1) yield { no, wire, bytes: take(8) };
    else if (wire === 2) yield { no, wire, bytes: take(Number(varint())) };
    else if (wire === 5) yield { no, wire, bytes: take(4) };
    else throw new Error(`unsupported protobuf wire type ${wire}`);
  }
}

/** The embedded messages (or strings) stored under field `no`. */
function sub(buf: Buffer, no: number): Buffer[] {
  const out: Buffer[] = [];
  for (const f of fields(buf)) if (f.no === no && f.wire === 2) out.push(f.bytes!);
  return out;
}

function anyValue(buf: Buffer): Record<string, unknown> {
  let v: Record<string, unknown> = {};
  for (const f of fields(buf)) {
    if (f.no === 1 && f.wire === 2) v = { stringValue: f.bytes!.toString("utf8") };
    else if (f.no === 2 && f.wire === 0) v = { boolValue: f.varint !== 0n };
    else if (f.no === 3 && f.wire === 0) v = { intValue: BigInt.asIntN(64, f.varint!).toString() };
    else if (f.no === 4 && f.wire === 1) v = { doubleValue: f.bytes!.readDoubleLE(0) };
  }
  return v;
}

function keyValue(buf: Buffer) {
  return { key: sub(buf, 1).at(-1)?.toString("utf8"), value: anyValue(sub(buf, 2).at(-1) ?? Buffer.alloc(0)) };
}

export function decodeOtlpLogs(buf: Buffer) {
  return {
    resourceLogs: sub(buf, 1).map((rl) => ({
      scopeLogs: sub(rl, 2).map((sl) => ({
        logRecords: sub(sl, 2).map((lr) => ({ attributes: sub(lr, 6).map(keyValue) })),
      })),
    })),
  };
}
