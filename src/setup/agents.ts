import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";

/** Tools a hired agent may be given. Anything else is refused. */
export const HIREABLE_TOOLS = ["Read", "Grep", "Glob", "Edit", "Write", "Bash", "WebFetch", "WebSearch", "TodoWrite"];
const MODELS = ["inherit", "sonnet", "opus", "haiku", "fable"];
const NAME = /^[a-z0-9][a-z0-9-]{0,47}$/;

export type AgentDef = { name: string; description: string; tools?: string; model?: string; scope: "project" | "personal"; file: string };

function parse(file: string, scope: AgentDef["scope"]): AgentDef | null {
  let text: string;
  try { text = readFileSync(file, "utf8"); } catch { return null; }
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return null;
  const field = (k: string) => {
    const line = m[1].split(/\r?\n/).find((l) => l.startsWith(k + ":"));
    if (!line) return undefined;
    const v = line.slice(k.length + 1).trim();
    try { return v.startsWith('"') ? JSON.parse(v) : v; } catch { return v; }
  };
  const name = field("name"), description = field("description");
  if (!name || !description) return null;
  return { name, description, tools: field("tools"), model: field("model"), scope, file };
}

function scan(dir: string, scope: AgentDef["scope"]): AgentDef[] {
  if (!existsSync(dir)) return [];
  const out: AgentDef[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (entry.isFile() && entry.name.endsWith(".md")) {
      const def = parse(join(entry.parentPath, entry.name), scope);
      if (def) out.push(def);
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Walk up to the enclosing git repo root when one exists, so hired agents land at the project root. */
export function rootOf(dir: string | null): string | null {
  if (!dir) return null;
  for (let cur = dir; ; ) {
    if (existsSync(join(cur, ".git"))) return cur;
    const parent = dirname(cur);
    if (parent === cur) return dir;
    cur = parent;
  }
}

/** Every folder from `dir` up to (and including) the repo root, nearest first. */
function ancestorsUpToRoot(dir: string | null): string[] {
  if (!dir) return [];
  const root = rootOf(dir);
  const out: string[] = [];
  for (let cur = dir; ; ) {
    out.push(cur);
    if (cur === root) break;
    const parent = dirname(cur);
    if (parent === cur) break;
    cur = parent;
  }
  return out;
}

/** Project agents from every folder up to the repo root, as Claude Code loads them; nearest wins on a name clash. */
function scanAll(dirs: string[], scope: AgentDef["scope"]): AgentDef[] {
  const seen = new Set<string>(), out: AgentDef[] = [];
  for (const dir of dirs) for (const def of scan(join(dir, ".claude", "agents"), scope)) {
    if (seen.has(def.name)) continue;
    seen.add(def.name);
    out.push(def);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** Custom sub-agents Claude Code can use in this project: the project's own, then your personal ones. */
export function listAgents(projectDir: string | null) {
  const root = rootOf(projectDir);
  const userDir = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), ".claude"), "agents");
  return {
    projectDir: root,
    project: scanAll(ancestorsUpToRoot(projectDir), "project"),
    personal: scan(userDir, "personal"),
    tools: HIREABLE_TOOLS,
    models: MODELS,
  };
}

/**
 * Write a new sub-agent to <project>/.claude/agents/<name>.md. Claude Code picks it up within seconds.
 * Every field is checked, and the file can only land in that one folder.
 */
export function hireAgent(projectDir: string | null, body: any): { ok: true; file: string; name: string } | { ok: false; status: number; error: string } {
  const root = rootOf(projectDir);
  if (!root) return { ok: false, status: 404, error: "agentreins doesn't know this project's folder yet. Start Claude Code there once first." };
  const name = typeof body.name === "string" ? body.name.trim().toLowerCase() : "";
  if (!NAME.test(name)) return { ok: false, status: 400, error: "Name: use lowercase letters, numbers and dashes, like test-writer." };
  const description = typeof body.description === "string" ? body.description.replace(/\s+/g, " ").trim() : "";
  if (description.length < 10 || description.length > 400) return { ok: false, status: 400, error: "Job description: write 10 to 400 characters about when Claude should use this agent." };
  if (!Array.isArray(body.tools)) return { ok: false, status: 400, error: "Tools must be a list of allowed tools." };
  const tools = body.tools.filter((t: unknown) => typeof t === "string" && HIREABLE_TOOLS.includes(t));
  if (tools.length !== body.tools.length) return { ok: false, status: 400, error: "Unknown tool." };
  const model = typeof body.model === "string" && MODELS.includes(body.model) ? body.model : "inherit";
  const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";
  if (prompt.length < 10 || prompt.length > 8000) return { ok: false, status: 400, error: "Instructions: write 10 to 8000 characters." };

  const dir = join(root, ".claude", "agents");
  const file = join(dir, `${name}.md`);
  if (existsSync(file)) return { ok: false, status: 409, error: `${name} already exists. Pick another name.` };
  // Any folder up to the root counts: Claude Code would go on using a nearer agent with the same name.
  if (scanAll(ancestorsUpToRoot(projectDir), "project").some((a) => a.name === name)) return { ok: false, status: 409, error: `An agent named ${name} already exists in this project.` };

  const lines = ["---", `name: ${name}`, `description: ${JSON.stringify(description)}`];
  if (tools.length) lines.push(`tools: ${tools.join(", ")}`);
  if (model !== "inherit") lines.push(`model: ${model}`);
  lines.push("---", "", prompt, "");
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, lines.join("\n"), { flag: "wx" });
  return { ok: true, file, name };
}
