# Changelog

## 0.2.0 (2027-01-02)

**Any agent can come in,** paid or on your own computer:

- **`npx agentreins-office init` finds the agents on your computer and connects them all:** Claude Code, Codex, OpenCode, Hermes, Gemini CLI, Cursor, Copilot CLI, Qwen Code, Factory Droid and Goose. The first four were tried with the real ones, the others are made from their docs. Before, plain `init` meant Claude Code only; `--agent claude` still does.
- **Or click +** at the top of the page. It shows which agents are here, which are connected and which were heard from.
- **New: `npx agentreins-office run -- <command>`** for every other agent, like Aider or a script with a local model. You see it at work, and Stop ends it.
- **An agent you wrote** tells the office what it does with one line of JSON, and reads back: carry on, refuse or stop. See [docs/CONNECT.md](docs/CONNECT.md).
- **`doctor` says which agents were heard from,** and which weren't.
- **An agent whose program is gone leaves its desk,** with its sub-agents, if it said it was alive before (OpenCode, Hermes, `run`, and your own if it sends `alive`).

**A second way to see them:**

- **New: the Board.** The same agents as cards in four columns: Working, Worth a look, Needs you, Done. You answer and stop right on the card. Switch at the top of the page or press `b`; the page remembers your choice.
- **Every card is a desk with its agent behind it,** in 3D and drawn live: they type, read, think, wave when they need you, and carry their own card to the next column. No downloads and no new packages. Without WebGL 2 you get drawings instead.
- **Point at a card** to see who gave work to whom.
- **Every agent has a pointer** with its name on it, which taps the card when it does something. Near your own pointer they hide, so you only ever see one there.
- **Worth a look** collects agents that repeat a call, have used 80% of a limit, or have gone silent.
- **Sub-agents show the task they were given,** on the board and on their cards. If two of a kind start at once and nobody says which is which, the name waits until it's certain.
- The demo's sub-agents now finish, and new ones arrive.

**Also:**

- The Staff tab, for hiring sub-agents, is only there in projects that Claude Code works in. No other tool reads those files.
- `report` tells you about `cost on` only if Claude Code worked in the project.
- Hiring, and connecting from the page, no longer write to `/tmp` instead of your project when that lies in `/tmp`. Codex's sandbox puts an empty `.git` there while it works, and agentreins took that for a repository.
- When the graphics card restarts, after a laptop wakes up for example, the page draws itself again. Before, the office stayed without floor and walls until you zoomed or moved it.

**Were the brakes right?**

- **Say whether a brake was right.** The new Brakes tab lists every time a limit, a budget or the loop brake stepped in, with Right and Wrong buttons. Advice, a question and a refusal over the same thing are one brake, so you answer once. Click again to take it back. Brakes from before this version aren't in the list.
- **New: `npx agentreins-office report`.** One project's last 14 days (`--days`, up to 30) in a few lines: sessions, work, cost, brakes right or wrong, and the agents you stopped by hand. It only reads the history, with the office open or closed.
- **`cargo add`, `remove`, `update`, `fmt`, `fix`, `clippy --fix` and `rustfmt` count as edits** for the loop brake, so testing after each one is no longer a loop. `--check` and `--dry-run` don't count, and neither does the same command again and again.

**Fewer false alarms, and a lock:**

- **The loop brake leaves more healthy agents alone.** It used to refuse, and in the end stop, an agent that:
  - looks at a page after each click or scroll in a browser,
  - edits with an MCP tool and tests after each edit,
  - ticks off a plan while it reads,
  - leads a Codex team and waits for it.
- **And it sees more real loops:** editing, testing, undoing and testing again, and the same round of up to 12 calls. Before, only rounds of up to 3 were refused.
- **Codex can edit in the shell.** For a model it doesn't know, it edits with `apply_patch <<'EOF'` in a command. That counts as an edit now, so testing after each one is no longer refused.
- **A tool that keeps failing is a loop,** also when the agent does other small things in between. A job that goes from 40% to 50% isn't.
- **Advice about a call comes once,** until the agent makes progress.
- **Ctrl+Z no longer pauses the office.** A paused office kept every agent waiting up to two minutes per call.
- **The office page has a lock.** Before, anybody with an account on your computer could open it, read along and press Approve. The terminal now shows a link with a key; your browser remembers it, so you click it once. Lost it? Run `npx agentreins-office` again. Agents and hooks need no key, so there is nothing to connect again. An open page also checks that it's still your office, and not another program at the same address, before it shows its key again.
- **An agent can't approve itself so easily.** Without the key its `curl` to the office gets nowhere, and plainly reaching for the buttons or the key is refused and shows in the history. A program that wants to can still get around that: agentreins is no sandbox.
- **Only you can read the history file.** On a computer with more users, others could open it. Files from older versions are changed at the next start.

**Harder to break.** We attacked it ourselves, and fixed what broke:

- **One wrong address could close the office,** and with it every brake. A program on your computer could send it, and so could a page from `localhost` in your browser. Websites couldn't, at least in Chrome 159 and Firefox 157: these block it.
- **A website can't click for you.** One that got you to double-click could close its window over your office under the first half, and the second half pressed Approve. Or it sent its own tab to your office while you clicked away. Now a click that changes something only counts once the page has been in front, or under your mouse, for half a second. If it comes too early, the page says so.
- **A request shows everything the tool is called with,** not just the command: also "run this outside the sandbox", or every input of an MCP tool. Before, it was cut at 2,000 characters; now at 20,000, and it says how many are missing. Hidden characters are written out, like `‹U+202E›`.
- **A project from somebody else can't trick it.** Links, pipes and huge files in the place of settings or agents could freeze the office or `init`. Now they're refused, and nothing is written outside the project.
- **What an agent writes into a file stays out of the history,** also when it does that in a command, like `cat > notes.txt <<'EOF'`. Before, its first 200 characters were saved as part of the command.
- **An agent's long or odd text** can't slow the office down, fill the history file or write into your terminal.
- **Two offices on two ports can share one history.** Before, steps were lost when both saved at once.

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
