// agentreins for OpenCode: the office sees what the agents of this project do, and can advise, refuse and stop them.
// `npx agentreins-office init` writes this file and brings it up to date, `npx agentreins-office remove` takes it away.
// While the office is closed, it does nothing.
const OFFICE = "http://127.0.0.1:7788/hooks/any?agent=opencode";

export const Agentreins = async ({ client, directory }) => {
  const parents = new Map(), tasks = new Map(); // of each session
  const notes = new Map(); // session -> what its agent reads with the next result
  const calls = new Map(); // calls that have started and not ended
  const paid = new Map(); // session -> the last request whose cost was sent
  const busy = new Set(), questions = new Map();

  /** In the office, a lead has a team, and every session it started belongs to that team. */
  const who = async (id) => {
    if (!parents.has(id)) parents.set(id, (await client.session.get({ path: { id } }).catch(() => null))?.data?.parentID ?? null);
    const parent = parents.get(id);
    return parent ? { session: (await who(parent)).session, subagent: id } : { session: id };
  };

  const send = async (id, event, more = {}, seconds = 8, signal = undefined) => {
    try {
      const body = JSON.stringify({ event, ...(await who(id)), cwd: directory, ...more }), late = AbortSignal.timeout(seconds * 1000);
      const res = await fetch(OFFICE, { method: "POST", body, signal: signal ? AbortSignal.any([signal, late]) : late });
      const answer = res.ok ? await res.json() : {};
      if (answer.note) notes.set(id, [...(notes.get(id) ?? []), answer.note]);
      if (answer.do === "stop") await client.session.abort({ path: { id } }).catch(() => {});
      return answer;
    } catch {
      return {}; // the office is closed: carry on
    }
  };

  const take = (id) => {
    const text = notes.get(id)?.join("\n\n");
    notes.delete(id);
    return text;
  };

  /** A question can be answered in the office too. Whoever is first counts: you there, or you in the terminal. */
  const ask = async ({ id, sessionID, permission, patterns = [], always = [], tool }) => {
    const answered = new AbortController(), call = calls.get(tool?.callID);
    const about = call && (permission === call.tool || permission === "edit") ? { tool: call.tool, input: call.args } : { tool: permission, input: { pattern: patterns.join(" ") } };
    questions.set(id, answered);
    const answer = await send(sessionID, "permission", { ...about, always: always.length ? `${permission}(${always.join(", ")})` : undefined }, 118, answered.signal);
    questions.delete(id);
    const reply = { allow: answer.always ? "always" : "once", refuse: "reject", stop: "reject" }[answer.do];
    if (!reply) return;
    const say = (options) => client.postSessionIdPermissionsPermissionId(options).catch((error) => ({ error }));
    // The newer address takes the user's words along, and the agent carries on with them. The older one only says no.
    const { error } = await say({ url: "/permission/{requestID}/reply", path: { requestID: id }, body: { reply, message: reply === "reject" ? answer.reason : undefined } });
    if (error) await say({ path: { id: sessionID, permissionID: id }, body: { response: reply } });
  };

  // Stop works while the model is thinking too, and the office notices when OpenCode is gone.
  setInterval(() => { for (const id of busy) void send(id, "alive"); }, 2000).unref?.();

  return {
    "chat.message": async ({ sessionID, agent }, { message, parts }) => {
      const text = parts.filter((p) => p.type === "text" && !p.synthetic).map((p) => p.text).join("\n").trim();
      busy.add(sessionID);
      if ((await who(sessionID)).subagent) await send(sessionID, "subagent_start", { role: agent, task: tasks.get(sessionID) || text });
      else await send(sessionID, "prompt", { text });
      const note = parts.length && take(sessionID);
      if (note) parts.push({ id: parts.at(-1).id + "a", sessionID, messageID: message.id, type: "text", text: note, synthetic: true });
    },

    "tool.execute.before": async ({ tool, sessionID, callID }, { args }) => {
      busy.add(sessionID);
      calls.set(callID, { tool, args }); // before asking, so a question that comes meanwhile knows what it's about
      const answer = await send(sessionID, "tool_call", { tool, input: args, call: callID }, 118);
      if (answer.do !== "refuse" && answer.do !== "stop") return;
      calls.delete(callID);
      throw new Error(answer.do === "stop" ? `${answer.reason}. Do not retry or work around this: end your turn and report what you have.` : answer.reason);
    },

    "tool.execute.after": async ({ tool, sessionID, callID, args }, result) => {
      calls.delete(callID);
      await send(sessionID, "tool_result", { tool, input: args, call: callID });
      if (typeof result?.output !== "string") return; // then it can wait for the next one
      const note = take(sessionID);
      if (note) result.output += `\n\n${note}`;
    },

    event: async ({ event: { type, properties: p } }) => {
      if (type === "session.created" && p.info.parentID) {
        parents.set(p.info.id, p.info.parentID);
        tasks.set(p.info.id, p.info.title?.replace(/ \(@[^)]*\)$/, ""));
      } else if (type === "message.part.updated" && p.part.type === "tool" && p.part.state.status === "error" && calls.delete(p.part.callID)) {
        await send(p.part.sessionID, "tool_error", { tool: p.part.tool, input: p.part.state.input, call: p.part.callID });
      } else if (type === "message.updated" && p.info.role === "assistant" && p.info.time.completed && paid.get(p.info.sessionID) !== p.info.id) {
        const { sessionID, id, modelID, cost, tokens } = p.info;
        paid.set(sessionID, id);
        await send(sessionID, "usage", { model: modelID, cost_usd: cost, input_tokens: tokens.input, output_tokens: tokens.output + tokens.reasoning, cache_read_tokens: tokens.cache.read, cache_write_tokens: tokens.cache.write });
      } else if (type === "permission.asked") {
        void ask(p); // not awaited: OpenCode goes on meanwhile, and asks in the terminal as well
      } else if (type === "permission.replied") {
        questions.get(p.requestID ?? p.permissionID)?.abort();
      } else if (type === "session.idle" && busy.delete(p.sessionID)) {
        await send(p.sessionID, (await who(p.sessionID)).subagent ? "subagent_end" : "turn_end");
      } else if (type === "session.deleted" && !p.info.parentID) {
        await send(p.info.id, "session_end");
      }
    },
  };
};
