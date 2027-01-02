// Words from somewhere else: an agent said them, or they stand in a project that somebody else made. They're cut to a
// normal size, and lose what could steer your terminal or turn the text around them.

/** Control characters, and the ones that change the direction of the text that follows. */
const STEERING = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]+/g;
export const plain = (text: string): string => text.replace(STEERING, " ");

/** The name of something, like a tool, a model or a kind of agent. */
export const word = (v: unknown, max = 100): string | undefined => (typeof v === "string" && plain(v).trim().slice(0, max)) || undefined;

/** An id. The page writes "session:agent", so it can't hold a colon. */
export function idOf(v: unknown): string | undefined {
  const id = typeof v === "string" || typeof v === "number" ? String(v).trim().replace(/[\s:\p{C}]+/gu, "-").slice(0, 200) : "";
  return id || undefined;
}

/** A folder an agent says it works in. Longer than this, no system has one. */
export const folder = (v: unknown): string | null => (typeof v === "string" && v && v.length <= 4096 ? v : null);

/** What a table has for a word somebody sent. Looked up the plain way, "constructor" finds something in every object. */
export const among = <T>(table: Record<string, T>, name: string): T | undefined => (Object.hasOwn(table, name) ? table[name] : undefined);
