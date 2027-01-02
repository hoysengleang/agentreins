// Connecting agents: every tool this office knows, and a way in for any other one. The same list is the first screen of an
// empty office (welcome.js) and the "Connect an agent" window, which is always one click away.
import { h, icon, render, $ } from "../lib/dom.js";
import { ago } from "../lib/labels.js";
import { SNIPPETS, needsCostOn, toolMark } from "../lib/tools.js";
import { state } from "../state.js";
import { api } from "../api.js";
import { PORT, command, person } from "./parts.js";

const HOST = [{ session_id: "welcome" }, { agent_id: "main", status: "idle" }];
/** Someone waves from behind the card. Only on the board: in the office the room itself is behind it. */
export const host = () => (state.mode === "board" ? person(...HOST, "welcome", "wave", { size: 150 }) : null);

/** Ask the office which tools there are, and which are connected. */
export async function loadTools() {
  const project = state.project, got = await api("/api/tools" + (project ? "?project=" + encodeURIComponent(project) : ""));
  if (project !== state.project) return;
  state.tools = got;
  renderConnect();
}

/** The window. The first screen has the same list, so there it stays closed. */
export function renderConnect() {
  const box = $("connect");
  if (box.open) render(box, host(), h("div", { class: "sheet" }, h("header", {}, h("h1", { id: "connectTitle" }, "Connect an agent"), h("button", { type: "button", class: "tool", "data-act": "connectClose", "aria-label": "Close" }, icon("close"))), connectList()));
}

/** Of the tools on this computer, the ones a click can still connect. */
export const toConnect = () => (state.tools?.tools ?? []).filter((x) => (x.found || x.connected === "old") && x.connected !== "yes" && (state.tools.dir || x.everywhere));

export function connectList() {
  const t = state.tools;
  if (!t) return h("p", { class: "quiet" }, "Looking for the agents on this computer.");
  const known = new Set(t.tools.flatMap((x) => [x.id, x.name])), here = t.tools.filter((x) => x.found || x.connected !== "no" || heardAt(x)), rest = t.tools.filter((x) => !here.includes(x));
  const own = Object.keys(t.heard).filter((source) => !known.has(source)).sort(), open = toConnect();
  return [
    t.dir ? h("div", { class: "place", "data-key": "place" }, h("p", {}, "In ", h("code", { title: t.dir }, short(t.dir))), open.length > 1 ? h("button", { type: "button", class: "btn primary", "data-act": "connectAll" }, open.length === 2 ? "Connect both" : `Connect all ${open.length}`) : null)
      : h("div", { class: "place none", "data-key": "place" }, h("p", {}, "Run this in your project's folder. It connects every agent it finds:"), command("npx agentreins-office init" + PORT)),
    h("ul", { class: "agents", "data-key": "agents" }, here.map(toolRow),
      own.map((source) => h("li", { class: "agent-row", "data-key": "own:" + source, "data-is": "heard" }, mark(source), about(source, `Heard from ${ago(t.now - t.heard[source])}`))),
      rest.length ? h("li", { "data-key": "more" }, h("details", { class: "agent-more" },
        h("summary", {}, h("span", { class: "marks", "aria-hidden": "true" }, rest.slice(0, 3).map((x) => mark(x.id))), about(here.length ? `${rest.length} more` : "None found on this computer yet", rest.map((x) => x.name).join(", ")), icon("down")),
        h("ul", { class: "agents" }, rest.map(toolRow)))) : null,
      h("li", { "data-key": "any" }, anyAgent(t))),
  ];
}

const heardAt = ({ id, name }) => Math.max(state.tools.heard[id] ?? 0, state.tools.heard[name] ?? 0);
/** The last two parts of a folder say enough; all of it shows when you point at it. */
const short = (dir) => { const parts = dir.split(/[\\/]/).filter(Boolean); return (parts.length > 2 ? "…/" : dir.startsWith("/") ? "/" : "") + parts.slice(-2).join("/"); };
const about = (name, text) => h("span", { class: "about" }, h("b", {}, name), h("span", { class: "state" }, text));
const mark = (source) => h("span", { class: "mark", "aria-hidden": "true" }, toolMark(source));

