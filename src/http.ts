import type { IncomingMessage, ServerResponse } from "node:http";

export const MAX_BODY = 5 * 1024 * 1024;

export function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    const onData = (chunk: Buffer) => {
      size += chunk.length;
      if (size <= MAX_BODY) return void chunks.push(chunk);
      // Too big: stop keeping it, but drain the rest so the kept-alive connection stays usable.
      req.off("data", onData).resume();
      reject(new Error("body too large"));
    };
    req.on("data", onData).on("end", () => resolve(Buffer.concat(chunks))).on("error", reject);
  });
}

export async function readJson(req: IncomingMessage): Promise<any> {
  return JSON.parse((await readBody(req)).toString("utf8") || "{}");
}

export function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
}

export function sendText(res: ServerResponse, status: number, text: string): void {
  res.writeHead(status, { "content-type": "text/plain" }).end(text);
}
