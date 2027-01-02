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
const POLLING = /^(BashOutput|TaskOutput|TaskGet|TaskList|Monitor|ScheduleWakeup|AskUserQuestion|write_stdin)$|(?:^|_)wait(?:_|$)|^(?!mcp__)\w*(?:wait_agent|list_agents)$/; // Codex glues a group's name in front: multi_agent_v1wait_agent
/** Tools that work on the project's files. All others, like MCP's, act on something out there that can change by itself. */
const INSIDE = /^(Bash|PowerShell|Read|Write|Edit|MultiEdit|NotebookEdit|NotebookRead|apply_patch|Grep|Glob|LS|LSP|WebFetch|WebSearch|Agent|Task|Skill|ToolSearch|TodoRead|TodoWrite)$/;
/** Outside tools that edit: mcp__serena__replace_symbol_body, mcp__filesystem__write_file. */
const WRITING_OUTSIDE = /(?:^|[^a-z])(?:write|edit|replace|insert|append|patch|apply|create|delete|remove|rename|move)/i;
const WRITING = /^(Edit|MultiEdit|Write|NotebookEdit|apply_patch)$/;
const SHELL = /^(Bash|PowerShell)$/;
/** Shell commands that likely change files: a redirect (not to /dev/null), or a command that writes. Codex edits with apply_patch in the shell when it doesn't know the model. */
const WRITING_COMMAND = /(^|[^0-9&>])>{1,2}(?!\s*\/dev\/null|&|>)|\bsed\s+(-\S+\s+){0,9}-i|\b(tee|mv|cp|rm|patch|apply_patch|mkdir|touch)\s|\bgit\s+(apply|commit|checkout|merge|pull|rebase|reset|restore|stash(?!\s+(?:list|show)\b))\b/;
/** The same for Rust: `cargo add` and `cargo fmt` change files without a redirect. The bounds keep a huge command quick. */
const WRITING_CARGO = /\b(?:cargo\s+(?:[+-]\S+\s+){0,3}(?:add|remove|rm|update|fix|fmt|clippy\b(?=[^\n;&|]{0,200}--fix\b))|rustfmt)\b(?![^\n;&|]{0,200}--(?:check|dry-run)\b)/;
/** How many recent calls are looked at, per repeat allowed, whatever else happens in between. */
const WINDOW = 3;
/** A longer circle only counts when it's exact: the same calls in the same order, up to this many. */
const LONGEST = 12;
/** How many different calls are remembered per agent, and what the outside ones answered. */
const MAX_KNOWN = 500;
const MAX_AGENTS = 1000;
/** Tries after the user (or nobody) said no, before the agent is stopped. */
const STUBBORN = 3;
/** A longer answer, like a picture, is compared as it is. */
const MAX_ANSWER = 200_000;
/** What differs in every answer and is no news: dates, times, how long it took, and ids. Other numbers are, like 40% and then 50%. */
const MOMENT = /\d{4}-\d\d-\d\d|\b\d{1,2}:\d\d(?::\d\d)?(?:\.\d+)?|\b\d+(?:\.\d+)?\s?(?:ms|s|secs?|seconds?|m|mins?|minutes?|h|hours?)\b|\b\d{10,}\b|[\da-f-]{8,}/gi;
/** Stands for the answer of a call that failed. */
const FAILED = "";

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

/** Calls to an outside tool start with this, so they can be told apart. */
const OUT = "~";

type Recent = {
  /** Its latest calls since it last made progress. */
  calls: string[];
  /** Every call it has made, also before that: an edit it made earlier isn't a new one. */
  known: Set<string>;
  /** What outside tools answered last. */
  answers: Map<string, string>;
  /** The calls it has had advice about. */
  advised: Set<string>;
  /** The brake that stepped in over one of them: its id in the history, and that call. */
  brake?: { id: number; call: string };
};

const sha = (text: string) => createHash("sha1").update(text).digest("base64").slice(0, 12);

function keyOf(tool: string, input: unknown, cwd?: string): string {
  const command = commandOf(tool, input);
  return (INSIDE.test(tool) ? "" : OUT) + sha(tool + "\0" + (command != null ? coreCommand(command, cwd) : stableJson(input)));
}
const commandOf = (tool: string, input: any): string | null => (SHELL.test(tool) && typeof input?.command === "string" ? input.command : null);

/** A command without what stands in quotes. Goes through it once: a pattern for this takes seconds for a long command with many \\" in it. */
function unquoted(command: string): string {
  const open = new Set(["'", '"']); // kinds of quotes that may still have a partner further on
  let out = "", from = 0;
  for (let i = 0; i < command.length; i++) {
    const c = command[i];
    if (c === "\\") { i++; continue; }
    if (!open.has(c)) continue;
    let end = i + 1;
    while (end < command.length && command[end] !== c) end += c === '"' && command[end] === "\\" ? 2 : 1;
    if (end >= command.length) { open.delete(c); continue; }
    out += command.slice(from, i);
    from = end + 1;
    i = end;
  }
  return out + command.slice(from);
}

