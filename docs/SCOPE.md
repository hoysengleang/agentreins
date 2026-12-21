# agentreins v0.1: current scope

Status: **scope frozen, unreleased.** Marked 2026-12-20. Improvements resume the week of 2026-12-28.

Nothing is public yet. `package.json` keeps `"private": true`, the git history is local only, and there is no GitHub repo and no npm package. Do not commit, push or publish until the owner says so (see [Release gate](#release-gate)).

## In scope (built in v0.1)

Everything below is in the code today and builds (`npm run typecheck`, `npm run build` and `npm test` pass on Node 22.22.1, 22.23.2 and 26.13.1). On older Node the CLI prints the version it needs.

### Connect to Claude Code

| Feature | Where | Notes |
| --- | --- | --- |
| `init` / `remove` hooks | `src/init.ts` | Writes HTTP hooks to `.claude/settings.local.json` (or `settings.json` with `--shared`). Leaves other hooks alone, updates its own in place on re-run, removes only its own. |
| Hook events | `src/normalize.ts` | `UserPromptSubmit`, `PreToolUse`, `PostToolUse`, `PostToolUseFailure`, `PermissionRequest`, `SubagentStart`, `SubagentStop`, `Stop`, `SessionEnd`. |
| Fail open | hooks | If agentreins is down, Claude Code carries on. 10 s hook timeout, 120 s for `PermissionRequest`. |
| `cost on` / `cost off` | `src/cost.ts` | Six OTel keys in `~/.claude/settings.json`. Refuses if the user already has their own telemetry. `cost off` removes only what it added. |

### Server and storage

| Feature | Where | Notes |
| --- | --- | --- |
| Local server | `src/server.ts` | `node:http` on `127.0.0.1:7788`, no runtime dependencies. Host-header check (DNS rebinding), JSON-only + Origin check on `POST /api/*`, 5 MB body cap. |
| Live stream | `GET /stream` | Server-Sent Events to the page. |
| Telemetry receiver | `POST /v1/logs` | OTLP over HTTP, http/json or http/protobuf (own small decoder, no dependency), plain or gzip, 5 MB cap after unzipping. Tokens and cost per agent from `claude_code.api_request`. Account details dropped on arrival. |
| History | `src/store.ts` | SQLite at `~/.agentreins/agentreins.db`. Events older than 30 days deleted at startup. Stores one-line summaries, never file contents or tool output. |

### Control

| Feature | Notes |
| --- | --- |
| Stop one agent or a whole team | Next hook answered with `continue: false` (and a deny on a pending tool call). Next user prompt clears a manual stop. |
| Budgets | `--budget <usd>` default per team, editable in the page. Hitting it stops the team until the budget is raised. |
| Approvals in the office | `PermissionRequest` held up to `--approve-wait` (default 90 s, max 110) while the page is open: Approve, Always allow, Deny with reason, Answer in terminal. Pending requests live in memory only. |
| Hire a sub-agent | Writes `<project>/.claude/agents/<name>.md`. Name, tools (fixed allow-list), model and lengths are validated; never overwrites. |

### Office page (`ui/`, no build step)

- Isometric 3D office drawn on canvas (`scene.js`, `office.js`): one floor per project, lead at the big desk, sub-agents walk in and take desks, walk to the lead's desk when they need permission, sit on the lounge sofa when idle.
- State rings: running, needs you (amber), stopped (red), idle. Monitors show what the agent is doing.
- Agent card: current action, tool calls, tokens, cost, model, Stop.
- Needs-you alerts in the tab title and project tab.
- Wardrobe per role (saved in the browser's `localStorage`).
- Activity log.
- Visual direction: natural/classic (linen, ink, forest green, terracotta, ochre, serif headings). Not pixel art, not generic SaaS.

### CLI

`start`, `init [dir]`, `remove [dir]`, `cost on|off`, with `--port`, `--db`, `--budget`, `--approve-wait`, `--shared`, `--project`, `-v`, `-h`.

## Out of scope for v0.1

Deferred on purpose. Do not start these until v0.1 is released or the owner re-scopes.

- Ship gate (keep an agent working while tests fail)
- Codex adapter
- Model proxy for any OpenAI- or Anthropic-compatible client
- Python / TypeScript SDK connector
- Meeting room for agent teams that talk to each other
- Knowing which sub-agent started which (hooks don't say; nested sub-agents sit with the same team)
- Stopping mid-command (a stop lands at the agent's next step)
- Any cloud, account or multi-user feature

## Known gaps (candidates for next week)

- ~~No automated tests.~~ Added 2026-12-21: `npm test` runs the tests with `node:test` (via `tsx`) over hooks, `init`/`remove`, `cost on`/`off`, hiring, the store, and the server's security checks, Stop, budgets and approvals. The office page (`ui/`) has no automated tests; it is still checked by hand.
- ~~Telemetry accepts http/json only.~~ Added 2026-12-21: http/protobuf and gzip are accepted too. The decoder is tested against a hand-encoded OTLP message and was checked against a live Claude Code 2.1.353 protobuf export on 2026-12-21; `cost on` still sets http/json.
- Costs are Claude Code's own estimates.
- Wardrobe choices don't follow the user across browsers.
- `docs/Agent mission control research.md` still uses the old working name `agentgate`. It is a private planning note and is git-ignored.

## Release gate

Each step needs the owner's explicit OK, in this order:

1. ~~Decide whether `docs/Agent mission control research.md` ships in the public repo.~~ Done 2026-12-21: it stays out (listed in `.gitignore`).
2. ~~First git commit on a branch.~~ Done 2026-12-21: local only, no remote. Branch is `main`.
3. Create the public GitHub repo (`hoysengleang/agentreins`) and push.
4. Remove `"private": true` from `package.json`, `npm login`, `npm publish`.

Before step 4, re-run a manual end-to-end check (start, `init` in a test project, a sub-agent task, Stop, an approval, `cost on`). `npm publish` runs typecheck, tests and build itself (`prepublishOnly`).

Last end-to-end check: 2026-12-21, Claude Code 2.1.353 on Linux, Node 26.13.1, model Haiku, a throwaway database. All passed: hooks for the lead and two parallel Explore sub-agents; cost per agent from telemetry (http/json and http/protobuf); Stop mid-task (steps after the stop never ran); Approve (command ran) and Deny with a reason (Claude quoted it back); a budget stop; `cost off`/`cost on` left `~/.claude/settings.json` byte-for-byte as before.
