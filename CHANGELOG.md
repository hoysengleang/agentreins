# Changelog

## 0.1.8 (not released yet)

- **Say whether a brake was right.** The new Brakes tab lists every time a limit, a budget or the loop brake stepped in, with Right and Wrong buttons. Advice, a question and a refusal over the same thing are one brake, so you answer once. Click again to take it back. Brakes from before this version aren't in the list.
- **New: `npx agentreins-office report`.** One project's last 14 days (`--days`, up to 30) in a few lines: sessions, work, cost, brakes right or wrong, and the agents you stopped by hand. It only reads the history, with the office open or closed.
- **`cargo add`, `remove`, `update`, `fmt`, `fix`, `clippy --fix` and `rustfmt` count as edits** for the loop brake, so testing after each one is no longer a loop. `--check` and `--dry-run` don't count, and neither does the same command again and again.

## 0.1.7 (2026-12-31)

- **New: `npx agentreins-office doctor`.** Checks a project from hook to office: `curl`, hooks, ports, the office itself, a test event, costs. Each problem comes with the command that repairs it. Hooks stay silent when the office is closed, so until now nothing told you that nobody was watching.
- **The loop brake no longer stops a lead that tests after each sub-agent's edit.** It only looked at the lead's own edits, so the 4th `cargo test` got advice, the 8th was refused and the 11th ended the turn. A sub-agent is still judged by its own edits, so a stuck one can't hide behind a busy teammate.
- **Passwords and keys are hidden in the history.** `psql postgres://app:***@localhost/shop`. Common shapes only: see [What it stores](README.md#what-it-stores). Lines saved by older versions stay as they are.
- New warnings for deleting databases and their volumes: `docker compose down -v`, `docker volume rm`, `dropdb`, `redis-cli FLUSHALL`, `dropDatabase()`, `migrate:fresh` and other resets.

## 0.1.6 (2026-12-28)

- **Codex agents show tokens and an estimated cost,** at their desks, on their cards and per team. A `~` marks an estimate: tokens at OpenAI's API prices, not your bill. A model without a known price shows its tokens only.
- Dollar limits and budgets work for Codex as a warning. An estimate never stops anyone.
- To count tokens, agentreins now reads the session logs of the Codex agents it watches. It keeps the numbers and the model name, nothing else.
- Hiring an agent whose name is already taken in a subfolder is refused. Before, Claude Code went on using the old one.

## 0.1.5 (2026-12-28)

- **Every desk shows what its agent spent.** The amount changes color from 80% of the agent's dollar limit. Needs `cost on`. Not for Codex yet. Thanks to a reader on dev.to for the idea.
- **See an edit before you approve it.** The request card shows the change itself, up to 2,000 characters. It is never saved.
- **Stop on a request card marks the agent as stopped,** and its clock stays still.
- **The loop brake catches more, with fewer mistakes.** A new `# comment` no longer makes the same command look new, PowerShell is covered, and `git stash list` or a quoted `>` no longer counts as changing a file.
- **Bursts of events no longer leave gaps** on the page.
- **Safer settings files.** They are replaced in one step, so a crash can't leave one half-written.
- **Closing the office** answers waiting requests first.
- **Staff in a subfolder:** agents from every folder up to the repo root are listed, and new ones are saved at the root.
- New warnings for `--no-verify` and for key, Docker, Kubernetes and Codex files.
- A budget must be above $0.

## 0.1.4 (2026-12-27)

- **A sub-agent that goes silent says "No news".** If its finish never reached the office, it stayed "working" and its minutes kept counting until the session ended. Now, after 10 minutes without news, its clock stands still and it no longer counts as working. It isn't called finished, because a long command is silent too: when that command's result arrives, its time still counts. Thanks to a reader on dev.to for pointing this out.

## 0.1.3 (2026-12-26)

- **Finished sub-agents leave their desks.** Claude Code can send the result of a sub-agent's last step just after the sub-agent has finished. The office took that for new work, so the sub-agent stayed "working" until the session ended, and its minutes kept counting.

## 0.1.2 (2026-12-23)

Found by testing 0.1.1 with real Claude Code teams ([docs/PROOF.md](docs/PROOF.md)):

- **Agents now trust what you type in the office.** Claude Code agents took your answer for an attack and carried on. A new team, and each new sub-agent, is now told what agentreins is, and your words are marked as yours. The lead hears them too.
- **The loop brake is harder to get around.** `sleep 20 && ./check.sh` or `./check.sh; echo done` now counts as the same call as `./check.sh`. The same command in another folder is still a different call.
- **The lead knows why a sub-agent was stopped,** instead of reporting an empty answer.
- Codex gets the loop brake change and the marked answers. The rest is Claude Code only for now.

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
