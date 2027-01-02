// What you approve has to be what you read. So characters that can't be seen, or that turn the text around them, are written
// out: ‹U+202E›.

const UNSEEN = /\r\n|[\p{C}\p{Zl}\p{Zp}\p{Default_Ignorable_Code_Point}]/gu;
/** These hide, turn or break text, wherever they are. */
const ALWAYS = /[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069\u{e0000}-\u{e007f}]/u;

/** The others belong to emoji and to scripts like Khmer and Persian, so next to such a character they stay as they are. */
export const visible = (text) => text.replace(UNSEEN, (c, at) => {
  if (c === "\n" || c === "\t") return c;
  if (c === "\r\n") return "\n";
  if (!ALWAYS.test(c) && (text.charCodeAt(at - 1) > 127 || text.charCodeAt(at + c.length) > 127)) return c;
  return `‹U+${c.codePointAt(0).toString(16).toUpperCase().padStart(4, "0")}›`;
});
