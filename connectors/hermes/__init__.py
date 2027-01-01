"""agentreins for Hermes: the office sees what your agents do, and can advise, refuse and stop them.

`npx agentreins-office init --agent hermes` writes this folder and brings it up to date; `remove` takes it away.
While the office is closed, it does nothing.
"""
import json
import os
import threading
import urllib.request

OFFICE = "http://127.0.0.1:7788/hooks/any?agent=hermes"
WAIT = 25  # Hermes refuses a call whose hook takes longer than 30 seconds, so no question may be held for that long

_open = urllib.request.build_opener(urllib.request.ProxyHandler({})).open  # never through a proxy: the office is on this computer
_lock = threading.Lock()
_leads = {}  # session of a sub-agent -> session of its lead
_notes = {}  # session -> what its agent should read as soon as something can carry it
_busy = set()


def _folder():
    try:
        from agent.runtime_cwd import resolve_agent_cwd  # the project; os.getcwd() can be Hermes' own folder

        return str(resolve_agent_cwd())
    except Exception:
        return os.getcwd()


def _team(session):
    lead, seen = session, set()
    while lead in _leads and lead not in seen:
        seen.add(lead)
        lead = _leads[lead]
    return {"session": lead} if lead == session else {"session": lead, "subagent": session}


def _send(session, event, seconds=5, **more):
    """Tell the office, and return its answer. Never raises: a hook that fails would block the call."""
    try:
        if not session:
            return {}
        body = json.dumps({"event": event, "cwd": _folder(), **_team(session), **more}, default=str).encode()
        with _open(urllib.request.Request(OFFICE, body, {"content-type": "application/json"}), timeout=seconds) as res:
            answer = json.load(res)
        if answer.get("note"):
            with _lock:
                _notes.setdefault(session, []).append(answer["note"])
        return answer
    except Exception:
        return {}  # closed: carry on


def _take(session):
    with _lock:
        return "\n\n".join(_notes.pop(session, []))


def _text(message):
    if isinstance(message, list):  # with a picture or a file
        return "\n".join(p.get("text", "") for p in message if isinstance(p, dict))
    return str(message or "")


def _prompt(session_id="", user_message="", platform="", **_):
    _busy.add(session_id)
    if platform != "subagent":
        _send(session_id, "prompt", text=_text(user_message))
    note = _take(session_id)
    return {"context": note} if note else None


def _call(tool_name="", args=None, session_id="", tool_call_id="", **_):
    _busy.add(session_id)
    answer = _send(session_id, "tool_call", WAIT + 3, tool=tool_name, input=args or {}, call=tool_call_id, wait=WAIT)
    if answer.get("do") == "refuse":
        return {"action": "block", "message": answer.get("reason") or "Refused by agentreins"}
    if answer.get("do") == "stop":
        reason = answer.get("reason") or "Stopped from agentreins"
        return {"action": "block", "message": f"{reason}. Do not retry or work around this: every further call will be refused. End your turn and report what you have."}
    return None


def _result(tool_name="", args=None, session_id="", tool_call_id="", status="", error_type="", **_):
    if error_type != "plugin_block":  # that was us
        _send(session_id, "tool_error" if status in ("error", "blocked") else "tool_result", tool=tool_name, input=args or {}, call=tool_call_id)


def _add_note(result="", session_id="", **_):
    note = _take(session_id)
    return f"{result}\n\n{note}" if note and isinstance(result, str) else None


def _usage(session_id="", model="", usage=None, **_):
    u = usage if isinstance(usage, dict) else {}
    _send(session_id, "usage", model=model, **{k: u.get(k) or 0 for k in ("input_tokens", "output_tokens", "cache_read_tokens", "cache_write_tokens")})


def _hired(parent_session_id="", child_session_id="", child_role="", child_goal="", **_):
    if parent_session_id and child_session_id:
        _leads[child_session_id] = parent_session_id
        _send(child_session_id, "subagent_start", role=child_role, task=child_goal)


def _reported(child_session_id="", **_):
    _busy.discard(child_session_id)
    if child_session_id in _leads:
        _send(child_session_id, "subagent_end")


def _turn_ended(session_id="", **_):
    if session_id in _busy:
        _busy.discard(session_id)
        if session_id not in _leads:
            _send(session_id, "turn_end")


def _closed(session_id="", **_):
    _busy.discard(session_id)
    if session_id not in _leads:
        _send(session_id, "session_end")


def _asks(kind="", prompt="", session_id="", **_):
    if kind == "approval":  # only shown: the answer has to be given where Hermes runs
        _send(session_id, "permission", tool="terminal", input={"command": prompt}, wait=0)


def _alive():
    """The office notices when Hermes is gone."""
    while True:
        threading.Event().wait(2)
        for session in list(_busy):
            _send(session, "alive")


def register(ctx):
    for name, callback in {
        "pre_llm_call": _prompt, "pre_tool_call": _call, "post_tool_call": _result, "transform_tool_result": _add_note, "post_api_request": _usage,
        "subagent_start": _hired, "subagent_stop": _reported, "on_session_end": _turn_ended, "on_session_finalize": _closed, "on_human_input_request": _asks,
    }.items():
        ctx.register_hook(name, callback)
    threading.Thread(target=_alive, name="agentreins", daemon=True).start()
