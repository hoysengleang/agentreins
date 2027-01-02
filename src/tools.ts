// The agent tools agentreins knows by name: what they call their events, where their hooks go, and what to do next.
// Every other agent, local or paid, bought or written yourself, connects through /hooks/any. See docs/CONNECT.md.
import { CLAUDE_HOOK_EVENTS, CODEX_HOOK_EVENTS } from "./events/normalize.js";

export type Tool = {
  /** Also saved as the `source` of its teams. */
  id: string;
  name: string;
  /** Its program: to see whether it's on this computer, and to say what to start. */
  command: string;
  /** Some also come as an app or in an editor, without that program. Then this folder in your home tells that it's here. */
  app?: string;
  /** Its address in the office: /hooks/<door>. */
  door: string;
  /** Tried with the real program. If not, it's written from the tool's own docs, and we say so. */
  tried: boolean;
  /** Its own event names -> Claude Code's, which the rest of agentreins speaks. Empty for a plugin of ours: that one uses /hooks/any. */
  events: Record<string, string>;
  /** It runs a command for each event: this is the settings file those hooks go in. */
  hooks?: HookFile;
  /** Or it loads a small file of ours. From connectors/ -> where the tool looks for it, inside the project. */
  plugin?: {
    files: Record<string, string>;
    /** Not in the project but in the tool's own folder in your home, so it works for every project at once. A variable can move that folder. */
    home?: { folder: string; variable: string };
    /** It also has to be switched on, with `then.run`: whether that's done stands in this file of the same folder. */
    on?: { file: string; is: (text: string) => boolean };
  };
  /** What's left to do by hand, once. */
  then?: { say: string; run?: string };
};

export type HookFile = {
  /** Inside the project. */
  file: string;
  /** The one to use with --shared. */
  shared?: string;
  /** What must stand in the file besides the hooks. */
  start?: object;
  /** One hook. Most tools want a list of them inside a group: { hooks: [hook] }. `flat` ones don't. */
  hook: (command: string, seconds: number) => object;
  flat?: true;
  /** What to print when there's nothing to say, also with the office closed. Silence is fine for nearly all. */
  nothing?: "{}";
};

const same = (names: string[]) => Object.fromEntries(names.map((name) => [name, name]));
const hook = (command: string, timeout: number) => ({ type: "command", command, timeout });
const WITHOUT_PERMISSIONS_AND_AGENTS = CLAUDE_HOOK_EVENTS.filter((e) => !/^(Subagent|Permission)/.test(e));

