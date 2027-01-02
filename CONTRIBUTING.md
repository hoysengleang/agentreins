# Contributing to agentreins

Thanks for taking a look. agentreins is small on purpose: a local server, a SQLite file and one web page. This guide gets you from clone to a working change in a few minutes.

## Before you start

- **Bug?** Open an issue with the bug template. Versions matter a lot here (your agent, Node, OS), so please fill them in.
- **New feature?** Open an issue first and describe what you want to do. What's in and out of scope for now is in [docs/SCOPE.md](docs/SCOPE.md). A short chat before coding saves you from writing a PR that can't be merged.
- **Security problem?** Don't open a public issue. See [SECURITY.md](SECURITY.md).
- **Small fixes** (typos, docs, clear bugs with a test) can go straight to a PR.

## Setup

Needs Node.js 22.13 or later. No other system packages: SQLite comes from Node's own `node:sqlite`.

```bash
git clone https://github.com/hoysengleang/agentreins.git
cd agentreins
npm install
npm test
```

## Run it against a test project

Use a separate port and a throwaway database, so your work doesn't mix with a copy of agentreins you already run:

```bash
# terminal 1: the office, from source
npm run dev -- --port 7799 --db /tmp/agentreins-dev.db
# then open http://127.0.0.1:7799

# terminal 2: hook up a scratch project
mkdir -p /tmp/scratch && cd /tmp/scratch
npx tsx /path/to/agentreins/src/cli.ts init --port 7799 --agent claude
claude
```

Ask Claude for something that starts a sub-agent ("use an Explore agent to list the files here") and you should see it walk in. When you're done, `npx tsx /path/to/agentreins/src/cli.ts remove` in the scratch project takes the hooks out again. Any other agent works the same way: `--agent codex`, `opencode`, `hermes` and so on.

No agent at hand? Send its events yourself, see [docs/CONNECT.md](docs/CONNECT.md):

```bash
curl http://127.0.0.1:7799/hooks/any -d '{"event": "prompt", "agent": "me", "project": "scratch", "text": "Hello"}'
```

Only run `cost on` if you're working on telemetry: it edits your global `~/.claude/settings.json` (and `cost off` puts it back exactly).

## Find your way around

[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) has one tool call step by step, what each file does, and where to start for common changes.

| | |
|---|---|
| `npm run demo` | The office on port 7799 with an empty throwaway history. Add `/?demo` for made-up agents |
| `npm test` | All tests, a few seconds |
| `npm run check` | What CI runs: types, tests, build |
| `npm run bench` | How fast the server is. `npm run bench -- 100000 ../other-copy` compares two builds |

## Ground rules

These are what keep agentreins safe to install. A PR that breaks one of them will be asked to change.

- **No runtime dependencies.** Node's standard library only. Dev dependencies are fine when they earn their place.
- **Local only.** The server listens on `127.0.0.1` and checks `Host` and `Origin`. No cloud calls, accounts or analytics.
- **Fail open.** If agentreins is down or slow, every agent must carry on as normal, without error messages.
- **Any agent.** Words on the page and in the terminal name a tool only when they're about that tool. Say in the docs what was tried with the real one and what wasn't.
- **Never throw work away.** Before an agent is stopped by a limit, it gets the chance to report.
- **Store as little as possible.** No file contents, tool output or account details. See "What it stores" in the README and update it if you change what's kept.
- **Leave the user's settings as you found them.** `init`/`remove` and `cost on`/`off` only touch what they added. If you change them, add a test that the file round-trips.
- **The look:** a natural, classic isometric office (paper, ink, bottle green, eucalyptus, oak, amber, normal-proportion people), by day and by night. Not pixel art, not a generic SaaS dashboard.

## Making a change

1. Branch from `main`.
2. Keep the change focused: one fix or feature per PR.
3. Add or update tests for anything in `src/`; `test/` has the same folders. Tests must not need the network or any agent; use the helpers in `test/helpers.ts` for temp folders.
4. For UI changes, open `/?demo` in day and night (`&theme=day`, `&theme=night`) and at phone width, and add a screenshot to the PR. The server reads `ui/` once, so restart it after an edit. If you change the rules in `Store.record()`, change `ui/timeline/replay.js` too; a test compares them.
5. Run the same checks CI runs:

   ```bash
   npm run check
   ```

6. When behaviour changes, update the README and add a line to `CHANGELOG.md` (and `docs/SCOPE.md` if you change what v0.1 covers).

## Code style

TypeScript with `strict` on, ES modules, two-space indent. Match the code around you: short functions, plain names, and a comment only where the *why* isn't obvious. There is no formatter or linter config yet, so keep diffs free of unrelated reformatting.

## License

By contributing, you agree your contribution is licensed under the [MIT License](LICENSE).
