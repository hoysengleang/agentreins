# Changelog

## 0.1.1 (2026-12-23)

Nothing changes in how agentreins works. The code is easier to find your way around:

- `src/`, `ui/` and `test/` are grouped into folders by job, and each panel on the page has its own file. The map is in `docs/ARCHITECTURE.md`.
- `npm run build` clears `dist/` first, so old files can't end up in the package.
- A new test checks that every file the page loads is served.

## 0.1.0 (2026-12-22)

First release. On npm as `agentreins-office`: `npx agentreins-office`.

- **The office:** every Claude Code and Codex agent at a desk, live. Day and night, timeline, replay, searchable log, demo at `/?demo`.
- **Limits per sub-agent** in dollars, minutes and tool calls: told to wrap up at 80%, asked to report at 100%, then stopped. Only that one.
- **Loop brake:** an agent that makes the same call again and again gets advice, then raises its hand.
- **Stop** one agent or a team, **team budgets**, and **approve or deny** with warnings on risky commands.
- **Claude Code plugin** for every project, or `init` for one. `init --codex` for Codex.
- **Local only:** no account, no cloud, no runtime dependencies.

Used it from source before? Run `init` again in each project: hooks are now quiet `curl` commands, so nothing shows up in Claude Code when the office is closed.
