// How the command line talks to an office that's open.
import { randomUUID } from "node:crypto";
import { request } from "node:http";
import { word } from "../events/words.js";
import { proofOf, sameKey } from "./key.js";

/** Read something from the office, or send it something. Null when nobody answers, and {} for an answer that isn't an office's. */
export function ask(port: number, path: string, { key, send }: { key?: string | null; send?: string } = {}): Promise<any> {
  return new Promise((done) => {
    const req = request({ host: "127.0.0.1", port, path, method: send ? "POST" : "GET", headers: key ? { authorization: `Bearer ${key}` } : {}, agent: false, timeout: 3000 }, (res) => {
      let body = "";
      res.setEncoding("utf8").on("data", (part) => { body += part; if (body.length > 5e6) req.destroy(); }).on("error", () => done({})).on("close", () => {
        try { done(res.statusCode === 200 ? JSON.parse(body) ?? {} : {}); } catch { done({}); }
      });
    });
    req.on("timeout", () => req.destroy()).on("error", (err: NodeJS.ErrnoException) => done(err.code === "ECONNREFUSED" ? null : {})).end(send);
  });
}

/** What the office on this port says about itself, and whether it has our key. Ask this before sending the key itself. */
export async function health(port: number, key: string | null): Promise<{ app?: string; version?: string; ours: boolean } | null> {
  const nonce = randomUUID(), said = await ask(port, `/api/health?nonce=${nonce}`);
  return said && { app: word(said.app), version: word(said.version), ours: !!key && typeof said.proof === "string" && sameKey(said.proof, proofOf(key, port, nonce)) };
}

export const isOfficeOf = async (key: string, port: number): Promise<boolean> => (await health(port, key))?.ours === true;
