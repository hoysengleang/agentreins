// Points out what a permission request would do, so the risky part isn't missed in a long command.
// These are hints from simple patterns. No hint does NOT mean a command is safe, and the page never says so.

/** @type {[RegExp, string][]} */
const COMMAND = [
  [/(?<![\w-]|\bvolume\s)rm\s+(?!--help)\S|\brmdir\b|\bshred\b|\bgit\s+clean\b|\bfind\b.*\s-delete\b/, "Deletes files"],
  [/\bsudo\b|\bdoas\b/, "Runs as administrator"],
  [/\b(curl|wget)\b[^;&]*\|\s*(sudo\s+)?(ba|z|da|fi)?sh\b|\b(curl|wget)\b[^;&]*\|\s*(sudo\s+)?(python3?|node|perl|ruby)\b|\b(ba|z)?sh\s+(-c\s+)?["']?[<$]\(\s*(curl|wget)\b/, "Downloads and runs a script"],
  [/\bgit\s+push\b[^;&|]*\s(--force(-with-lease)?\b|-\w*f\w*\b|\+\S)/, "Overwrites history on the remote"],
  [/\bgit\s+push(?![\w-])/, "Pushes to a remote"],
  [/\bgit\s+(reset\s+--hard|checkout\s+(--\s|\.)|restore\b|stash\s+(drop|clear))/, "Throws away uncommitted work"],
  [/\b(npm|pnpm|yarn|cargo|poetry)\s+publish\b|\btwine\s+upload\b|\bgh\s+release\s+create\b/, "Publishes a release"],
  [/\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\b(pip3?|uv\s+pip|cargo|gem|go|brew|apt|apt-get|dnf)\s+install\b|\b(uv|poetry|cargo)\s+add\b|\bnpx\s+(-y|--yes)\b/, "Installs packages"],
  [/\bch(mod|own|grp)\b/, "Changes file permissions"],
  [/\b(drop|truncate)\s+(table|database|schema)\b|\bdelete\s+from\b|\bdropdb\s+(?!--help)\S|\bmysqladmin\b[^;&|]*\sdrop\b|\bredis-cli\b[^;&|]*\sflush(all|db)\b|\bdropDatabase\s*\(/i, "Deletes database records"],
  [/\b(sqlx|diesel)\s+database\s+(drop|reset)\b|\bprisma\s+migrate\s+reset\b|\bsupabase\s+db\s+reset\b|\bmigrate:(fresh|refresh|reset)\b|\bdb:(drop|reset)\b/, "Deletes database records"],
  [/\bdocker\s+volume\s+(rm|remove|prune)\b|\bdocker(-compose|\s+compose)\b[^;&|]*\sdown\b[^;&|]*\s(-v|--volumes)\b|\bdocker\s+system\s+prune\b[^;&|]*\s--volumes\b/, "Deletes Docker volumes"],
  [/\bcurl\b[^;&|]*\s(-d|--data\S*|-F|--form\S*|-T|--upload-file|(-X|--request)\s*(POST|PUT|PATCH|DELETE))\b|\b(scp|rsync)\b[^;&|]*\s\S+:\S*/, "Sends data over the network"],
  [/\bgit\s+(push|commit)\b[^;&|]*\s--no-verify\b/, "Skips git hooks"],
  [/\bkill(all)?\b|\bpkill\b|\bsystemctl\s+(stop|restart|disable)\b/, "Stops running programs"],
];
const SENSITIVE = /(^|[\s/"'=<>])(\.env(\.\w+)?|\.ssh|\.aws|\.gnupg|\.npmrc|\.netrc|\.pypirc|\.docker\/config\.json|kubeconfig|\.kube\/config|id_(rsa|ed25519)\S*|[\w.-]+\.(pem|key)|credentials(\.\w+)?|\.(ba|z)shrc|\.git\/(hooks|config)|\.github\/workflows|\.(claude|gemini|qwen|factory)\/settings\S*|\.codex\/(config|auth|hooks)\S*|\.cursor\/(hooks|mcp|cli)\S*|\.opencode\/plugins?\/\S*|opencode\.jsonc?|\.hermes\/(config|plugins|\.env)\S*|\.agents\/plugins\S*|\.github\/hooks\S*)($|[\s/"';|&)])/;

/** Short, plain warnings for a request. An empty list means "nothing recognised", not "safe". */
export function cautions(tool, detail) {
  const text = String(detail ?? "");
  const out = [];
  if (/^(Bash|PowerShell)$/.test(tool ?? "")) for (const [re, label] of COMMAND) if (re.test(text) && !out.includes(label)) out.push(label);
  if (out.includes("Overwrites history on the remote")) out.splice(out.indexOf("Pushes to a remote"), 1);
  const m = text.match(SENSITIVE);
  if (m) out.push(`Touches ${m[2]}`);
  return out;
}
