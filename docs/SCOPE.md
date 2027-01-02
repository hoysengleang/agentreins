# agentreins v0.1: current scope

Status: **v0.1.0 released on 2026-12-22**, on GitHub and npm. Scope marked 2026-12-20; widened by the owner on 2026-12-22 with limits per sub-agent, the loop brake, Codex and the plugin, and for 0.2 on 2027-01-01 with the Board and any agent, paid or on your own computer.

The source is at https://github.com/hoysengleang/agentreins. The npm package is called `agentreins-office`, because npm refuses `agentreins` as too similar to `agent-reins`; the product and the command stay agentreins. The owner runs `npm publish` (see [Release gate](#release-gate)).

## In scope (built in v0.1)

Everything below is in the code today and builds (`npm run typecheck`, `npm run build` and `npm test` pass on Node 22.22.1, 22.23.2 and 26.13.1). On older Node the CLI prints the version it needs.

### Connect any agent

| Feature | Where | Notes |
| --- | --- | --- |
| Agent tools by name | `src/tools.ts` | Claude Code, Codex, OpenCode, Hermes, Gemini CLI, Cursor, Copilot CLI, Qwen Code, Factory Droid, Goose. The first four were tried with the real ones, the others are made from their docs and say so ([CONNECT.md](CONNECT.md)). |
| `init` / `remove` | `src/setup/connect.ts`, `src/setup/init.ts` | Connects every agent tool on this computer, or those named with `--agent`. Writes quiet `curl` hooks to each tool's own settings file in the project, or a small plugin file (OpenCode, Hermes, Goose). A plugin for all projects at once (Hermes) only when it's named. Leaves other hooks alone, updates its own in place on re-run (older HTTP hooks too), removes only its own. |
| **+** on the page | `ui/panels/connect.js`, `GET /api/tools`, `POST /api/connect` | The same with a click: which tools are here, connected and heard from. Only for the folder the office was started in, or one an agent has worked in. Never your home or a whole drive. |
| `run -- <command>` | `src/run.ts` | Any other program as an agent: at work or not, and Stop ends it with everything it started. Its own script can add steps through `AGENTREINS_URL`. |
| Open format | `POST /hooks/any`, `src/events/dialects.ts` | Eleven events and five answers in plain JSON, for an agent of your own. Mistakes are answered with what's wrong, and never keep an agent from its work. |
| Claude Code plugin | `plugin/`, `.claude-plugin/` | The same hooks for every project, port 7788. Fine together with `init`: the same event counts once. |
| Hook events | `src/events/dialects.ts`, `src/events/normalize.ts` | Every tool's events in Claude Code's words: `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd`. Codex: the same without `PostToolUseFailure`. |
| Fail open | hooks, plugins | If agentreins is down, the agent carries on and nothing is shown. 10 s hook timeout, 120 s where the user may be asked (`PreToolUse`, `PermissionRequest`), 3 s for `SessionEnd`. |
| `doctor` | `src/setup/doctor.ts` | Checks `curl`, hooks and plugins, ports, the office and its version, a test event that isn't saved, which agents were heard from, and costs. Ends with exit code 1 if something needs repair. |
| `report` | `src/report.ts` | One project's last days (default 14, up to 30): sessions, sub-agents, tool calls, working time, cost, brakes right, wrong or not marked, agents stopped by hand. Reads the history only. |
| `cost on` / `cost off` | `src/setup/cost.ts` | Six OTel keys in `~/.claude/settings.json`. Refuses if the user already has their own telemetry. `cost off` removes only what it added. |

### Server and storage

| Feature | Where | Notes |
| --- | --- | --- |
| Local server | `src/server/server.ts` | `node:http` on `127.0.0.1:7788`, no runtime dependencies. Everything the page reads or presses needs its key (`src/server/key.ts`, kept in `~/.agentreins/key`, shown only in a real terminal); agents' events need none. Host-header check (DNS rebinding), JSON-only + Origin check on `POST /api/*`, 5 MB body cap. |
| Live stream | `GET /stream` | Server-Sent Events to the page. |
| Open requests | `GET /api/approvals` | Every request waiting for an answer, on all floors. |
| Telemetry receiver | `POST /v1/logs` | OTLP over HTTP, http/json or http/protobuf (own small decoder, no dependency), plain or gzip, 5 MB cap after unzipping. Tokens and cost per agent from `claude_code.api_request`. Account details dropped on arrival. |
| History | `src/store.ts` | SQLite at `~/.agentreins/agentreins.db`, readable by you only. Events older than 30 days deleted at startup. Stores one-line summaries, never file contents or tool output. Passwords and keys in common shapes are saved as `***` (`src/events/secrets.ts`). |

### Control