function changesFiles(tool: string, input: unknown): boolean {
  const command = commandOf(tool, input), bare = command && unquoted(command);
  return WRITING.test(tool) || (!INSIDE.test(tool) && WRITING_OUTSIDE.test(tool.replace(/^mcp__.*?__/, "").replace(/([a-z])([A-Z])/g, "$1_$2"))) || (bare != null && (WRITING_COMMAND.test(bare) || WRITING_CARGO.test(bare)));
}

/** It got somewhere, so what it did before no longer counts. Without a new edit that's only true for what it does outside, if that works. */
function progress(mine: Recent, edited: boolean): void {
  const over = (call: string) => edited || (call.startsWith(OUT) && mine.answers.get(call) !== FAILED);
  mine.calls = mine.calls.filter((call) => !over(call));
  for (const call of mine.advised) if (over(call)) mine.advised.delete(call);
  if (mine.brake && over(mine.brake.call)) mine.brake = undefined;
}

/** Counts repeated calls per agent. Kept in memory, as short hashes. */
export class LoopWatch {
  private recent = new Map<string, Recent>();
  /** `max` is how many times the same call may be made before someone steps in. 0 turns this off. */
  constructor(readonly max: number) {}

  /**
   * How often this agent has now made this same call without getting anywhere. `cwd` is the folder it works in.
   * A new edit is progress. Making an old one again isn't, or an agent could edit, test, undo and test for ever.
   * Outside tools answer differently as the world changes, so for them anything new it does is progress too:
   * looking at a page after each click isn't going in circles.
   * `lead` is who gave a sub-agent its work: a lead that tests after each sub-agent's edit isn't going in circles.
   * The other way round doesn't count, or a stuck sub-agent could go on for as long as its teammates edit.
   */
  count(agent: string, tool: string | undefined, input: unknown, cwd?: string, lead?: string): number {
    if (!this.max || !tool || POLLING.test(tool)) return 0;
    const key = keyOf(tool, input, cwd), mine: Recent = this.recent.get(agent) ?? { calls: [], known: new Set(), answers: new Map(), advised: new Set() };
    this.recent.delete(agent); // re-added below, so the map stays ordered by last use
    if (!mine.known.has(key)) {
      const edited = changesFiles(tool, input);
      progress(mine, edited);
      if (edited && lead) this.recent.delete(lead);
    }
    mine.known.delete(key); // the same here
    mine.known.add(key);
    if (mine.known.size > MAX_KNOWN) mine.known.delete(mine.known.values().next().value!);
    mine.calls.push(key);
    if (mine.calls.length > (this.max + STUBBORN) * LONGEST) mine.calls.shift();
    this.recent.set(agent, mine);
    if (this.recent.size > MAX_AGENTS) this.recent.delete(this.recent.keys().next().value!);
    return Math.max(this.near(mine).filter((k) => k === key).length, rounds(mine.calls));
  }

  /** What a call gave back. An outside tool that answers something new shows that the agent is getting somewhere. */
  answered(agent: string, tool: string | undefined, input: unknown, answer: unknown): void {
    if (answer == null) return;
    const text = JSON.stringify(answer) ?? "";
    this.note(agent, tool, input, sha(text.length > MAX_ANSWER ? text : text.replace(MOMENT, "#")));
  }

  /** A call failed. Whatever else the agent does, calling the same again and failing again is no progress. */
  failed(agent: string, tool: string | undefined, input: unknown): void {
    this.note(agent, tool, input, FAILED);
  }

  private note(agent: string, tool: string | undefined, input: unknown, now: string): void {
    const mine = this.recent.get(agent);
    if (!mine || !tool || INSIDE.test(tool) || POLLING.test(tool)) return;
    const key = keyOf(tool, input), before = mine.answers.get(key);
    mine.answers.delete(key);
    mine.answers.set(key, now);
    if (mine.answers.size > MAX_KNOWN) mine.answers.delete(mine.answers.keys().next().value!);
    if (before && now && before !== now) progress(mine, false);
  }

  /** Whether the call this agent made last still needs advice. Once is enough, until it makes progress. */
  needsAdvice(agent: string): boolean {
    const mine = this.recent.get(agent), call = mine?.calls.at(-1);
    return !!call && !mine!.advised.has(call) && !!mine!.advised.add(call);
  }

  private near = (mine: Recent) => mine.calls.slice(-this.max * WINDOW);

  /**
   * The brake this agent is still up against: it has made no progress since, and that call is still among its latest.
   * So advice, a question and a refusal over the same circle are one brake, also when two calls take turns in it.
   */
  brake(agent: string): number | undefined {
    const mine = this.recent.get(agent);
    return mine?.brake && this.near(mine).slice(0, -1).includes(mine.brake.call) ? mine.brake.id : undefined;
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

/** How often the latest calls have gone round in full, in the same order. 0 in the middle of a round, so each one counts once. */
function rounds(calls: string[]): number {
  let most = 0;
  for (let size = 1; size <= LONGEST; size++) {
    let same = 0;
    for (let i = calls.length - 1; i >= size && calls[i] === calls[i - size]; i--) same++;
    if (same && same % size === 0) most = Math.max(most, same / size + 1);
  }
  return most;
}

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
  `This is the same call for the ${nth(n)} time, and you haven't made a new edit in between, so the result is likely to be the same again. ` +
  `Waiting first or adding an echo still counts as the same call. What helps now is another approach, or a report of what is blocking you.`;

const nth = (n: number) => n + (n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th");
