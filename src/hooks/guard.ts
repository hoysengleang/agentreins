// The brakes: limits for each sub-agent, and noticing one that goes in circles.
// Pure rules only. hooks.ts applies them, src/store.ts keeps the numbers.
import { createHash } from "node:crypto";
import { resolve } from "node:path";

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
 * When its dollars are an `estimate`, they only get it told to wrap up: a guess shouldn't end anyone's work.
 */
export function limitStep(use: Use, limits: Limits, stage: number, told: number | null, now: number, estimate = false): LimitStep | null {
  const near = nearestLimit(use, estimate ? { ...limits, usd: null } : limits);
  if (!near || near.share < WRAP_UP_AT) {
    const guess = estimate && stage < LimitTalk.wrapUp ? nearestLimit(use, { ...NO_LIMITS, usd: limits.usd }) : null;
    if (!guess || guess.share < WRAP_UP_AT) return null;
    const pct = Math.floor(guess.share * 100);
    return {
      do: "advise", stage: LimitTalk.wrapUp, note: `Told to wrap up: about ${pct}% of ${guess.text} used (estimate)`,
      text: `By an estimate, you have used ${pct}% of the limit the user set for you (${guess.text}). Finish the most important part now, then report back.`,
    };
  }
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
const SHELL = /^(Bash|PowerShell)$/;
/** Shell commands that likely change files: a redirect (not to /dev/null), or a command that writes. */
const WRITING_COMMAND = /(^|[^0-9&>])>{1,2}(?!\s*\/dev\/null|&|>)|\bsed\s+(-\S+\s+)*-i|\b(tee|mv|cp|rm|patch|mkdir|touch)\s|\bgit\s+(apply|commit|checkout|merge|pull|rebase|reset|restore|stash(?!\s+(?:list|show)\b))\b/;
/** The same for Rust: `cargo add` and `cargo fmt` change files without a redirect. The bounds keep a huge command quick. */
const WRITING_CARGO = /\b(?:cargo\s+(?:[+-]\S+\s+){0,3}(?:add|remove|rm|update|fix|fmt|clippy\b(?=[^\n;&|]{0,200}--fix\b))|rustfmt)\b(?![^\n;&|]{0,200}--(?:check|dry-run)\b)/;
const QUOTED = /'[^']*'|"(?:\\.|[^"\\])*"/g;
/** How many recent calls are looked at, per repeat allowed. Three finds loops of up to three different calls. */
const WINDOW = 3;
const MAX_AGENTS = 1000;

const NEXT = String.raw`\s*(?:&&|\|\||;|\n)\s*`; // what separates one command from the next
/** A sleep, or an echo that only prints: no redirect, no command inside it. */
const FILLER = String.raw`(?:sleep[ \t]+[\d.]+[smh]?|echo(?:[ \t]+(?:"(?:[^"$\x60\\]|\$\?)*"|'[^']*'|[^\s"'$\x60\\;&|<>()]|\$\?)+)*)`;
const FILLER_FIRST = new RegExp(`^${FILLER}${NEXT}(?=\\S)`);
const FILLER_LAST = new RegExp(`(?<=\\S)${NEXT}${FILLER}$`);
const CD_FIRST = new RegExp(String.raw`^cd[ \t]+(?:"([^"$\x60\\]+)"|'([^']+)'|([^\s"'$\x60\\;&|<>()~*?-][^\s"'$\x60\\;&|<>()*?]*))\s*(?:&&|;|\n)\s*(?=\S)`);
/** Longer commands are compared as they are. */
const MAX_PEEL = 2000;

/** Drop a trailing unquoted shell comment so `# retry 2` doesn't make the same command look new. A multi-line command is left alone: a `#` on one line must not hide the commands on the lines after it. */
function stripComment(s: string): string {
  if (s.includes("\n")) return s;
  let quote: string | null = null;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quote) { if (c === "\\" && quote === '"') i++; else if (c === quote) quote = null; }
    else if (c === "'" || c === '"') quote = c;
    else if (c === "#" && i > 0 && /\s/.test(s[i - 1])) return s.slice(0, i).trimEnd();
  }
  return s;
}

/** Deterministic JSON string so reordered object keys hash identically. Only depth is capped (to stop the stack), never length or width: truncating would make two different inputs hash the same. */
function stableJson(v: unknown, depth = 0): string {
  if (!v || typeof v !== "object") return JSON.stringify(v ?? null);
  if (depth >= MAX_STABLE_DEPTH) return "\"[too deep]\"";
  if (Array.isArray(v)) return "[" + v.map((x) => stableJson(x, depth + 1)).join(",") + "]";
  const keys = Object.keys(v).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + stableJson((v as Record<string, unknown>)[k], depth + 1)).join(",") + "}";
}
const MAX_STABLE_DEPTH = 20;

