// The agent tools by name, with a small mark for each: letters of our own, not their logos. The list is src/tools.ts;
// a test keeps the two the same. Any other agent goes by the name it gives itself. No DOM in here.

export const TOOLS = {
  "claude-code": ["Claude Code", "Cl"], codex: ["Codex", "Cx"], opencode: ["OpenCode", "Oc"], hermes: ["Hermes", "He"], gemini: ["Gemini CLI", "Ge"],
  cursor: ["Cursor", "Cu"], copilot: ["Copilot CLI", "Co"], qwen: ["Qwen Code", "Qw"], droid: ["Factory Droid", "Dr"], goose: ["Goose", "Go"],
};
/** "Codex" as a source is `run -- codex`: the same tool, but not through its own hooks. */
const known = (source) => TOOLS[source] ?? Object.values(TOOLS).find(([name]) => name === source);

/** What a team runs in, from its `source`. */
export const toolName = (source) => known(source)?.[0] ?? (source || "Agent");

/** Two letters, like an element: "release-bot" is Rb, "aider" is Ai. */
export function toolMark(source) {
  const words = toolName(source).match(/[\p{L}\p{N}]+/gu) ?? ["?"], [a, b = ""] = words.length > 1 ? [words[0][0], words[1][0]] : [...words[0]];
  return known(source)?.[1] ?? a.toUpperCase() + b.toLowerCase();
}

/** Its dollars come from its own telemetry, which has to be switched on once: `cost on`. The others send what they know, or nothing. */
export const needsCostOn = (source) => source === "claude-code";
/** There are Claude Code teams, and none of them has said what it costs. */
export function costIsOff(teams) {
  const mine = teams.filter((s) => needsCostOn(s.source));
  return mine.length > 0 && mine.every((s) => !s.cost_usd);
}
/** Custom sub-agents are files that Claude Code reads. In a project of other agents there's nobody to hire for, unless it has some already. */
export const canHire = (teams, staff) => teams.some((s) => s.source === "claude-code") || !!staff?.project.length;
/** Tools that have done some work here without saying what it costs: a dollar limit never reaches their agents. */
export const withoutDollars = (teams) => [...new Set(teams.filter((s) => !s.cost_usd && !s.estimated && !needsCostOn(s.source) && s.agents.some((a) => a.tool_calls > 3)).map((s) => toolName(s.source)))];

/**
 * How an agent of your own tells the office what it does, ready to paste: `port` is this office, `project` the one you
 * look at. Every event and answer is in docs/CONNECT.md.
 */
export const SNIPPETS = {
  python: ({ port, project }) => `import http.client, json

def tell(event, **more):
    said = {"event": event, "agent": "my-agent",
            "project": ${JSON.stringify(project)}, **more}
    try:
        web = http.client.HTTPConnection("127.0.0.1", ${port})
        web.request("POST", "/hooks/any", json.dumps(said))
        return json.load(web.getresponse())
    except ConnectionError:  # the office is closed
        return {"do": "continue"}

tell("prompt", text="Fix the login")
answer = tell("tool_call", tool="bash", input="npm test")
if answer["do"] == "continue":  # or "refuse" or "stop"
    tell("tool_result", tool="bash")
tell("turn_end")`,
  javascript: ({ port, project }) => `const tell = (event, more) =>
  fetch("http://127.0.0.1:${port}/hooks/any", {
    method: "POST",
    body: JSON.stringify({
      event, agent: "my-agent",
      project: ${JSON.stringify(project)}, ...more,
    }),
  }).then((r) => r.json())
    .catch(() => ({ do: "continue" })); // the office is closed

await tell("prompt", { text: "Fix the login" });
const call = { tool: "bash", input: "npm test" };
const answer = await tell("tool_call", call);
if (answer.do === "continue") // or "refuse" or "stop"
  await tell("tool_result", call);
await tell("turn_end");`,
  curl: ({ port, project }) => `curl http://127.0.0.1:${port}/hooks/any -d '{
  "event": "prompt", "agent": "my-agent",
  "project": ${JSON.stringify(project).replaceAll("'", "'\\''")}, "text": "Fix the login"
}'`,
};
