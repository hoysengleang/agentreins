// Takes passwords and keys out of a line before it's saved or sent to the page's log.
// These are known shapes only. A secret that looks like any other word gets through, and the README says so.

const HIDDEN = "***";
/** Only the start of a line is ever kept, so the rest isn't worth looking at. It also keeps an odd, huge input quick. */
const MAX_LOOK = 4000;

/** A value: \"quoted inside quotes\", "quoted", 'quoted', or up to where a shell or a URL would end it. */
const VALUE = String.raw`(?:\\"[^"\\]*(?:\\")?|"(?:\\.|[^"\\])*"?|'[^']*'?|(?!\$\()[^\s;&|<>()"']+)`;
/** Names that hold a secret. The name has to end there: --max-tokens, --password-stdin and TOKEN_FILE don't. */
const NAME = String.raw`(?:password|passwd|passphrase|(?:mysql|[_-])pwd|[_-]pass|secret|token|api[_-]?key|access[_-]?key|secret[_-]?key|private[_-]?key|credentials?)(?![\w-])`;

const PATTERNS: [RegExp, string][] = [
  // postgres://app:PASSWORD@host
  [/\b([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:@/"']{0,200}):[^\s/"']+@/gi, `$1:${HIDDEN}@`],
  // Authorization: Bearer KEY
  [/\b(authorization\\?["']?\s*[:=]\s*\\?["']?(?:(?:bearer|basic|token)\s+)?)[^\s"'\\]+/gi, `$1${HIDDEN}`],
  [/\b(bearer\s+)(?=\S*\d)[\w.~+/=-]{16,}/gi, `$1${HIDDEN}`],
  // PGPASSWORD=x   "password": "x"   ?token=x   api_key: x
  [new RegExp(String.raw`(${NAME}\\?["']?\s*(?:!?={1,3}|:=?|=>)\s*)${VALUE}`, "gi"), `$1${HIDDEN}`],
  // --password x
  [new RegExp(String.raw`((?:^|\s)--?[\w-]{0,40}?${NAME}\s+)(?!-)${VALUE}`, "gi"), `$1${HIDDEN}`],
  // tools with a short option of their own
  [new RegExp(String.raw`(\b(?:mysql|mariadb)[\w-]*\s(?:[^;&|]{0,500}?\s)?-p)(?=\S)${VALUE}`, "g"), `$1${HIDDEN}`],
  [new RegExp(String.raw`(\b(?:sshpass|mongo\w*|docker\s+login)\s(?:[^;&|]{0,500}?\s)?-p\s*)${VALUE}`, "g"), `$1${HIDDEN}`],
  [new RegExp(String.raw`(\bredis-cli\s(?:[^;&|]{0,500}?\s)?-a\s*)${VALUE}`, "g"), `$1${HIDDEN}`],
  [new RegExp(String.raw`(\bsqlcmd\s(?:[^;&|]{0,500}?\s)?-P\s*)${VALUE}`, "g"), `$1${HIDDEN}`],
  [/(\bcurl\s(?:[^;&|]{0,500}?\s)?(?:-u|--user)[\s=]*["']?[^\s:"']{1,200}:)[^\s"']+/g, `$1${HIDDEN}`],
  // keys that are easy to tell by how they start
  [/\b(?:sk-[\w-]{20,}|[sr]k_(?:live|test)_\w{10,}|whsec_\w{10,}|gh[opsur]_\w{20,}|github_pat_\w{20,}|glpat-[\w-]{16,}|npm_\w{30,}|hf_\w{20,}|xox[abeprs]-[\w-]{10,}|AKIA[A-Z0-9]{16}|AIza[\w-]{30,}|eyJ[\w-]{10,}\.[\w-]{10,}(?:\.[\w-]*)?)/g, HIDDEN],
];

/** Where a block of text begins in a command: after <<EOF or <<'EOF', or PowerShell's @' at the end of a line. */
const BLOCK = /(?<!<)<<(?!<)-?[ \t]*(?:(["'])(.{1,100}?)\1|\\?([\w.+-]{1,100}))|@(["'])[ \t]*$/g;
/** Finding the end of a block means reading on, so an odd command gets only this many. */
const MAX_BLOCKS = 10;

/** The same command without the blocks of text in it. Agents write files that way, and what's in a file isn't saved. */
export function withoutBlocks(command: string): string {
  if (!command.includes("\n")) return command;
  const lines = command.split(/\r?\n/), out: string[] = [];
  let blocks = 0;
  for (let i = 0; i < lines.length; i++) {
    out.push(lines[i]);
    for (const [, , quoted, bare, here] of lines[i].matchAll(BLOCK)) {
      if (++blocks > MAX_BLOCKS) return [...out, "…"].join("\n");
      const end = endOf(lines, i + 1, here ? here + "@" : quoted ?? bare);
      if (!end && bare) continue; // a shift, like 1 << 4
      out.push("…", ...(end ? [lines[end]] : []));
      i = end || lines.length;
    }
  }
  return out.join("\n");
}

/** The line with only the tag on it. Or else one that starts with it: bash -c "cat <<EOF … EOF" ends in EOF". 0 if there's none. */
function endOf(lines: string[], from: number, tag: string): number {
  let loose = 0;
  for (let n = from; n < lines.length; n++) {
    if (!lines[n].includes(tag)) continue;
    if (lines[n].replace(/^\t+/, "") === tag) return n;
    const line = lines[n].trimStart();
    if (!loose && line.startsWith(tag) && !/^[\w.+-]/.test(line.slice(tag.length))) loose = n;
  }
  return loose;
}

/** The same text with the secrets it recognises replaced by ***. */
export function hideSecrets(text: string): string {
  let out = text;
  if (out.length > MAX_LOOK) { // drop the word that got cut: half a secret isn't recognised
    out = out.slice(0, MAX_LOOK);
    const space = out.lastIndexOf(" ");
    if (space > 0) out = out.slice(0, space);
  }
  for (const [pattern, to] of PATTERNS) out = out.replace(pattern, to);
  return out;
}
