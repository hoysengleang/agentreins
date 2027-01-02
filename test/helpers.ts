import { once } from "node:events";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mock } from "node:test";
import { startServer, type ServerOptions } from "../src/server/server.js";

const root = mkdtempSync(join(tmpdir(), "agentreins-test-"));
process.on("exit", () => {
  try { rmSync(root, { recursive: true, force: true }); } catch (err) {
    if (process.platform !== "win32") throw err; // Windows deletes no file that's open, like the history of an office in this process
  }
});

/** A fresh temp folder, deleted when the test process exits. */
export function tempDir(): string {
  return mkdtempSync(join(root, "t-"));
}

/** Makes a folder a git repository, as far as agentreins looks. */
export function gitRepo(dir: string): string {
  mkdirSync(join(dir, ".git"), { recursive: true });
  writeFileSync(join(dir, ".git", "HEAD"), "ref: refs/heads/main\n");
  return dir;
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

export async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await once(probe, "listening");
  const { port } = probe.address() as { port: number };
  probe.close();
  return port;
}

export type Res = { status: number; headers: Record<string, unknown>; body: string; json: () => any };

export const KEY = "the-key-of-this-office";

/** A real office on a free port, for tests that talk to it the way an agent does. */
export async function office(opts: Partial<ServerOptions> = {}) {
  const port = opts.port ?? (await freePort());
  const server = startServer({ host: "127.0.0.1", dbPath: ":memory:", defaultBudget: null, approveWait: 5, key: KEY, ...opts, port });
  if (!server.listening) await once(server, "listening");

  const call = (method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Res> => new Promise((resolve, reject) => {
    const text = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
    const req = request({ host: "127.0.0.1", port, method, path, headers: { host: `127.0.0.1:${port}`, authorization: "Bearer " + KEY, ...(text === undefined ? {} : { "content-type": "application/json" }), ...headers } }, (res) => {
      let got = "";
      res.setEncoding("utf8").on("data", (c) => (got += c)).on("end", () => resolve({ status: res.statusCode!, headers: res.headers, body: got, json: () => JSON.parse(got) }));
    });
    req.on("error", reject).end(text);
  });
  const get = async (path: string) => (await call("GET", path)).json();
  return {
    port, call, get,
    team: async (project: string, id?: string) => (await get(`/api/project?name=${encodeURIComponent(project)}`)).sessions.find((s: any) => !id || s.session_id === id),
    events: async (project: string) => ((await get(`/api/project?name=${encodeURIComponent(project)}`)).events as any[]).reverse(),
    /** Open the page's live stream, so questions are held for an answer. Returns how to close it. */
    async page(): Promise<() => void> {
      const req = request({ host: "127.0.0.1", port, path: "/stream?key=" + KEY, headers: { host: `127.0.0.1:${port}` } });
      req.end();
      const [res] = (await once(req, "response")) as [IncomingMessage];
      await once(res, "data");
      return () => req.destroy();
    },
    /** The next open question of a team. */
    async question(session_id: string): Promise<any> {
      for (let i = 0; i < 200; i++) {
        const q = (await get("/api/approvals")).find((x: any) => x.session_id === session_id);
        if (q) return q;
        await new Promise((r) => setTimeout(r, 10));
      }
      throw new Error("no question came");
    },
    close() { server.closeAllConnections(); server.close(); },
  };
}
