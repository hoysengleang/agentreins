# agentreins

**A live 3D office where you watch your coding agents work, and stop any of them with one click.**

> **Status:** v0.1, an early release. See [Limits](#limits) for what it doesn't do yet.

![The agentreins office: two teams at their desks, one agent standing at the lead's desk asking for permission, two leads on the lounge sofa, with spend per team and per agent](https://raw.githubusercontent.com/hoysengleang/agentreins/main/docs/img/office.png)

Every Claude Code session becomes a team in the office. The lead (the main agent) sits at the big desk; each sub-agent it starts walks in through the door and takes a desk. Each monitor shows the work, and a ring on the floor shows the state:

- **Green terminal on the screen**: running a command
- **Document, search or web page on the screen**: reading, searching or browsing
- **Walks to the lead's desk with a raised hand, amber ring**: needs your permission
- **Greyed out, red ring**: stopped
- **On the lounge sofa with a coffee**: finished, or waiting for your next prompt

Click anyone to open their card: what they're doing right now, tool calls, tokens, cost and model, and a **Stop** button.

## What it does

- **Watch every agent and sub-agent live**, grouped by project (each project is a floor).
- **Approve or deny from the office.** When an agent asks for permission, you see exactly what it wants to run, with **Approve**, **Always allow**, **Deny** (with a reason Claude reads) and **Answer in terminal**.
- **Hire new sub-agents.** Fill in a name, a job description, the tools it may use, a model and instructions; agentreins writes `.claude/agents/<name>.md` and Claude Code picks it up within seconds.
- **Stop** one sub-agent, or a whole team, at its next step. The others keep working.
- **Tokens and cost per agent**, from Claude Code's own telemetry.
- **Budgets:** give a team a dollar limit. When it's spent, its agents stop.
- **Needs-you alerts:** the tab title shows `(1)` and the project tab shows "1 need you" when an agent is waiting for your permission.
- **Wardrobe:** choose hair, hairstyle, skin and outfit per role, like a uniform for every Explore agent.
- **Activity log** with every prompt, tool call, hand-off and stop.
- **Local only:** listens on `127.0.0.1`, keeps its history in one SQLite file, no account, no cloud, no runtime dependencies.

## Quick start

Needs Node.js 22.13 or later and Claude Code.

```bash
# 1. start the office, then open http://127.0.0.1:7788
npx agentreins

# 2. in another terminal, inside the project you want to watch
npx agentreins init

# 3. optional: tokens, cost and budgets
npx agentreins cost on

# 4. start Claude Code in that project as usual
claude
```

Ask Claude for something that uses sub-agents ("use sub-agents to review the tests and the docs") and watch the office fill up.

`init` adds HTTP hooks to `.claude/settings.local.json`, your personal, uncommitted settings file. It leaves your other settings and hooks alone and prints what it added. `npx agentreins remove` takes them out again.

`cost on` adds six telemetry settings to `~/.claude/settings.json`. It has to go there, because Claude Code ignores telemetry settings in project files. It refuses to touch your settings if you already send telemetry somewhere else. `npx agentreins cost off` removes exactly what it added.

## How it works

```
Claude Code ── hooks ─────────▶ agentreins ──▶ SQLite history
            ── telemetry ─────▶  (local)  ──▶ live stream ──▶ the office page
     ▲                              │
     └──────── stop decision ◀──────┘
```

- **Hooks** (`UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd`) tell agentreins what each agent is doing. Inside a sub-agent they carry its id and type, which is how the office knows who sits where.
- **Telemetry** (`claude_code.api_request` events) carries tokens and cost per request, tagged with the same agent id.
- **Stopping:** when you press Stop, or a budget runs out, agentreins answers that agent's next hook with `continue: false`, and denies the tool call if it was about to run one. Claude Code ends that agent's turn; inside a sub-agent, only that sub-agent stops and the lead carries on with what it has. Your next prompt clears a manual stop. A budget stop lasts until you raise the budget.
- **Approvals:** while the office page is open, a `PermissionRequest` hook waits up to 90 seconds (`--approve-wait`) for your answer there, then hands the question back to Claude Code's own prompt. With the page closed, nothing waits. The full command you're shown is kept in memory only.
- **Hiring:** names, tools and models are checked, the file can only be written inside the project's `.claude/agents/` folder, and an existing agent is never overwritten.
- **If agentreins isn't running,** Claude Code carries on as normal. The hooks fail open.

## What it stores

Per event: time, project, session id, agent id and type, event type, tool name, and a one-line summary (the command, file path, search pattern or URL, or the first 200 characters of your prompt). Per agent: model, token counts and cost. It doesn't store file contents, tool output, or the account details that Claude Code's telemetry also sends. Those are dropped as soon as they arrive.

Everything lives in `~/.agentreins/agentreins.db`. Event history older than 30 days is deleted at startup; delete the file to clear everything. Wardrobe choices are kept in your browser.

agentreins never reads or handles your Claude login. It only sees what hooks and telemetry send it.

## Commands

```
npx agentreins [start]          Start the local server and office page
npx agentreins init [dir]       Add hooks to a project's .claude/settings.local.json
npx agentreins remove [dir]     Remove those hooks again
npx agentreins cost on|off      Turn token and cost tracking on or off

--port <n>       Port (default 7788, or AGENTREINS_PORT)
--db <path>      History database (default ~/.agentreins/agentreins.db, or AGENTREINS_DB)
--budget <usd>   start: default budget for each new team; its agents stop when it's spent
--approve-wait <s> start: how long a permission request waits for your answer in the office (default 90, 0 = never)
--shared         init/remove: use .claude/settings.json instead (committed, affects teammates)
--project <name> init: floor name shown in the office (default: folder name)
```

If you change the port, run `init` and `cost on` with the same `--port`. Run `init` again after upgrading agentreins; it updates its hooks in place.

## Limits

- Claude Code only, for now. Tested with Claude Code 2.1.346 on Linux, with Node.js 22 and 26. macOS and Windows haven't been tried yet.
- A stop takes effect at the agent's next step, not in the middle of a running command.
- Sub-agents started by other sub-agents sit with the same team; hooks don't say who started whom.
- Costs are Claude Code's own estimates.

## Roadmap

- Ship gate: keep an agent working while tests fail
- Codex adapter, and a model proxy for any OpenAI- or Anthropic-compatible client
- A meeting room for agent teams that talk to each other

## Development

```bash
npm install
npm run dev        # run from source with tsx
npm run build      # compile to dist/
npm run typecheck
npm test           # node:test, no network or Claude Code needed
```

The page is plain JavaScript and canvas in `ui/`, with no build step: `scene.js` (the isometric drawing kit: furniture and people), `office.js` (the floor plan, who sits where, walking), `app.js` (panels and live updates) and `style.css`.

## License

MIT. agentreins is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.
