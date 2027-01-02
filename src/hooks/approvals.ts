import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { AgentEvent } from "../events/normalize.js";
import { hideSecrets } from "../events/secrets.js";
import type { Pages } from "../server/pages.js";
import type { Store } from "../store.js";
import { complain } from "../term.js";
import type { Shown } from "./request.js";

export const STOPPED = "Stopped from agentreins";

/** Something an agent wants the user to decide. The page shows these as cards. Of `always` it gets only the label. */
export type Question = Shown & {
  /** "permission": the coding tool asks before a risky step. "loop": agentreins asks about a call that keeps repeating. */
  kind: "permission" | "loop";
  session_id: string; agent_id: string; agent_type?: string; project: string;
  tool?: string;
  /** The event's own line: short, and without passwords. The only part that's saved. */
  summary?: string;
  /** How often a repeated call was made. */
  times?: number;
};

/** "none" means nobody answered here in time, or the user wants to answer in the terminal. */
export type Choice = "allow" | "always" | "deny" | "none" | "stop";
export type Answer = { choice: Choice; message?: string };

type Held = Question & { id: string; created: number; expires: number; settle: (a: Answer) => void };

/** Questions held open while the user decides in the office. Kept in memory only. */
export class Approvals {
  private held = new Map<string, Held>();
  constructor(private store: Store, private pages: Pages, private waitSeconds: number) {}

  /** Is there anyone to ask? */
  get open(): boolean {
    return this.waitSeconds > 0 && this.pages.watching;
  }

  /** What the page may see: everything except how to answer. */
  list(project?: string) {
    return [...this.held.values()]
      .filter((q) => !project || q.project === project)
      .map(({ settle: _, always, ...q }) => ({ ...q, always: always && { label: always.label } }));
  }

  /**
   * Wait for the user's answer. `res` is the hook's connection: if the tool hangs up, the question is dropped.
   * `atMost`: some agents can't wait as long as the user set.
   */
  ask(question: Question, res: ServerResponse, atMost = this.waitSeconds): Promise<Answer> {
    return new Promise((resolve) => {
      const now = Date.now() / 1000, id = randomUUID(), seconds = Math.min(this.waitSeconds, Math.max(0, atMost));
      let timer: NodeJS.Timeout;
      const settle = (answer: Answer) => {
        if (!this.held.delete(id)) return;
        clearTimeout(timer);
        res.off("close", drop);
        resolve(answer);
        try { this.record(question, answer); } catch (err) { complain("can't save your answer", err); } // the agent has it, and that's what counts
        this.pages.send({ kind: "approval" });
      };
      const drop = () => { if (!res.writableEnded) settle({ choice: "none" }); };
      timer = setTimeout(() => settle({ choice: "none" }), seconds * 1000);
      res.on("close", drop);
      this.held.set(id, { ...question, id, created: now, expires: now + seconds, settle });
      this.pages.send({ kind: "approval" });
    });
  }

  /** Settle everything still held, so a shutdown never leaves a hook waiting for an answer. */
  close(): void {
    for (const q of [...this.held.values()]) q.settle({ choice: "none" });
  }

  /** The user's answer from the page. Returns what went wrong, if anything. */
  answer(id: unknown, choice: unknown, message?: string): { status: number; error: string } | null {
    const q = typeof id === "string" ? this.held.get(id) : undefined;
    if (!q) return { status: 404, error: "that request was already answered or has expired" };
    if (choice === "terminal") choice = "none";
    if (choice !== "allow" && choice !== "always" && choice !== "deny" && choice !== "none") return { status: 400, error: "bad choice" };
    if (choice === "always" && !q.always) return { status: 400, error: "no always-allow option for this request" };
    q.settle({ choice, message: message?.trim() || undefined });
    return null;
  }

  /** Settle everything an agent, or a whole session, is waiting for, because it's being stopped. */
  stop(session_id: string, agent_id?: string): void {
    for (const q of [...this.held.values()]) if (q.session_id === session_id && (!agent_id || q.agent_id === agent_id)) q.settle({ choice: "stop" });
  }

  private record(q: Question, { choice, message }: Answer): void {
    if (choice === "none" && q.kind === "permission") return; // the terminal takes over from here
    const yes = choice === "allow" || choice === "always";
    const ev: AgentEvent = {
      v: 0, ts: Date.now() / 1000, source: "agentreins", project: q.project, session_id: q.session_id, agent_id: q.agent_id,
      agent_type: q.agent_type, type: "approval", tool: q.tool, summary: q.summary, decision: choice === "stop" ? "stop" : yes ? "allow" : "deny",
      reason: choice === "always" ? `Always allow ${q.always?.label ?? ""}`.trim() : choice === "stop" ? STOPPED : choice === "none" ? "Nobody answered, so it was told to try something else" : message,
    };
    if (ev.reason) ev.reason = hideSecrets(ev.reason).slice(0, 600);
    ev.id = this.store.record(ev, null);
    this.pages.send({ kind: "event", event: ev });
  }
}