/**
 * What a shell command really does, and where. A sleep, an echo, "2>&1" or a trailing comment around the same
 * command doesn't make it a new one. The folder does: the same tests in another package are another call.
 */
export function coreCommand(command: string, cwd = ""): string {
  let what = command.trim(), dir = cwd && resolve(cwd);
  if (what.length > MAX_PEEL) return `${dir}\0${what}`;
  what = stripComment(what);
  for (let before = ""; before !== what; ) {
    before = what;
    what = stripComment(what.replace(FILLER_FIRST, "").replace(FILLER_LAST, "").replace(/\s*2>&1$/, "").replace(/\s*;$/, ""));
    const cd = CD_FIRST.exec(what);
    if (cd) { dir = resolve(dir || "/", cd[1] ?? cd[2] ?? cd[3]); what = what.slice(cd[0].length); }
  }
  return `${dir}\0${what}`;
}

/** An agent's latest calls, and the brake that stepped in over one of them: its id in the history, and that call. */
type Recent = { calls: string[]; brake?: { id: number; call: string } };

/** Counts repeated calls per agent. Kept in memory, as short hashes. */
export class LoopWatch {
  private recent = new Map<string, Recent>();
  /** `max` is how many times the same call may be made before someone steps in. 0 turns this off. */
  constructor(readonly max: number) {}

  /**
   * How often this agent has now made this same call since it last changed a file. `cwd` is the folder it works in.
   * `lead` is who gave a sub-agent its work: a lead that tests after each sub-agent's edit isn't going in circles.
   * The other way round doesn't count, or a stuck sub-agent could go on for as long as its teammates edit.
   */
  count(agent: string, tool: string | undefined, input: unknown, cwd?: string, lead?: string): number {
    if (!this.max || !tool || POLLING.test(tool)) return 0;
    const command = SHELL.test(tool) && typeof (input as any)?.command === "string" ? (input as any).command as string : null;
    const key = createHash("sha1").update(tool + "\0" + (command != null ? coreCommand(command, cwd) : stableJson(input))).digest("base64").slice(0, 12);
    let mine = this.recent.get(agent) ?? { calls: [] };
    this.recent.delete(agent); // re-added below, so the map stays ordered by last use
    const bare = command?.replace(QUOTED, "");
    const writes = WRITING.test(tool) || (bare != null && (WRITING_COMMAND.test(bare) || WRITING_CARGO.test(bare)));
    if (writes && !mine.calls.includes(key)) { // a new edit is progress
      mine = { calls: [] };
      if (lead) this.recent.delete(lead);
    }
    mine.calls.push(key);
    if (mine.calls.length > this.max * WINDOW) mine.calls.shift();
    this.recent.set(agent, mine);
    if (this.recent.size > MAX_AGENTS) this.recent.delete(this.recent.keys().next().value!);
    return mine.calls.filter((k) => k === key).length;
  }

  /**
   * The brake this agent is still up against: it has made no progress since, and that call is still among its latest.
   * So advice, a question and a refusal over the same circle are one brake, also when two calls take turns in it.
   */
  brake(agent: string): number | undefined {
    const mine = this.recent.get(agent);
    return mine?.brake && mine.calls.slice(0, -1).includes(mine.brake.call) ? mine.brake.id : undefined;
  }

  /** Remember which brake stepped in over the call this agent made last. */
  setBrake(agent: string, id: number): void {
    const mine = this.recent.get(agent);
    if (mine) mine.brake = { id, call: mine.calls.at(-1)! };
  }

  /** Start counting afresh for one agent, or for everyone whose key starts with `prefix`. */
  forget(prefix: string): void {
    if (this.recent.delete(prefix)) return;
    const ns = prefix.endsWith(":") ? prefix : prefix + ":";
    for (const k of this.recent.keys()) if (k.startsWith(ns)) this.recent.delete(k);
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

/** Facts, not orders: Claude takes hook text that sounds like a system command for an attack and ignores it. */
export const loopText = (n: number) =>
  `This is the same call for the ${nth(n)} time, and you haven't edited a file in between, so the result is likely to be the same again. ` +
  `Waiting first or adding an echo still counts as the same call. What helps now is another approach, or a report of what is blocking you.`;

const nth = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