/** One tool: whether it's connected, and the one thing to do next. */
function toolRow(x) {
  const { dir, now } = state.tools, on = x.connected === "yes", at = heardAt(x), changed = state.connectedAt[x.id], trouble = state.connectTrouble[x.id];
  // Connecting it a moment ago doesn't reach the ones that are already running.
  const is = !on ? x.connected : x.off ? "off" : at > (changed ?? 0) ? "heard" : "ready";
  const last = at ? `Heard from ${ago(now - at)}` : null;
  const say = { heard: `Connected. ${last}`, ready: "Connected. Start it again here", off: "Connected", old: "Its connection is out of date", no: changed === null ? "Disconnected. One that's running may still report" : last ?? (x.found ? "On this computer" : "Not found on this computer") }[is];
  const button = (text, attrs) => h("button", { type: "button", "data-act": "connectTool", "data-tool": x.id, "aria-label": `${text} ${x.name}`, ...attrs }, text);
  const more = [
    trouble ? h("p", { class: "trouble", role: "alert" }, trouble) : null,
    is === "off" ? h("p", {}, x.then.say + ": ", copyable(x.then.run)) : null,
    is === "ready" && x.then && !x.then.run ? h("p", {}, x.then.say + ".") : null,
    is === "ready" && needsCostOn(x.id) ? h("p", {}, "To see tokens and dollars too, once: ", copyable("npx agentreins-office cost on" + PORT)) : null].filter(Boolean);
  return h("li", { class: "agent-row", "data-key": x.id, "data-is": is },
    mark(x.id),
    h("div", { class: "about" }, h("b", {}, x.name, x.tried ? null : h("small", { title: "Made from its docs. Not tried with the real one yet." }, "untested")), h("span", { class: "state" }, h("span", {}, say + (x.everywhere ? ", for all your projects" : "")), on ? button("Disconnect", { class: "btn sm link", "data-on": "false" }) : null)),
    is === "ready" ? (x.command ? copyable(x.command) : null) : !on && (dir || x.everywhere) ? button(is === "old" ? "Update" : "Connect", { class: "btn sm" }) : null,
    more.length ? h("div", { class: "next" }, more) : null);
}

/** A short command that's copied when you click it. */
const copyable = (text) => h("button", { type: "button", class: "copyable", "data-act": "copy", "data-text": text, "aria-label": "Copy " + text }, h("code", {}, text), icon("copy"));

const GUIDE = "https://github.com/hoysengleang/agentreins/blob/main/docs/CONNECT.md";
const WAYS = { run: "Any command", python: "Python", javascript: "JavaScript", curl: "curl" };

function anyAgent({ project }) {
  const way = state.snippet, port = Number(location.port) || 80;
  return h("details", { class: "agent-more any" },
    h("summary", {}, h("span", { class: "mark plus", "aria-hidden": "true" }, icon("plus")), about("Any other agent", "On your computer, paid, or your own"), icon("down")),
    h("div", { class: "ways" },
      h("div", { class: "seg", role: "group", "aria-label": "How to connect it" }, Object.entries(WAYS).map(([id, text]) => h("button", { type: "button", "data-act": "snippet", "data-way": id, "aria-pressed": String(way === id) }, text))),
      way === "run" ? [h("p", {}, "Put this in front of its command. You see it at work, and Stop ends it."), command(`npx agentreins-office run${PORT} -- aider`)]
        : [h("p", {}, way === "curl" ? "One line per event. It walks in with the first one." : "It says what it does, and the answer says carry on, refuse or stop."), code(SNIPPETS[way]({ port, project: project ?? "my-project" }))],
      way === "run" ? null : h("p", { class: "hint" }, h("a", { href: GUIDE, target: "_blank", rel: "noopener" }, "Every event and answer"))));
}

/** A block of code: what's in quotes and what's a comment in their own color. */
function code(text) {
  const parts = text.split(/("(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|(?<![:"'])(?:\/\/|#).*)/);
  return h("div", { class: "code" }, h("pre", { tabindex: "0" }, h("code", {}, parts.map((part, i) => (i % 2 ? h("i", { class: /^["']/.test(part) ? "said" : "aside" }, part) : part)))),
    h("button", { type: "button", "data-act": "copy", "data-text": text, "aria-label": "Copy this code" }, icon("copy")));
}

/** Connect (or disconnect) these tools, one after the other, and show each as it's done. */
export async function connectTools(ids, on = true, redraw = loadTools) {
  for (const tool of ids) {
    try {
      await api("/api/connect", { tool, on, project: state.project ?? undefined });
      delete state.connectTrouble[tool];
      state.connectedAt[tool] = on ? state.tools.now : null;
    } catch (err) { state.connectTrouble[tool] = err.message.replaceAll(state.tools.dir + "/", ""); }
    await redraw();
  }
}