| Feature | Notes |
| --- | --- |
| Limits per sub-agent | Dollars, minutes (time idle doesn't count) and tool calls. Default per office (`--agent-*`), per project and per agent in the page. 80%: told to wrap up. 100%: asked for its report, twice. Then stopped. Never the lead. |
| Loop brake | The same call with no new edit in between, or the same round of up to 12 calls (a `sleep`, `echo`, `2>&1` or a `cd` to the same folder around it is ignored; `head`, `tail` and other folders are not; a sub-agent's edit counts for its lead too; so do commands that write, like `sed -i`, `git commit` or `cargo fmt`, and MCP tools that edit; the same edit made again doesn't count; for MCP tools anything new the agent does counts, and so does a different answer, compared as a short hash that is kept in memory only, without dates, times and ids; a call that failed doesn't count as either; waiting for sub-agents is never a loop): advice at half of `--loop` (default 8), a question in the office at the limit, refused if nobody answers, stopped after 3 more. |
| Right or wrong | The user's verdict on each brake (limit, budget, loop). One brake, one verdict, however many steps it took. Never on their own Stop. |
| Talking to agents | A new team and each new sub-agent are told what agentreins is, at the first event where their tool can pass it on (Goose never can). The user's words are marked "Message from the user, typed in agentreins:". The lead hears why a sub-agent was stopped and what the user told it. |
| Stop one agent or a whole team | Next hook answered with `continue: false` (and a deny on a pending tool call). Codex, Hermes, Cursor, Copilot CLI and Goose can't end a turn from a tool hook, so every further call is refused. Next user prompt clears a manual stop. |
| Budgets | `--budget <usd>` default per team, editable in the page. Hitting it stops the team until the budget is raised. |
| Approvals in the office | `PermissionRequest` held up to `--approve-wait` (default 90 s, max 110) while the page is open: Approve, Always allow, Deny with reason, Answer in terminal. Pending requests live in memory only. |
| Hire a sub-agent | For Claude Code, so only in projects it works in. Writes `<project>/.claude/agents/<name>.md`. Name, tools (fixed allow-list), model and lengths are validated; never overwrites. |

### Office page (`ui/`, no build step)

- One screen: teams and staff on the left, office in the middle, requests and the selected agent on the right, timeline below. Stacks on small screens.
- Isometric 3D office on canvas (`ui/office/`): one floor per project, lead at the big desk, sub-agents walk in and take desks, go to the lead's desk when they need permission, sit on the lounge sofa when idle. A cord on the floor joins each sub-agent to its lead. Each rug carries the team's task and spend. Each desk label carries its agent's own spend.
- Board, the other way to see the same agents (`ui/board/`, key `b`): cards in Working, Worth a look (repeats a call, 80% of a limit, no news), Needs you and Done. Every column comes from what hooks report; nothing is guessed. Each agent sits behind their card as a 3D person (`ui/crew/`, WebGL 2, everything made in code) and carries it when it changes column. Without WebGL 2 there are drawings; for people who ask their system for less movement, nothing moves. Every agent has a pointer with its name; near the user's own pointer they hide.
- Day and night (follows the system, or the button). At night only desks in use are lit.
- State rings: running, needs you (amber), stopped (red), idle. Monitors show what the agent is doing.
- Requests from every floor in one list, with plain warnings for risky commands (`ui/lib/cautions.js`, pattern checks only). Buttons wait half a second after a card appears or moves, so a click can't land on the wrong request.
- Agent card: current action, tool calls, tokens, cost, model, limits, recent steps, Stop. A ring on the floor and the cord to the lead show how close an agent is to its limit.
- Timeline with a lane per agent, and replay of the latest 1,000 or so events (`ui/timeline/`).
- Log with a filter.
- Brakes: every time one stepped in, with Right and Wrong. The tab counts the ones not marked yet.
- Alerts in the tab title, tab icon and project tab; desktop alerts are opt-in.
- Wardrobe per role and theme (saved in the browser's `localStorage`).
- Demo office at `/?demo` with made-up agents; it never talks to the server's API (`ui/demo.js`).
- Visual direction: natural/classic (paper, ink, bottle green, eucalyptus, oak, amber; serif headings in the office, sans on the board). Not pixel art, not generic SaaS.

### CLI

`start`, `init [dir]`, `remove [dir]`, `run -- <command>`, `cost on|off`, `doctor [dir]`, `report [dir]`, with `--port`, `--db`, `--budget`, `--agent-budget`, `--agent-minutes`, `--agent-calls`, `--loop`, `--approve-wait`, `--agent` (and `--codex`), `--shared`, `--project`, `--name`, `--days`, `-v`, `-h`.

## Out of scope for v0.1

Deferred on purpose. Do not start these until v0.1 is released or the owner re-scopes.

- Ship gate (keep an agent working while tests fail)
- Dollar limits that stop a Codex agent (its dollars are estimates, so they only warn)
- Starting agents from the office
- Model proxy for any OpenAI- or Anthropic-compatible client
- Packages for Python or TypeScript. The open format needs none
- Answering Hermes' questions from the office (they are only shown)
- Tokens and dollars of Gemini CLI, Cursor, Copilot CLI, Qwen Code, Factory Droid and Goose
- Meeting room for agent teams that talk to each other
- Knowing which sub-agent started which (hooks don't say; nested sub-agents sit with the same team)
- Stopping mid-command (a stop lands at the agent's next step)
- Any cloud, account or multi-user feature

## Known gaps (candidates for next week)

- ~~No automated tests.~~ Added 2026-12-21: `npm test` runs the tests with `node:test` (via `tsx`) over hooks, `init`/`remove`, `cost on`/`off`, hiring, the store, and the server's security checks, Stop, budgets and approvals. Since 2026-12-22 they also cover the page's labels, warnings, timeline and replay (replay is checked against the store after every event). Drawing and clicks are still checked by hand.
- ~~Telemetry accepts http/json only.~~ Added 2026-12-21: http/protobuf and gzip are accepted too. The decoder is tested against a hand-encoded OTLP message and was checked against a live Claude Code 2.1.353 protobuf export on 2026-12-21; `cost on` still sets http/json.
- Costs are Claude Code's own estimates. Codex: tokens from its session logs times a built-in price list (`src/events/codex-usage.ts`), marked `~`. Check the list when OpenAI changes prices or adds models.
- Wardrobe choices don't follow the user across browsers.
- `docs/Agent mission control research.md` still uses the old working name `agentgate`. It is a private planning note and is git-ignored.

## Release gate

Each step needs the owner's explicit OK, in this order:

1. ~~Decide whether `docs/Agent mission control research.md` ships in the public repo.~~ Done 2026-12-21: it stays out (listed in `.gitignore`).
2. ~~First git commit on a branch.~~ Done 2026-12-21: local only, no remote. Branch is `main`.
3. ~~Create the public GitHub repo (`hoysengleang/agentreins`) and push.~~ Done 2026-12-21.
4. ~~Commit, remove `"private": true` from `package.json`.~~ ~~`npm login`, `npm publish`.~~ Done 2026-12-22.
5. ~~Push `main`, after npm: the README tells people to use `npx agentreins-office`.~~ Done 2026-12-22.

Before step 4, re-run a manual end-to-end check (start, `init` in a test project, a sub-agent task, a limit, Stop, an approval, `cost on`). `npm publish` runs typecheck, tests and build itself (`prepublishOnly`).

Attack round and pilot 2027-01-02 of 0.2.0 on Linux, installed from its package, before release.

- The attacks, each against a running office with a memory limit of its own. Found and fixed: everything under "Harder to break" in the [changelog](../CHANGELOG.md). Held: 156 tries without the key, a hostile page in Chrome 159 (12 ways, from this computer and from the internet) and in Firefox 157 (the address that closed older versions), projects, names and events made to do harm, 12,000 open connections, a stranger's program at the office's address while its page is open (it never got the key, and the page came back with the real office), and Enter held or tapped on a website that sends its tab to one of the office's buttons. Still open, and written down in [SECURITY.md](../SECURITY.md): a stranger's program at the address of a closed office, and Codex not saying that a command leaves its sandbox.
- Clicks that a website steals, with a real pointer and real windows on a screen of their own (GNOME 46, Wayland and X11, Chrome 159 and Firefox 157): a popup over the office that closes under a double click, or while you move and click. In Chrome both approved a request in 0.1.7 and 0.1.8, and neither does in 0.2.0. A normal click from another window still counts the first time. Without real windows: the website's own tab turning into the office, by a link or by Back, with up to 35 clicks exactly on Approve.
- The pilot, offline with a stand-in model. Claude Code 2.1.358, Codex 0.147.0, OpenCode 1.18.23 and Hermes 0.23.0, each: a sub-agent, the loop brake, Stop for the lead and for one sub-agent, a limit of two calls per sub-agent, the office killed while they work (all carried on), and file contents, output and passwords looked for in the history (none there). A budget with Claude Code and OpenCode. Answers with real clicks in Chrome: Claude Code in an interactive session in both views (approve, deny, always allow, Stop), Codex in one on the Board (approve, deny, Stop). Stop for a program started with `run`. It found four mistakes, all fixed: a Codex that edits in the shell was refused as a loop, what an agent wrote into a file with a shell command ended up in the history, an empty `.git` in `/tmp` was taken for a repository, and the page forgot that you had chosen the Board.
- With a live model: Claude Code, Haiku, `claude -p`, approved and denied on the Board, with a sub-agent and the cost of each desk.
- Not tried: this version of Codex's side with a live model, the real Gemini CLI, Cursor, Copilot CLI, Qwen Code, Factory Droid and Goose, Safari, macOS and Windows.

Check 2027-01-01 of the 0.2.0 build on Linux, before release, without internet and with a stand-in model. Claude Code 2.1.358, Codex 0.147.0, OpenCode 1.18.23 and Hermes 0.23.0, each: `init`, `doctor`, a lead with a sub-agent, a failing call, tokens, the loop brake, Stop for the lead and for one sub-agent, `remove`. A Codex lead that waits 11 times for its sub-agent, without a brake. OpenCode's questions answered in the office: approve, always allow, deny, Stop. Gemini CLI, Cursor, Copilot CLI, Qwen Code, Factory Droid and Goose: only with made-up events in the shape of their docs. The Board in Chrome with 41 cards: 60 frames a second. Not tried: this version with a live model, in an interactive session, in Firefox or Safari, on macOS or Windows.

Check 2026-12-31 of the 0.1.8 build on Linux, before release, `--loop 4`. Claude Code 2.1.358, Haiku, `claude -p`: `cargo add` then `cargo test` three times without advice, and a stuck sub-agent. Codex 0.147.0 with a live model: loop advice, a question answered in the office. Each was one brake, marked in the page and shown by `report`. Not tried live: limits and budgets as brakes, an interactive session, macOS or Windows.

End-to-end check 2027-01-01 of 0.2.0 on Linux, installed from its package. Claude Code 2.1.358 with a live model (Haiku, `claude -p`): 13 clicks with a look at the page after each (left alone), and a button that never works (the model read the advice at the 4th round and stopped). The rest offline with a stand-in model. Claude Code in an interactive session: approve, Stop, the next prompt, exit; and with `claude -p` an edit, its undo and a test over and over (stopped), a tool that keeps failing (stopped), and an agent that goes for the office's buttons and key (refused, and 401 where the refusal missed it). Codex 0.147.0, `codex exec`: a lead that waits 12 times for its sub-agent (left alone), and the same command 12 times (every call refused from the 8th). The locked page, a pasted and a clicked link, and Approve in Chrome 159 and Firefox 157, the Board in both. Ctrl+Z on the office in a real terminal. Not tried: Codex with a live model or in an interactive session, Safari, any agent on macOS or Windows.

End-to-end check 2026-12-31 of 0.1.7 on Linux, installed from its package: `doctor` with nothing set up, with everything set up and against a 0.1.6 office. Claude Code 2.1.358, Haiku, `claude -p`: a lead that tests after each sub-agent's edit, and a stuck sub-agent ([PROOF.md](PROOF.md)). Codex 0.147.0 with a live model: watch and loop brake advice. Not tried live: this version in an interactive session, on macOS or Windows.

End-to-end check 2026-12-28 of 0.1.5 on Linux, installed from its package. Claude Code 2.1.355, Haiku, `claude -p`: sub-agents, cost per desk, edit approval, Stop on a request, tool call limit, loop brake. Codex 0.147.0 with a live model: watch, one sub-agent, approve, Stop, loop brake warning. Not tried live: deny and sub-agent limits in Codex, any agent on macOS or Windows.

End-to-end check 2026-12-23, Claude Code 2.1.355 on Linux, Haiku and Sonnet, `claude -p`: loop brake, answers from the office, limit, budget, Stop (also background agents), approve, deny, cost, and the office killed mid-run ([PROOF.md](PROOF.md)). Not tried live: these changes in Codex, in an interactive session, on macOS or Windows.

End-to-end check 2026-12-22, Claude Code 2.1.355 on Linux, Node 22.23.2, model Haiku: loop brake, tool call limit and a question answered in the office, all with real sub-agents ([PROOF.md](PROOF.md)); the plugin in an interactive session, with the office open and closed. Codex 0.147.0 with a stand-in model: loop brake, tool call limit and Stop. Plugin and `init` together: each step counted once. Not tried live: approvals in Codex, any agent on macOS or Windows. Firefox 157 and Chrome both show the office and answer a live agent. On macOS and Windows, CI runs all tests and sends one real hook to a running office.

End-to-end check 2026-12-21, Claude Code 2.1.353 on Linux, Node 26.13.1, model Haiku, a throwaway database. All passed: hooks for the lead and two parallel Explore sub-agents; cost per agent from telemetry (http/json and http/protobuf); Stop mid-task (steps after the stop never ran); Approve (command ran) and Deny with a reason (Claude quoted it back); a budget stop; `cost off`/`cost on` left `~/.claude/settings.json` byte-for-byte as before.
