// The brakes: limits for each sub-agent, and noticing one that goes in circles.
// Pure rules only. src/hooks.ts applies them, src/store.ts keeps the numbers.
import { createHash } from "node:crypto";

/** Null means "not set here", 0 means "no limit". */
export type Limits = { usd: number | null; minutes: number | null; calls: number | null };
export type Use = { usd: number; minutes: number; calls: number };

export const NO_LIMITS: Limits = { usd: null, minutes: null, calls: null };

/** Own limits first, then the ones they fall back to. */
export function mergeLimits(own: Limits | undefined, fallback: Limits): Limits {
  return { usd: own?.usd ?? fallback.usd, minutes: own?.minutes ?? fallback.minutes, calls: own?.calls ?? fallback.calls };
}

const words = {
  usd: (n: number) => `$${n < 0.1 ? n : n.toFixed(2)}`,
  minutes: (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`,
  calls: (n: number) => `${n} tool ${n === 1 ? "call" : "calls"}`,
};

/** For example "$0.50, 10 minutes, 40 tool calls". Empty when there are no limits. */
export const describeLimits = (l: Limits) =>
  (["usd", "minutes", "calls"] as const).filter((k) => l[k]).map((k) => words[k](l[k]!)).join(", ");

/** How close a sub-agent is to its nearest limit: 1 or more means it's there. */
export function nearestLimit(use: Use, limits: Limits): { share: number; text: string } | null {
  let nearest: { share: number; text: string } | null = null;
  for (const k of ["usd", "minutes", "calls"] as const) {
    const max = limits[k];
    if (!max) continue;
    const share = use[k] / max;
    if (!nearest || share > nearest.share) nearest = { share, text: words[k](max) };
  }
  return nearest;
}

/** What a sub-agent has been told so far about its limit. */
export const LimitTalk = { nothing: 0, wrapUp: 1, reportNow: 2, lastChance: 3 } as const;
const WRAP_UP_AT = 0.8;
/** Calls an agent sent off together arrive within moments; only a later one means it read the message and carried on. */
const SAME_BREATH = 2;

export type LimitStep = { do: "advise" | "deny" | "stop"; stage: number; text: string; note: string };

/**
 * What to do when a sub-agent wants to use another tool. It's told to wrap up near the limit and to report at the
 * limit. It's stopped only if it ignores that twice: an agent that's cut off can't hand over what it found.
 */
export function limitStep(use: Use, limits: Limits, stage: number, told: number | null, now: number): LimitStep | null {
  const near = nearestLimit(use, limits);
  if (!near || near.share < WRAP_UP_AT) return null;
  if (near.share < 1) {
    if (stage >= LimitTalk.wrapUp) return null;
    const pct = Math.floor(near.share * 100);
    return {
      do: "advise", stage: LimitTalk.wrapUp, note: `Told to wrap up: ${pct}% of ${near.text} used`,
      text: `You have used ${pct}% of the limit the user set for you (${near.text}). Finish the most important part now, then report back.`,
    };
  }
  const reached = `Reached its limit of ${near.text}`, sameBreath = now - (told ?? 0) <= SAME_BREATH;
  const next = stage < LimitTalk.reportNow ? LimitTalk.reportNow : sameBreath ? stage : stage + 1;
  if (next > LimitTalk.lastChance) return { do: "stop", stage, text: reached, note: reached };
  return {
    do: "deny", stage: next, note: `${reached}, asked to report`,
    text: `You have reached the limit the user set for you (${near.text}), so no tool will run for you any more. ` +
      `Write your final report now, as plain text: what you found, what you changed and what is left to do.${next === LimitTalk.lastChance ? " One more tool call and you are stopped before you can report." : ""}`,
  };
}

/** How often the same call may be made, unless the user picks another number. */
export const DEFAULT_LOOP = 8;

/** Tools that are meant to be called again and again while something else finishes. */
const POLLING = /^(BashOutput|TaskOutput|TaskGet|TaskList|Monitor|ScheduleWakeup|AskUserQuestion|write_stdin|wait|wait_agent)$/;
const WRITING = /^(Edit|MultiEdit|Write|NotebookEdit|apply_patch)$/;
/** Shell commands that likely change files: a redirect (not to /dev/null), or a command that writes. */
const WRITING_COMMAND = /(^|[^0-9&>])>{1,2}(?!\s*\/dev\/null|&|>)|\bsed\s+(-\S+\s+)*-i|\b(tee|mv|cp|rm|patch|mkdir|touch)\s|\bgit\s+(apply|commit|checkout|merge|pull|rebase|reset|restore|stash)\b/;
/** How many recent calls are looked at, per repeat allowed. Three finds loops of up to three different calls. */
const WINDOW = 3;
const MAX_AGENTS = 1000;

/** Counts repeated calls per agent. Kept in memory, as short hashes. */
export class LoopWatch {
  private recent = new Map<string, string[]>();
  /** `max` is how many times the same call may be made before someone steps in. 0 turns this off. */
  constructor(readonly max: number) {}

  /** How often this agent has now made this exact call since it last changed a file. */
  count(agent: string, tool: string | undefined, input: unknown): number {
    if (!this.max || !tool || POLLING.test(tool)) return 0;
    const what = tool === "Bash" && typeof (input as any)?.command === "string" ? (input as any).command : JSON.stringify(input ?? null);
    const key = createHash("sha1").update(tool + "\0" + what).digest("base64").slice(0, 12);
    const list = this.recent.get(agent) ?? [];
    this.recent.delete(agent); // re-added below, so the map stays ordered by last use
    const writes = WRITING.test(tool) || (tool === "Bash" && WRITING_COMMAND.test(what));
    if (writes && !list.includes(key)) list.length = 0; // a new edit is progress
    list.push(key);
    if (list.length > this.max * WINDOW) list.shift();
    this.recent.set(agent, list);
    if (this.recent.size > MAX_AGENTS) this.recent.delete(this.recent.keys().next().value!);
    return list.filter((k) => k === key).length;
  }

  /** Start counting afresh for one agent, or for everyone whose key starts with `prefix`. */
  forget(prefix: string): void {
    for (const k of this.recent.keys()) if (k.startsWith(prefix)) this.recent.delete(k);
  }
}

/** Tries after the user (or nobody) said no, before the agent is stopped. */
const STUBBORN = 3;

/** What to do about the `n`th identical call when `max` are allowed. */
export function loopStep(n: number, max: number): "advise" | "ask" | "deny" | "stop" | null {
  if (!max || n < 1) return null;
  if (n >= max + STUBBORN) return "stop";
  if (n > max) return "deny";
  if (n === max) return "ask";
  return n === Math.max(2, Math.ceil(max / 2)) ? "advise" : null; // half way there, and at least one repeat
}

export const loopText = (n: number) =>
  `You have now made this exact call ${n} times without editing a file in between, so expect the same result again. ` +
  `Try another approach, or stop and report what is blocking you. If you are waiting for something, wait longer in a single command.`;
