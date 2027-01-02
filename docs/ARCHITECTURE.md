# How agentreins is built

One Node process, one SQLite file, one web page. No runtime dependencies and no build step for the page.

```
Claude Code, Codex, Gemini CLI … ─ hooks (curl) ─▶ /hooks/<tool> ┐
OpenCode, Hermes, your own agent ─ JSON ─────────▶ /hooks/any ───┼─▶ dialects.ts ─▶ hooks.ts ─▶ store.ts (SQLite)
any other command ──────────────── run.ts ───────▶ /hooks/any ───┘                     │             │
Claude Code ────────────────────── telemetry ────▶ /v1/logs ───────────────────────────┤             │
Codex ──────────────────────────── session logs ─▶ codex-usage.ts ─────────────────────┤             │
     ▲                                                                                 ▼             ▼
     └── go on, advice, no, stop ◀──────────────────────────────────── replies.ts ◀─ guard.ts     /stream, /api/* ─▶ ui/
```

## One tool call, step by step

1. The agent wants to run a tool. Its hook posts the details and waits.
2. `dialects.ts` says them in Claude Code's words, whatever tool they come from. `normalize.ts` makes one event of them.
3. `hooks.ts` asks, in this order: did the user stop it? Is its limit used up? Is it going in circles?
4. `guard.ts` answers the last two. It's pure: numbers in, verdict out.
5. `replies.ts` says the verdict in the words that tool understands. No verdict means there's nothing to say, and the call runs.
6. `store.ts` saves the event. `pages.ts` tells the open pages, and they fetch what's new.

When a brake steps in, `hooks.ts` also saves it in the `brakes` table: one row from the first advice until the agent makes progress, however many steps that takes. The user's Right or Wrong (`POST /api/mark`) goes on that row.

A lead can't see what happened inside a sub-agent. So when one is stopped, or the user answers it, `hooks.ts` keeps a line about that and adds it when the sub-agent reports back.

Text for agents states facts and gives no orders: Claude treats hook text that sounds like a system command as an attack.

Not every tool can hear everything: some only listen when a call has ended, and some can be refused but not stopped. `VOICES` in `replies.ts` knows. What can't be said now is kept for the next event where it can.

If anything fails on the way, the agent carries on.

## Where things are

```
src/
  cli.ts, report.ts, run.ts, store.ts, term.ts
  tools.ts     the agent tools: their names, events and settings files
  events/      what agents send, turned into one kind of event
  hooks/       what happens then: limits, loops, questions, replies
  server/      the local web server
  setup/       everything that writes to the user's settings files
ui/            the page, served as it is: no build step
  app.js       start here
  board/       the cards
  crew/        the 3D people behind them
  panels/      one file per panel
  office/      the drawing
  timeline/    timeline and replay
  lib/         shared helpers and words
test/          same folders as src/, plus ui/
connectors/    plugin files for OpenCode, Hermes and Goose
plugin/        the Claude Code plugin
```

| Path | What it is |
| --- | --- |
| `src/cli.ts` | Commands and options |
| `src/tools.ts` | Every agent tool: what it calls its events, and where its hooks or plugin go |
| `src/server/server.ts` | Routes and safety checks (Host, Origin, key, JSON only) |
| `src/server/key.ts`, `src/server/ask.ts` | The key of the page; asks an office something, and whether it's really yours |
| `src/hooks/hooks.ts` | What happens when an agent does something |
| `src/hooks/guard.ts` | The rules for limits and loops |
| `src/hooks/replies.ts` | Reply formats, one per tool, and what each tool can hear |
| `src/hooks/handoffs.ts` | Which task each sub-agent was given |
| `src/hooks/request.ts` | What you get to read before you approve something |
| `src/hooks/own.ts` | Notices an agent that reaches for the office's buttons or key |
| `src/events/dialects.ts` | Every tool's words, and the open format of `/hooks/any`, in Claude Code's |
| `src/events/normalize.ts` | Hook and telemetry payloads to events |
| `src/events/words.ts` | Cleans and cuts what others say: names, ids, folders, text for the terminal |
| `src/events/secrets.ts` | Hides passwords and keys before a line is saved |
| `src/events/codex-usage.ts` | Tokens from Codex's session logs, and the price list for its estimated dollars |
| `src/hooks/approvals.ts` | Questions waiting for the user (in memory only) |
| `src/store.ts` | SQLite: events, sessions, agents, limits, brakes |
| `src/run.ts` | `run`: any command as an agent in the office |
| `src/report.ts` | `report`: one project's last days in the terminal. Only reads |
| `src/server/pages.ts`, `src/server/http.ts` | Live stream to open pages; small HTTP helpers |
| `src/setup/connect.ts` | Connects a tool and takes it out again. Used by the command line and the page |
| `src/setup/init.ts`, `src/setup/cost.ts` | What `init` and `remove` say; `cost on` and `cost off` |
| `src/setup/files.ts` | Reads and writes files in a project, which may come from somebody else |
| `src/setup/doctor.ts` | `doctor`: checks every step from hook to office. Never runs a command it finds in a settings file |
| `src/events/otlp-proto.ts` | Decoder for http/protobuf telemetry |
| `src/setup/agents.ts` | Writes `.claude/agents/<name>.md` for hired sub-agents |
| `src/term.ts` | Terminal colors and columns |
| `ui/app.js` | Starts the page: live connection and timers |
| `ui/state.js` | What the page knows right now |
| `ui/page.js` | Loads the data and draws every panel; which project, agent and moment you're looking at |
| `ui/actions.js`, `ui/lib/meant.js` | Every button, form and key; whether a click was meant for this page |
| `ui/api.js`, `ui/stage.js` | Calls to the server or the demo; the one office and one timeline on the page |
| `ui/key.js`, `ui/panels/lock.js` | The key that this browser remembers; what you see without one |
| `ui/panels/teams.js`, `ui/panels/limits.js`, `ui/panels/staff.js` | Left side |
| `ui/panels/requests.js`, `ui/panels/agent.js` | Right side: questions, and the selected agent |
| `ui/panels/bar.js`, `ui/panels/dock.js`, `ui/panels/welcome.js` | Top bar; timeline, log and brakes; an empty office |
| `ui/panels/connect.js` | Connecting agents: the window behind **+**, and the list on the first screen |
| `ui/panels/parts.js`, `ui/lib/dom.js` | Pieces that panels share; the small renderer behind them |
| `ui/office/office.js` | Who sits and walks where |
| `ui/office/people.js`, `ui/office/furniture.js`, `ui/office/room.js` | How each of them is drawn |
| `ui/office/shapes.js` | Projection, boxes and colors behind the drawing |
| `ui/board/columns.js` | Which column a card belongs in, without the DOM |
| `ui/board/board.js`, `ui/board/board.css` | The board and its cards |
| `ui/board/motion.js`, `ui/board/trip.js` | How cards move; the path of a carried card, without the DOM |
| `ui/board/lines.js` | The lines from a lead to its sub-agents |
| `ui/board/pointers.js` | The agents' pointers, and how they keep away from yours |
| `ui/crew/crew.js` | Every 3D person on the page: who can be seen, what they do, when to paint |
| `ui/crew/pose.js` | What someone does, as joints: type, read, wave, carry and the rest |
| `ui/crew/shape.js`, `ui/crew/body.js`, `ui/crew/builder.js` | Turns formulas into triangles; the body and its clothes; builds them in a worker |
| `ui/crew/draw.js` | Paints people with WebGL 2: skin, wool, hair, faces, light |
| `ui/timeline/timeline.js`, `ui/timeline/replay.js` | Timeline lanes; rebuilding the office from past events |
| `ui/lib/labels.js`, `ui/lib/cautions.js`, `ui/lib/visible.js` | Words on the page; warnings on risky requests; writes out hidden characters in them |
| `ui/lib/tools.js` | Names and marks of the agent tools; the code to paste for your own agent |
| `ui/demo.js` | The made-up agents behind `/?demo` |
| `ui/theme.js` | Day or night, set before the first paint |
| `connectors/` | The plugin files of OpenCode, Hermes and Goose. The first two speak the open format, so they're also examples of it |
| `plugin/`, `.claude-plugin/` | The Claude Code plugin: the same hooks as `init`, for every project |
| `scripts/bench.mjs` | `npm run bench` |

