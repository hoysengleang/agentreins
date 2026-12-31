# How agentreins is built

One Node process, one SQLite file, one web page. No runtime dependencies and no build step for the page.

```
Claude Code ─ hooks (curl) ─▶ /hooks/claude ┐
Codex ─────── hooks (curl) ─▶ /hooks/codex  ├─▶ hooks.ts ─▶ store.ts (SQLite)
Claude Code ─ telemetry ────▶ /v1/logs ─────┘      │             │
Codex ─────── session logs ─▶ codex-usage.ts ──────┤             │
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

When a brake steps in, `hooks.ts` also saves it in the `brakes` table: one row from the first advice until the agent makes progress, however many steps that takes. The user's Right or Wrong (`POST /api/mark`) goes on that row.

A lead can't see what happened inside a sub-agent. So when one is stopped, or the user answers it, `hooks.ts` keeps a line about that and adds it when the sub-agent reports back.

Text for agents states facts and gives no orders: Claude treats hook text that sounds like a system command as an attack.

If anything fails on the way, the reply is empty and the agent carries on.

## Where things are

```
src/
  cli.ts, report.ts, store.ts, term.ts
  events/      what agents send, turned into one kind of event
  hooks/       what happens then: limits, loops, questions, replies
  server/      the local web server
  setup/       everything that writes to the user's settings files
ui/            the page, served as it is: no build step
  app.js       start here
  panels/      one file per panel
  office/      the drawing
  timeline/    timeline and replay
  lib/         shared helpers and words
test/          same folders as src/, plus ui/
plugin/        the Claude Code plugin
```

| Path | What it is |
| --- | --- |
| `src/cli.ts` | Commands and options |
| `src/server/server.ts` | Routes and safety checks (Host, Origin, JSON only) |
| `src/hooks/hooks.ts` | What happens when an agent does something |
| `src/hooks/guard.ts` | The rules for limits and loops |
| `src/hooks/replies.ts` | Reply formats, one per tool |
| `src/events/normalize.ts` | Hook and telemetry payloads to events |
| `src/events/secrets.ts` | Hides passwords and keys before a line is saved |
| `src/events/codex-usage.ts` | Tokens from Codex's session logs, and the price list for its estimated dollars |
| `src/hooks/approvals.ts` | Questions waiting for the user (in memory only) |
| `src/store.ts` | SQLite: events, sessions, agents, limits, brakes |
| `src/report.ts` | `report`: one project's last days in the terminal. Only reads |
| `src/server/pages.ts`, `src/server/http.ts` | Live stream to open pages; small HTTP helpers |
| `src/setup/init.ts`, `src/setup/cost.ts` | Edits to the user's settings, and undoing them |
| `src/setup/doctor.ts` | `doctor`: checks every step from hook to office. Never runs a command it finds in a settings file |
| `src/events/otlp-proto.ts` | Decoder for http/protobuf telemetry |
| `src/setup/agents.ts` | Writes `.claude/agents/<name>.md` for hired sub-agents |
| `src/term.ts` | Terminal colors and columns |
| `ui/app.js` | Starts the page: live connection and timers |
| `ui/state.js` | What the page knows right now |
| `ui/page.js` | Loads the data and draws every panel; which project, agent and moment you're looking at |
| `ui/actions.js` | Every button, form and key |
| `ui/api.js`, `ui/stage.js` | Calls to the server or the demo; the one office and one timeline on the page |
| `ui/panels/teams.js`, `ui/panels/limits.js`, `ui/panels/staff.js` | Left side |
| `ui/panels/requests.js`, `ui/panels/agent.js` | Right side: questions, and the selected agent |
| `ui/panels/bar.js`, `ui/panels/dock.js`, `ui/panels/welcome.js` | Top bar; timeline, log and brakes; an empty office |
| `ui/panels/parts.js`, `ui/lib/dom.js` | Pieces that panels share; the small renderer behind them |
| `ui/office/office.js` | Who sits and walks where |
| `ui/office/people.js`, `ui/office/furniture.js`, `ui/office/room.js` | How each of them is drawn |
| `ui/office/shapes.js` | Projection, boxes and colors behind the drawing |
| `ui/timeline/timeline.js`, `ui/timeline/replay.js` | Timeline lanes; rebuilding the office from past events |
| `ui/lib/labels.js`, `ui/lib/cautions.js` | Words on the page; warnings on risky requests |
| `ui/demo.js` | The made-up agents behind `/?demo` |
| `ui/theme.js` | Day or night, set before the first paint |
| `plugin/`, `.claude-plugin/` | The Claude Code plugin: the same hooks as `init`, for every project |
| `scripts/bench.mjs` | `npm run bench` |

## I want to…

| | Start here |
| --- | --- |
| Change when an agent is warned or stopped | `src/hooks/guard.ts` and `test/hooks/guard.test.ts` |
| Support another coding tool | `normalize.ts` (events), `replies.ts` (answers), `init.ts` (hooks), `HOOKS` in `server.ts` |
| Hide another kind of secret | `src/events/secrets.ts` and `test/events/secrets.test.ts` |
| Warn about another risky command | `ui/lib/cautions.js` and `test/ui/page.test.ts` |
| Change a panel | Its file in `ui/panels/`, then show it in `ui/demo.js` |
| Add a button | `data-act="name"` in the panel, and `name` in `ACTIONS` in `ui/actions.js` |
| Add furniture | `ui/office/furniture.js`, then place it in `ui/office/office.js` |
| Change hair, clothes or badges | `ui/office/people.js` |

## Things that must stay in step

- In `ui/`, imports go one way: `app.js` → `actions.js` → `page.js` → `panels/` → `state.js` and `lib/`. A panel never imports `page.js`.
- `Store.record()` and `ui/timeline/replay.js` follow the same rules. A test compares them after every event.
- "No news" is worked out when someone looks, never stored: `view()` in `src/store.ts` and `statusAt()` in `replay.js`, with the same `QUIET_AFTER`. A test compares them.
- `report` and the Brakes tab describe a brake in the same words: `src/report.ts` and `brakeText()` in `ui/lib/labels.js`. A test compares them.
- `plugin/hooks/hooks.json` and `init` send the same hooks. A test compares them.
- `package.json` and `plugin/.claude-plugin/plugin.json` have the same version. A test checks it.
- Both plugin and `init` in one project is fine: the same event sent twice counts once.
