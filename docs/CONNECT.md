# Connect an agent

Any agent can work in the office: a paid one, one with a model on your own computer, or one you wrote. Nothing leaves your computer.

| Your agent | What to do | What you get |
| --- | --- | --- |
| [In the list](#agents-in-the-list) | `npx agentreins-office init` in your project | Every step, the brakes, Stop |
| [Any other command](#any-other-command) | `npx agentreins-office run -- <command>` | That it's at work, for how long, Stop |
| [Your own code](#your-own-agent) | A few lines | Everything you tell the office |

The office can do it too: click **+** at the top, or press `c`.

## Agents in the list

```
npx agentreins-office init                        every one on this computer
npx agentreins-office init --agent claude,codex   only these
npx agentreins-office doctor                      does it work?
npx agentreins-office remove                      take it out again
```

Start an agent again after you connect it. All of them have the timeline, the replay, the loop brake and Stop. Those with sub-agents have limits in minutes and tool calls too. The rest:

| Agent | `--agent` | Tried with the real one | Stop | Approve or deny | Sub-agents | Tokens | Dollars |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Claude Code | `claude` | Yes, 2.1.358 | Ends its turn | Yes | Yes | With `cost on` | With `cost on` |
| Codex | `codex` | Yes, 0.147.0 | Refuses every further call | Yes | Yes | Yes | Estimate, only warns |
| OpenCode | `opencode` | Yes, 1.18.23 | Ends its turn | Yes | Yes | Yes | Yes |
| Hermes | `hermes` | Yes, 0.23.0 | Refuses every further call | Shown. You answer in Hermes | Yes | Yes | No |
| Gemini CLI | `gemini` | Not yet | Ends its turn | No | No | No | No |
| Cursor | `cursor` | Not yet | Refuses every further call | No | Yes | No | No |
| Copilot CLI | `copilot` | Not yet | Refuses every further call | Yes | Yes | No | No |
| Qwen Code | `qwen` | Not yet | Ends its turn | Yes | Yes | No | No |
| Factory Droid | `droid` | Not yet | Ends its turn | No | Yes | No | No |
| Goose | `goose` | Not yet | Refuses every further call | No | No | No | No |

**Not yet** means: made from its docs, and only checked with made-up events. Does it work for you, or not? [Tell us](https://github.com/hoysengleang/agentreins/issues). Everything was tried on Linux only.

**Once, after `init`:**

| Agent | |
| --- | --- |
| Codex | Type `/hooks` in Codex and trust the new hooks. They don't run before that |
| Hermes | `hermes plugins enable agentreins`. It works for all your projects at once, so `init` only does it if you name it: `--agent hermes` |
| OpenCode | Its first start in a project fetches OpenCode's own plugin package, so that one is slow without internet |
| Gemini CLI, Qwen Code, Factory Droid | It asks about the new hooks, or about this folder. Say yes |
| Cursor | Needs a version newer than 2.3. Cursor 2.3 doesn't know these hooks and then skips the whole file, your own hooks too |

`init` tells you which files it wrote. Some of them show up in git. On a computer without an open office they do nothing, so you can commit them or leave them out.

## Any other command

```bash
npx agentreins-office run -- aider
```

```bash
npx agentreins-office run --name Crawler --project shop -- python3 crawl.py
```

- It runs in your terminal as always, and ends with the same exit code.
- Stop ends the program and everything it started: first the way `Ctrl+C` does, then harder.
- You don't see its steps, tokens or questions, because it doesn't tell anyone.
- Is it your own script? Then it can send its steps to the address in `AGENTREINS_URL`. They land on the same desk.
- An agent inside an editor has no command to run. Does it have hooks? Let them send [these events](#your-own-agent). Without hooks there's no way in yet.

## Your own agent

Send one JSON object per event to `http://127.0.0.1:7788/hooks/any`:

```bash
curl http://127.0.0.1:7788/hooks/any -d '{"event": "prompt", "agent": "my-agent", "project": "shop", "text": "Fix the login"}'
```

That alone gives it a desk. In Python, without any package:

```python
import http.client, json

def tell(event, **more):
    said = {"event": event, "agent": "my-agent",
            "project": "shop", **more}
    try:
        web = http.client.HTTPConnection("127.0.0.1", 7788)
        web.request("POST", "/hooks/any", json.dumps(said))
        return json.load(web.getresponse())
    except ConnectionError:  # the office is closed
        return {"do": "continue"}

tell("prompt", text="Fix the login")
answer = tell("tool_call", tool="bash", input="npm test")
if answer["do"] == "continue":  # or "refuse" or "stop"
    tell("tool_result", tool="bash")
tell("turn_end")
```

The same in JavaScript, ready to paste: **+** in the office, then **Any other agent**.

### Events

| `event` | When | Send with it |
| --- | --- | --- |
| `prompt` | The user says something. A turn begins, and an old stop is over | `text` |
| `tool_call` | Before a tool runs. Wait for the answer | `tool`, `input` |
| `tool_result` | It has run | `tool`, `input` |
| `tool_error` | It has failed | `tool`, `input` |
| `permission` | You need a yes from the user. Wait for the answer | `tool`, `input` |
| `subagent_start` | A sub-agent begins | `subagent`, `role`, `task` |
| `subagent_end` | It has reported back | `subagent` |
| `turn_end` | The user has their answer | |
| `session_end` | The program closes | |
| `usage` | A model was asked something | tokens, `cost_usd`, `model` |
| `alive` | Every 2 to 5 seconds while it works | |

Send what you have. The loop brake and limits need `tool_call`, budgets need `cost_usd`, and Stop needs any event whose answer you read.

### Fields

| Field | What it is | If you leave it out |
| --- | --- | --- |
| `agent` | Its name, up to 40 characters | "agent" |
| `project` | The tab it's in | The last part of `cwd`, or the agent's name |
| `session` | An id for this conversation | One team per agent and project |
| `cwd` | The folder it works in | |
| `subagent` | Your id for the sub-agent that did this | It was the lead |
| `role`, `task` | What kind of sub-agent it is, and what it has to do | |
| `text` | What the user said, or why a session ended | |
| `tool` | `bash`, `read`, `write`, `edit`, `grep`, `web_search`, or a name of your own | An error, where it's needed |
| `input` | An object, or just the command, file or address | |
| `call` | An id for this call | Fine, unless several run at once |
| `wait` | Seconds you can wait for the user. `0`: only show the question | As long as the office waits (90) |
| `always` | With `permission`: what "Always allow" would allow, up to 1,000 characters | No such button |
| `model`, `cost_usd`, `input_tokens`, `output_tokens`, `cache_read_tokens`, `cache_write_tokens` | What one request used. They fit in every event | |
| `total` | `true`: these numbers are the total so far, not one request | One request |

`agent`, `project` and `session` can also be in the address: `/hooks/any?agent=my-agent&project=shop`.

### Answers

| `do` | What you do |
| --- | --- |
| `continue` | Carry on. If there is a `note`, let your model read it: it's advice, or something the user wants it to know |
| `refuse` | Don't run this call. Give your model the `reason` as its result |
| `stop` | Don't run this call, and end the turn. The `reason` says why. You get this again at every step until the next `prompt` |
| `allow` | The user said yes. With `"always": true` you don't have to ask for this again |
| `ask` | Nobody answered in the office. Ask in your own way |

### Good to know

- **The office is closed:** your request fails at once. Carry on.
- **Take your time:** give `tool_call` and `permission` up to 120 seconds. The user may be reading the question.
- **`alive`** makes Stop work while your model is thinking. Send it from a timer, or not at all: whoever has sent one and is then silent for 20 seconds counts as gone.
- **Something is wrong with an event:** you get status 400 and read what, like `{"do": "continue", "error": "\"tool_call\" needs \"tool\", …"}`.
- **Names and ids:** keep names under 100 characters and ids under 200. The rest is cut off.
- **What the user sees** before they press Approve is your whole `input`, up to 20,000 characters.
- **What the office keeps:** one line per event, up to 200 characters. [More](../README.md#what-it-stores)