## I want to…

| | Start here |
| --- | --- |
| Change when an agent is warned or stopped | `src/hooks/guard.ts` and `test/hooks/guard.test.ts` |
| Support another agent tool | With command hooks: `src/tools.ts` (events, settings file), `replies.ts` (answers), `ui/lib/tools.js` (its mark), then its words in `test/server/any-agent.test.ts`. Without: a plugin in `connectors/` that speaks the open format |
| Change the open format | `fromAnyone()` in `dialects.ts`, `anyone()` in `replies.ts`, and [CONNECT.md](CONNECT.md) |
| Hide another kind of secret | `src/events/secrets.ts` and `test/events/secrets.test.ts` |
| Warn about another risky command | `ui/lib/cautions.js` and `test/ui/page.test.ts` |
| Change a panel | Its file in `ui/panels/`, then show it in `ui/demo.js` |
| Add a button | `data-act="name"` in the panel, and `name` in `ACTIONS` in `ui/actions.js` |
| Add furniture | `ui/office/furniture.js`, then place it in `ui/office/office.js` |
| Change hair, clothes or badges | `ui/office/people.js` in the office, `ui/crew/body.js` and `ui/crew/draw.js` on the board |
| Give people on the board something new to do | `HABITS` in `ui/crew/pose.js`, then `habitOf()` in `ui/board/board.js` |

## Things that must stay in step

- Everything an agent, a project or another program says can be made up. Names, ids and folders go through `src/events/words.ts`, files of a project through `src/setup/files.ts`, and words for the terminal through `plain()`. Each pattern (RegExp) that reads an agent's text has to be quick with a megabyte of anything.
- `proofOf()` is in `src/server/key.ts` and in `ui/api.js`. A test compares them.
- In `ui/`, imports go one way: `app.js` → `actions.js` → `page.js` → `board/` → `panels/` → `crew/`, `state.js` and `lib/`. A panel never imports `page.js`.
- One canvas paints all 3D people, then each picture is copied to its place, so 60 agents need one WebGL context and not 60. Only people who can be seen are painted.
- A copy of an element has empty canvases: call `copyPictures()` after `cloneNode()`.
- When the graphics card restarts, every canvas comes back empty. A picture that's kept instead of drawn again each frame needs a `contextrestored` listener.
- `Store.record()` and `ui/timeline/replay.js` follow the same rules. A test compares them after every event.
- "No news" is worked out when someone looks, never stored: `view()` in `src/store.ts` and `statusAt()` in `replay.js`, with the same `QUIET_AFTER`. A test compares them.
- `report` and the Brakes tab describe a brake in the same words: `src/report.ts` and `brakeText()` in `ui/lib/labels.js`. A test compares them.
- `src/tools.ts`, `ui/lib/tools.js` and [CONNECT.md](CONNECT.md) list the same tools. CONNECT.md also has every event, field and answer of the open format. Tests compare them.
- `plugin/hooks/hooks.json` and `init` send the same hooks. A test compares them.
- `package.json` and `plugin/.claude-plugin/plugin.json` have the same version. A test checks it.
- Both plugin and `init` in one project is fine: the same event sent twice counts once.
