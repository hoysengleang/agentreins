# How agentreins is built

One Node process, one SQLite file, one web page. No runtime dependencies and no build step for the page.

```
Claude Code ─ hooks (curl) ─▶ /hooks/claude ┐
Codex ─────── hooks (curl) ─▶ /hooks/codex  ├─▶ hooks.ts ─▶ store.ts (SQLite)
Claude Code ─ telemetry ────▶ /v1/logs ─────┘      │             │
     ▲                                             ▼             ▼
     └── go on, advice, no, stop ◀── replies.ts ◀─ guard.ts   /stream, /api/* ─▶ ui/
```

## One tool call, step by step

1. The agent wants to run a tool. Its `PreToolUse` hook posts the details with `curl` and waits.
2. `normalize.ts` turns them into one event. Same shape for Claude Code and Codex.
3. `hooks.ts` asks, in this order: did the user stop it? Is its limit used up? Is it going in circles?
4. `guard.ts` answers the last two. It's pure: numbers in, verdict out.
5. `replies.ts` says the verdict in the words Claude Code or Codex understands. No verdict means an empty reply, and the tool runs.
6. `store.ts` saves the event. `pages.ts` tells the open pages, and they fetch what's new.

If anything fails on the way, the reply is empty and the agent carries on.

## Where things are

| Path | What it is |
| --- | --- |
| `src/cli.ts` | Commands and options |
| `src/server.ts` | Routes and safety checks (Host, Origin, JSON only) |
| `src/hooks.ts` | What happens when an agent does something |
| `src/guard.ts` | The rules for limits and loops |
| `src/replies.ts` | Reply formats, one per tool |
| `src/normalize.ts` | Hook and telemetry payloads to events |
| `src/approvals.ts` | Questions waiting for the user (in memory only) |
| `src/store.ts` | SQLite: events, sessions, agents, limits |
| `src/pages.ts`, `src/http.ts` | Live stream to open pages; small HTTP helpers |
| `src/init.ts`, `src/cost.ts` | Edits to the user's settings, and undoing them |
| `src/otlp-proto.ts` | Decoder for http/protobuf telemetry |
| `src/agents.ts` | Writes `.claude/agents/<name>.md` for hired sub-agents |
| `src/term.ts` | Terminal colors and columns |
| `ui/app.js`, `ui/dom.js` | Panels, buttons, live updates; the small renderer behind them |
| `ui/office.js`, `ui/scene.js` | Who sits and walks where; how furniture and people are drawn |
| `ui/timeline.js`, `ui/replay.js` | Timeline lanes; rebuilding the office from past events |
| `ui/labels.js`, `ui/cautions.js` | Words on the page; warnings on risky requests |
| `ui/demo.js` | The made-up agents behind `/?demo` |
| `ui/theme.js` | Day or night, set before the first paint |
| `plugin/`, `.claude-plugin/` | The Claude Code plugin: the same hooks as `init`, for every project |
| `scripts/bench.mjs` | `npm run bench` |

## I want to…

| | Start here |
| --- | --- |
| Change when an agent is warned or stopped | `src/guard.ts` and `test/guard.test.ts` |
| Support another coding tool | `normalize.ts` (events), `replies.ts` (answers), `init.ts` (hooks), `HOOKS` in `server.ts` |
| Warn about another risky command | `ui/cautions.js` and `test/page.test.ts` |
| Add something to the page | `ui/app.js`, then show it in `ui/demo.js` |
| Add furniture | `ui/scene.js` |

## Things that must stay in step

- `Store.record()` and `ui/replay.js` follow the same rules. A test compares them after every event.
- `plugin/hooks/hooks.json` and `init` send the same hooks. A test compares them.
- `package.json` and `plugin/.claude-plugin/plugin.json` have the same version. A test checks it.
- Both plugin and `init` in one project is fine: the same event sent twice counts once.
