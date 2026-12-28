import type { ServerResponse } from "node:http";

/** The office pages that are open right now, each on its own live stream (Server-Sent Events). */
export class Pages {
  private open = new Map<ServerResponse, ReturnType<typeof setInterval>>();

  get watching(): boolean {
    return this.open.size > 0;
  }

  private drop(res: ServerResponse): void {
    const ping = this.open.get(res);
    if (!ping) return;
    clearInterval(ping);
    this.open.delete(res);
  }

  private write(res: ServerResponse, chunk: string): void {
    if (res.writableEnded || res.destroyed) return this.drop(res);
    try {
      res.write(chunk);
    } catch {
      this.drop(res);
    }
  }

  add(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    const ping = setInterval(() => this.write(res, ": ping\n\n"), 25_000);
    this.open.set(res, ping);
    res.on("close", () => this.drop(res));
    res.on("error", () => this.drop(res));
    this.write(res, ": connected\n\n");
  }

  /** Tell every page that something changed. */
  send(msg: object): void {
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const res of [...this.open.keys()]) this.write(res, line);
  }

  close(): void {
    for (const res of [...this.open.keys()]) {
      this.drop(res);
      if (!res.writableEnded && !res.destroyed) res.end();
    }
  }
}