/** Hermes' config.yaml has two lists, plugins.enabled and plugins.disabled, and the second one wins. */
function inHermes(yaml: string): boolean {
  const plugins = /^plugins:.*\r?\n((?:(?:[ \t]+.*)?(?:\r?\n|$))*)/m.exec(yaml)?.[1] ?? "";
  const has = (key: string) => /(^|[\s[,"'-])agentreins($|[\s\],"'])/m.test(new RegExp(`^[ \\t]+${key}:[ \\t]*(\\[[^\\]]*\\]|(?:.*\\r?\\n[ \\t]*(?=[-#]))*.*)`, "m").exec(plugins)?.[1] ?? "");
  return has("enabled") && !has("disabled");
}

export const TOOLS: Tool[] = [
  {
    id: "claude-code", name: "Claude Code", command: "claude", app: ".claude", door: "claude", tried: true, events: same(CLAUDE_HOOK_EVENTS),
    hooks: { file: ".claude/settings.local.json", shared: ".claude/settings.json", hook },
  },
  {
    id: "codex", name: "Codex", command: "codex", app: ".codex", door: "codex", tried: true, events: same(CODEX_HOOK_EVENTS),
    hooks: { file: ".codex/hooks.json", hook },
    then: { say: "In Codex, type /hooks, look at the new hooks and trust them. They don't run before that" },
  },
  {
    id: "opencode", name: "OpenCode", command: "opencode", door: "any", tried: true, events: {},
    plugin: { files: { "opencode/agentreins.js": ".opencode/plugins/agentreins.js" } },
  },
  {
    id: "hermes", name: "Hermes", command: "hermes", door: "any", tried: true, events: {},
    plugin: {
      files: { "hermes/plugin.yaml": "plugins/agentreins/plugin.yaml", "hermes/__init__.py": "plugins/agentreins/__init__.py" },
      home: { folder: ".hermes", variable: "HERMES_HOME" }, on: { file: "config.yaml", is: inHermes },
    },
    then: { say: "Hermes only loads plugins that you switched on", run: "hermes plugins enable agentreins" },
  },
  {
    id: "gemini", name: "Gemini CLI", command: "gemini", door: "gemini", tried: false,
    events: { BeforeAgent: "UserPromptSubmit", BeforeTool: "PreToolUse", AfterTool: "PostToolUse", AfterAgent: "Stop", SessionEnd: "SessionEnd" },
    // Its docs give the time in milliseconds, and promise nothing about a hook that prints nothing.
    hooks: { file: ".gemini/settings.json", hook: (command, s) => ({ name: "agentreins", type: "command", command, timeout: s * 1000 }), nothing: "{}" },
    then: { say: "Gemini CLI warns about a new hook the first time: that's this one" },
  },
  {
    id: "cursor", name: "Cursor", command: "cursor", app: ".cursor", door: "cursor", tried: false,
    events: {
      beforeSubmitPrompt: "UserPromptSubmit", preToolUse: "PreToolUse", postToolUse: "PostToolUse", postToolUseFailure: "PostToolUseFailure",
      subagentStart: "SubagentStart", subagentStop: "SubagentStop", stop: "Stop", sessionEnd: "SessionEnd",
    },
    // In `sh -c`, because Cursor 2.3 pastes the event behind the command, where it would go to our "exit 0" and not to curl.
    hooks: { file: ".cursor/hooks.json", start: { version: 1 }, flat: true, hook: (command, timeout) => ({ command: `sh -c '${command.replaceAll("'", "%27")}'`, timeout }) },
    then: { say: "Needs a Cursor newer than 2.3. That one doesn't know these hooks and then skips the whole file, your own hooks too" },
  },
  {
    id: "copilot", name: "Copilot CLI", command: "copilot", door: "copilot", tried: false, events: same(CLAUDE_HOOK_EVENTS.filter((e) => e !== "SubagentStart")),
    // `bash` only: a command that doesn't work in PowerShell would refuse every call there.
    hooks: { file: ".github/hooks/agentreins.json", start: { version: 1 }, flat: true, hook: (bash, timeoutSec) => ({ type: "command", bash, timeoutSec }) },
  },
  {
    id: "qwen", name: "Qwen Code", command: "qwen", door: "qwen", tried: false, events: same(CLAUDE_HOOK_EVENTS),
    hooks: { file: ".qwen/settings.json", hook },
    then: { say: "Qwen Code asks once whether this project's hooks may run: say yes" },
  },
  {
    id: "droid", name: "Factory Droid", command: "droid", door: "droid", tried: false,
    // No event of its own for a sub-agent that starts, but its session says who called it.
    events: { ...same(["UserPromptSubmit", "PreToolUse", "PostToolUse", "SubagentStop", "Stop", "SessionEnd"]), SessionStart: "SubagentStart" },
    hooks: { file: ".factory/settings.local.json", shared: ".factory/settings.json", hook },
    then: { say: "Droid asks once whether you trust this folder. The hooks don't run before you do" },
  },
  {
    id: "goose", name: "Goose", command: "goose", door: "goose", tried: false, events: same(WITHOUT_PERMISSIONS_AND_AGENTS),
    hooks: { file: ".agents/plugins/agentreins/hooks/hooks.json", hook },
    plugin: { files: { "goose/plugin.json": ".agents/plugins/agentreins/plugin.json" } },
  },
];

/** By its id, or by the command people know it by. */
export const toolOf = (word: string): Tool | undefined => TOOLS.find((t) => t.id === word || t.command === word);
/** Whose hooks arrive at /hooks/<door>. Undefined for /hooks/any. */
export const toolAt = (door: string): Tool | undefined => TOOLS.find((t) => t.hooks && t.door === door);
export const DOORS = [...TOOLS.filter((t) => t.hooks).map((t) => t.door), "any"];
