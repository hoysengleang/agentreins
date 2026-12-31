# agentreins

**See every sub-agent. Stop the one that's running away.**

![Two scenes in the agentreins office. An agent that ran the same test 8 times raises its hand and is told to try something else. Then an agent close to its limit of tool calls is stopped, while its teammates keep working.](https://raw.githubusercontent.com/hoysengleang/agentreins/main/docs/img/demo.gif)

A live office for Claude Code and Codex. Every agent gets a desk. Give each sub-agent a limit, get asked when one goes in circles, and stop just that one: the rest of the team carries on.

Runs on your computer only · no account, no cloud, no runtime dependencies

## Try it

```bash
npx agentreins-office
```

Then open <http://127.0.0.1:7788/?demo> for a demo office with made-up agents. Needs Node.js 22.13 or later.

## Connect your agents

**Claude Code, every project:** type this in Claude Code, then start it again:

```
/plugin install agentreins --marketplace hoysengleang/agentreins
```

**Claude Code, one project:**

```bash
npx agentreins-office init ~/my-project
```

**Codex, one project:** then run `/hooks` in Codex and trust the new hooks.

```bash
npx agentreins-office init ~/my-project --codex
```

**Tokens, dollars and budgets** (Claude Code, optional):

```bash
npx agentreins-office cost on
```

Keep `npx agentreins-office` running and work as usual. If the office is closed, your agents carry on as normal.

**Does it work?** Run this in your project. It checks every step and says how to repair a broken one:

```bash
npx agentreins-office doctor
```

## The brakes

| Brake | What happens | Set it |
| --- | --- | --- |
| **Limit per sub-agent** | At 80% it's told to wrap up. At 100% it's asked for its report. If it carries on, only that one stops. | `--agent-budget 0.50` `--agent-minutes 10` `--agent-calls 60`, or in the office |
| **Loop brake** | Same call 4 times with no file edited (a `sleep` around it doesn't make it a new one): advice. 8 times: it raises its hand and you choose. If the office page is closed, the call is refused. | On by default. `--loop <n>`, `0` = off |
| **Team budget** | The whole team stops when its money is spent. | `--budget 5`, or in the office |
| **Stop** | One agent or a whole team, at its next step. | A button |
| **Approve or deny** | The full command, plus a warning when it deletes files, installs packages, force-pushes and so on. | A button |

**Was it right?** Under **Brakes** in the office, mark each one Right or Wrong. Then see how a project went:

```bash
npx agentreins-office report
```

```
  agentreins report  shop, last 14 days

  Work         9 sessions, 31 sub-agents, 1,204 tool calls, 6h 12m of work
  Cost         $14.20
  Loop brake   5: 4 right, 1 wrong
  By hand      You stopped 2 agents, 1 of them before any brake stepped in
```

**Does it work?** Real Claude Code teams, one sub-agent told to run a script until it says `READY`, which it never does:

| Stuck sub-agent, 3 runs each | Tool calls | Cost |
| --- | --- | --- |
| Loop brake off | 9, 16, 20 | $0.0046 to $0.0100 |
| Loop brake on (default) | 5, 5, 5 | $0.0031 to $0.0057 |

A small test with a small model. Setup, more results and how to repeat it: [docs/PROOF.md](docs/PROOF.md).

## In the office

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/hoysengleang/agentreins/main/docs/img/office-night.png">
  <img src="https://raw.githubusercontent.com/hoysengleang/agentreins/main/docs/img/office.png" alt="The agentreins page: teams with their agents on the left, an isometric office in the middle, an agent's question on the right, and a timeline with one lane per agent below">
</picture>

| You see | It means |
| --- | --- |
| Big desk | The lead: your Claude Code or Codex session |
| Small desks, cord to the lead | Its sub-agents. The cord turns amber near a limit |
| Label at a desk | Who sits there and what they spent (Claude Code needs `cost on`; `~` is an estimate) |
| Ring that fills up | How much of its limit an agent has used |
| Raised hand, amber ring | Has a question for you |
| Grey, red ring | Stopped |
| Clock badge | No news for 10 minutes: a long command, or its finish got lost. Its minutes stand still |
| On the sofa | Waiting for your next prompt |

Also there: a timeline you can replay, a searchable log, hiring sub-agents (writes `.claude/agents/<name>.md`), desktop alerts, day and night.

Keys: `n` next question · `Space` play or pause a replay · `Esc` back to live · `Ctrl`/`Cmd` + scroll to zoom

## Commands

```
npx agentreins-office [start]          Open the office
npx agentreins-office init [dir]       Connect a project
npx agentreins-office remove [dir]     Disconnect it
npx agentreins-office cost on|off      Token and cost tracking (~/.claude/settings.json)
npx agentreins-office doctor [dir]     Check that its agents reach the office
npx agentreins-office report [dir]     Its last days in short: work, cost, brakes right or wrong

--budget <usd>         Budget for each team
--agent-budget <usd>   Limit for each sub-agent: dollars,
--agent-minutes <n>      minutes of work,
--agent-calls <n>        and tool calls
--loop <n>             Ask you when an agent makes the same call n times (default 8, 0 = off)
--approve-wait <s>     How long a question waits for you (default 90, 0 = don't wait)
--port <n>             Port (default 7788, or AGENTREINS_PORT)
--db <path>            History (default ~/.agentreins/agentreins.db, or AGENTREINS_DB)
--codex                init/remove: Codex (.codex/hooks.json)
--shared               init/remove: .claude/settings.json (committed, affects teammates)
--project <name>       init: name shown in the office. report: which project
--days <n>             report: how far back, up to 30 days (default 14)
```

Installed it with `npm install -g agentreins-office`? Then the command is just `agentreins`. Another port? Use the same `--port` for `init` and `cost on`. The plugin always uses 7788. After an upgrade, run `init` again.

## Claude Code and Codex

| | Claude Code | Codex |
| --- | --- | --- |
| Watch, timeline, replay | Yes | Yes |
| Limits in minutes and tool calls, loop brake | Yes | Yes |
| Tokens and cost | Yes, with `cost on` | Yes. Dollars are an estimate |
| Limits in dollars, budgets | Yes, with `cost on` | They only warn |
| Stop | Ends the agent's turn | Refuses every further tool call |
| Approve or deny | Yes | Yes |

Tested live with Claude Code 2.1.355 and Codex 0.147.0 on Linux. The tests also pass on macOS and Windows, but it hasn't been used with a live agent there yet. On Windows, Claude Code needs Git Bash (part of Git for Windows) to run the hooks.

## What it stores

| Stored | Not stored |
| --- | --- |
| Time, project, session and agent ids, event type, tool name | File contents |
| One line per event: command, path, search or URL, or the first 200 characters of a prompt | Tool output |
| When a brake stepped in, and your Right or Wrong | |
| Model, tokens and cost per agent | Account details from telemetry (dropped on arrival) |

Passwords and keys in those lines are saved as `***`: in `postgres://user:***@host`, `PASSWORD=***`, `--password ***`, `mysql -p***`, `Bearer ***` and keys that start like `ghp_` or `sk-`. These are common shapes, not every secret. A request card shows the full command, so you know what you approve; it's never saved.

One file: `~/.agentreins/agentreins.db`. Events older than 30 days are deleted at startup; delete the file to clear everything. agentreins never reads your Claude or Codex login.

Codex's hooks carry no tokens, so agentreins reads them from the session logs of the agents it watches (`~/.codex/sessions`). Those logs also hold the conversation; only the numbers and the model name are kept.

## Good to know

- A stop or a limit lands at the agent's next step, not in the middle of a command.
- Limits are off until you set one. They cover sub-agents, not the lead; the lead has the team budget.
- Hooks are small `curl` commands, so `curl` must be installed (macOS and Windows 10+ come with it).
- Warnings on requests are simple pattern checks. No warning doesn't mean a command is safe.
- Hooks don't say which sub-agent started which, so nested ones sit with the same team.
- The loop brake counts a sub-agent's edit as progress for the lead, but not for the other sub-agents.
- Costs are Claude Code's own estimates. For Codex, agentreins multiplies tokens by OpenAI's API prices ([the list](src/events/codex-usage.ts)). That isn't your bill: a ChatGPT plan is paid differently, and Fast mode's higher price isn't counted.

## Contributing

```bash
git clone https://github.com/hoysengleang/agentreins.git
cd agentreins && npm install
npm run demo     # then open http://127.0.0.1:7799/?demo
npm run check    # types, tests, build
```

[CONTRIBUTING.md](CONTRIBUTING.md) · [How it's built](docs/ARCHITECTURE.md) · [Changes](CHANGELOG.md) · [Report a security problem](SECURITY.md)

## License

MIT. agentreins is an independent project. It is not affiliated with or endorsed by Anthropic or OpenAI.
