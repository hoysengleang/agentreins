# Security policy

agentreins sits between you and your coding agents: it edits their hook settings, receives every hook event, and can approve or deny permission requests. Security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub instead:

1. Go to the [Security tab](https://github.com/hoysengleang/agentreins/security) of the repository.
2. Click **Report a vulnerability**.

Include what you found, how to reproduce it, and which versions you used (agentreins, your agent, Node.js, OS). You should get a first reply within 7 days. Once it's fixed, you'll be credited in the release notes unless you'd rather not be.

## Supported versions

Only the latest release gets security fixes while agentreins is at 0.x.

## What's in scope

Things we especially want to hear about:

- Another website, or another user on the same machine, reaching the local server (it should only answer `127.0.0.1` / `localhost` with a matching `Host` and `Origin`, and show or change nothing without the key).
- Another website showing the office page in a frame, sending it made-up events, or getting you to press one of its buttons without seeing it.
- Anything that can approve a permission request, stop an agent, change a budget or limit, or hire, connect or disconnect an agent without you doing it in the office page.
- `init`, `remove`, `cost on`/`off` or hiring writing outside the files they're meant to touch, or losing settings that were already there.
- agentreins storing something it says it doesn't (file contents, tool output, account details).
- A failure in agentreins that stops an agent from working, instead of failing open.
- `doctor`, or anything else, running a command it found in a project's settings.

- A project from somebody else that stops agentreins, or makes it read or write outside that project.
- A request in the office that doesn't show all of what the agent asked for, without saying so.

## What we know it can't do

- **Agents run as your user.** One that plainly reaches for the office's key or buttons is refused, but that is a seat belt and no wall.
- **Hooks can't tell who answers them.** While the office is closed, another user of the same computer can run a program at its address. Your agents then report to that program, and do what it answers. A busy port and `doctor` both tell you that it isn't your office. Don't connect agents on a computer that you share with people you don't trust.
- **A browser can't tell either.** An open office page asks for a proof before it shows its key again. But if you open or reload that address while somebody else's program is there, it can read the key that your browser remembers. Use the link as the terminal prints it: with `localhost` instead of `127.0.0.1` your browser may ask `[::1]` first, where the office doesn't listen and another program could. If it happened, delete `~/.agentreins/key` and start the office again: that makes a new one.
- **Codex doesn't say that a command will run outside its sandbox.** Its hooks get the command and the agent's reason, no more (0.147.0). So a request card can't warn you about it, as it does for Claude Code.
- **Warnings are hints.** They come from simple patterns. No warning doesn't mean a command is safe.

Out of scope: problems that need an attacker who already runs code as your user, and issues in the agents themselves (report those to their makers).
