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
