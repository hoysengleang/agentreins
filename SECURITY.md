# Security policy

agentreins sits between you and your coding agents: it edits Claude Code and Codex hook settings, receives every hook event, and can approve or deny permission requests. Security reports are very welcome.

## Reporting a vulnerability

Please **don't open a public issue**. Report it privately through GitHub instead:

1. Go to the [Security tab](https://github.com/hoysengleang/agentreins/security) of the repository.
2. Click **Report a vulnerability**.

Include what you found, how to reproduce it, and which versions you used (agentreins, Claude Code or Codex, Node.js, OS). You should get a first reply within 7 days. Once it's fixed, you'll be credited in the release notes unless you'd rather not be.

## Supported versions

Only the latest release gets security fixes while agentreins is at 0.x.

## What's in scope

Things we especially want to hear about:

- Another website, or another user on the same machine, reaching the local server (it should only answer `127.0.0.1` / `localhost` with a matching `Host` and `Origin`).
- Another website showing the office page in a frame, or sending it made-up events.
- Anything that can approve a permission request, stop an agent, change a budget or limit, or hire an agent without you doing it in the office page.
- `init`, `remove`, `cost on`/`off` or hiring writing outside the files they're meant to touch, or losing settings that were already there.
- agentreins storing something it says it doesn't (file contents, tool output, account details).
- A failure in agentreins that stops Claude Code or Codex from working, instead of failing open.

Out of scope: problems that need an attacker who already runs code as your user, and issues in Claude Code or Codex themselves (report those to Anthropic or OpenAI).
