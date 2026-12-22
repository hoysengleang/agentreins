import { test } from "node:test";
import assert from "node:assert/strict";
import { decodeOtlpLogs } from "../../src/events/otlp-proto.js";
import { costsFromOtlp } from "../../src/events/normalize.js";
import { otlpProto, pb } from "../helpers.js";

const hex = (...parts: string[]) => Buffer.from(parts.join("").replace(/\s+/g, ""), "hex");
const ascii = (s: string) => Buffer.from(s).toString("hex");

test("decodes a hand-encoded OTLP logs request", () => {
  // Written out byte by byte from opentelemetry-proto, independent of the test encoder.
  const attr = (kvLen: string, key: string, value: string) => "32" + kvLen + "0a" + key + value;
  const logRecord =
    "09" + "0011223344556677" + // time_unix_nano (fixed64), skipped
    "1009" + // severity_number = 9 (varint), skipped
    attr("1b", "0a" + ascii("event.name"), "120d" + "0a0b" + ascii("api_request")) +
    attr("11", "0a" + ascii("session.id"), "1203" + "0a01" + ascii("s")) +
    attr("15", "08" + ascii("cost_usd"), "1209" + "21" + "000000000000e03f") + // double 0.5
    attr("12", "0c" + ascii("input_tokens"), "1202" + "1807"); // int 7
  const buf = hex(
    "0a71", // resource_logs, 113 bytes
    "0a00", // resource {}
    "126d", // scope_logs, 109 bytes
    "0a03 0a0178", // scope { name: "x" }
    "1266", // log_records, 102 bytes
    logRecord,
  );
  assert.equal(buf.length, 115);
  assert.deepEqual(decodeOtlpLogs(buf), {
    resourceLogs: [{ scopeLogs: [{ logRecords: [{ attributes: [
      { key: "event.name", value: { stringValue: "api_request" } },
      { key: "session.id", value: { stringValue: "s" } },
      { key: "cost_usd", value: { doubleValue: 0.5 } },
      { key: "input_tokens", value: { intValue: "7" } },
    ] }] }] }],
  });
});

test("protobuf and JSON exports give the same cost records", () => {
  const record = {
    "event.name": "api_request", "session.id": "s1", agent_id: "a1", model: "claude-sonnet-5",
    cost_usd: 0.0123, input_tokens: 1234567, output_tokens: 20, cache_read_tokens: 5, cache_creation_tokens: 0, "user.email": "x@example.com",
  };
  assert.deepEqual(costsFromOtlp(decodeOtlpLogs(otlpProto([record, { "event.name": "user_prompt", "session.id": "s1" }]))), [{
    session_id: "s1", agent_id: "a1", model: "claude-sonnet-5", cost_usd: 0.0123,
    input_tokens: 1234567, output_tokens: 20, cache_read_tokens: 5, cache_creation_tokens: 0,
  }]);
});

test("int64 and bool values decode like the JSON export", () => {
  const big = decodeOtlpLogs(otlpProto([{ a: 2 ** 40, b: true, c: false }]));
  assert.deepEqual(big.resourceLogs[0].scopeLogs[0].logRecords[0].attributes.map((a) => a.value), [
    { intValue: String(2 ** 40) }, { boolValue: true }, { boolValue: false },
  ]);
  const neg = decodeOtlpLogs(pb.msg(1, pb.msg(2, pb.msg(2, pb.msg(6, pb.bytes(1, "n"), pb.msg(2, pb.varint(3, -1n)))))));
  assert.deepEqual(neg.resourceLogs[0].scopeLogs[0].logRecords[0].attributes[0].value, { intValue: "-1" });
});

test("empty and unknown parts are fine; broken input throws", () => {
  assert.deepEqual(decodeOtlpLogs(Buffer.alloc(0)), { resourceLogs: [] });
  assert.deepEqual(decodeOtlpLogs(Buffer.concat([pb.varint(15, 3), pb.bytes(1, "")])), { resourceLogs: [{ scopeLogs: [] }] });
  assert.throws(() => decodeOtlpLogs(hex("0a05 0102")), /truncated/);
  assert.throws(() => decodeOtlpLogs(hex("0b")), /wire type/);
  assert.throws(() => decodeOtlpLogs(hex("08 ffffffffffffffffffff01")), /varint/);
});
