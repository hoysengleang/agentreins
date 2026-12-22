import type { ServerResponse } from "node:http";

/** The office pages that are open right now, each on its own live stream (Server-Sent Events). */
export class Pages {
  private open = new Set<ServerResponse>();

  get watching(): boolean {
    return this.open.size > 0;
  }

  add(res: ServerResponse): void {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    res.write(": connected\n\n");
    this.open.add(res);
    const ping = setInterval(() => res.write(": ping\n\n"), 25_000);
    res.on("close", () => {
      clearInterval(ping);
      this.open.delete(res);
    });
  }

  /** Tell every page that something changed. */
  send(msg: object): void {
    const line = `data: ${JSON.stringify(msg)}\n\n`;
    for (const res of this.open) res.write(line);
  }

  close(): void {
    for (const res of this.open) res.end();
  }
}
