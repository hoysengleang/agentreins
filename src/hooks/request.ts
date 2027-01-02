// What a question in the office shows of the tool call it's about. You approve what you read there, so nothing may be left
// out quietly: every input is shown, and what doesn't fit is counted. Only for the live page, never saved.
import { MAIN } from "../events/dialects.js";
import { among } from "../events/words.js";

/** Characters for each part. */
const MAX_SHOWN = 20_000;
/** A rule that's longer than this can't be read next to a button, so it isn't offered. */
const MAX_RULE = 1000;

export type Shown = {
  /** The command, file or address it's about. For a tool we don't know: every input, with its name. */
  detail: string;
  /** What an edit takes out and puts in, or what a new file will hold. */
  preview?: string;
  /** Every other input, one per line: "timeout: 5000". */
  more?: string;
  /** How many characters don't fit. */
  hidden?: number;
  /** The tool's own "always allow" suggestion for this request, if it offers one. */
  always?: { label: string; update: unknown };
};

const text = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v) ?? "");
const named = (inputs: object): string => Object.entries(inputs).map(([name, v]) => `${name}: ${text(v)}`).join("\n");

/** Takes old_string and new_string out of an edit's inputs, and returns them as a small diff. */
function diff(edit: any): string {
  const lines: string[] = [];
  for (const [key, sign] of [["old_string", "-"], ["new_string", "+"]] as const) {
    if (typeof edit[key] !== "string") continue;
    if (edit[key]) lines.push(...edit[key].split("\n").map((line: string) => `${sign} ${line}`));
    delete edit[key];
  }
  if (edit.replace_all === false) delete edit.replace_all; // what it does anyway
  return lines.join("\n");
}

export function requestOf(tool: string | undefined, raw: any): Shown {
  let hidden = 0;
  const fit = (s: string) => { hidden += Math.max(0, s.length - MAX_SHOWN); return s.slice(0, MAX_SHOWN); };
  const given = raw?.tool_input, rest: any = given && typeof given === "object" ? { ...given } : given == null ? {} : { input: given };

  let preview = "";
  if (tool === "Edit") preview = diff(rest);
  else if (tool === "Write" && typeof rest.content === "string") { preview = rest.content; delete rest.content; }
  else if (tool === "MultiEdit" && Array.isArray(rest.edits) && rest.edits.every((e: unknown) => e && typeof e === "object")) {
    preview = rest.edits.map((e: object) => { const edit = { ...e }, changes = diff(edit); return [named(edit), changes].filter(Boolean).join("\n"); }).join("\n---\n");
    delete rest.edits;
  }

  const main = among(MAIN, tool ?? "") ?? (Object.keys(rest).join() === "input" ? "input" : ""); // "input" alone is our own name for a plain text
  let detail = "";
  if (typeof rest[main] === "string") { detail = rest[main]; delete rest[main]; }
  const others = named(rest), always = alwaysOption(raw);
  return {
    detail: fit(detail || others), ...(preview ? { preview: fit(preview) } : {}), ...(detail && others ? { more: fit(others) } : {}),
    ...(always && always.label.length <= MAX_RULE ? { always } : {}), ...(hidden ? { hidden } : {}),
  };
}

function alwaysOption(raw: any): Shown["always"] {
  if (raw?.always) return { label: String(raw.always), update: true };
  const s = Array.isArray(raw?.permission_suggestions)
    ? raw.permission_suggestions.find((p: any) => p?.type === "addRules" && p?.behavior === "allow" && Array.isArray(p.rules))
    : undefined;
  if (!s) return undefined;
  return { label: s.rules.map((r: any) => (r?.ruleContent ? `${r.toolName}(${r.ruleContent})` : String(r?.toolName))).join(", "), update: s };
}
