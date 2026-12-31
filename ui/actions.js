// Every button, form and key. A button says what it does with data-act="name"; ACTIONS has the rest.
import { LIMITS } from "./lib/labels.js";
import { baseLook } from "./office/people.js";
import { $ } from "./lib/dom.js";
import { save, state, find } from "./state.js";
import { api } from "./api.js";
import { office } from "./stage.js";
import { renderBar } from "./panels/bar.js";
import { renderTeams } from "./panels/teams.js";
import { settling, renderAsks } from "./panels/requests.js";
import { renderCard } from "./panels/agent.js";
import { loadStaff, renderStaff } from "./panels/staff.js";
import { windowNow, renderTimeline, renderLog } from "./panels/dock.js";
import { renderAll, loadAll, goFloor, select, goLive, toast, act, fail } from "./page.js";

function setTab(attr, group, name) {
  for (const b of document.querySelectorAll(`[role=tab][data-${attr}]`)) b.setAttribute("aria-selected", String(b.dataset[attr] === name));
  for (const id of group) $(id).hidden = id !== name;
}

export function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  office.setTheme(theme);
  if (state.detail || !state.project) { renderBar(); renderTimeline(); }
}

function saveWardrobe() { save("wardrobe", state.wardrobe); office.setWardrobe(state.wardrobe); renderTeams(); renderAsks(); renderCard(); }

const ACTIONS = {
  floor: (el) => goFloor(el.dataset.floor),
  pick: (el) => select(el.dataset.agent),
  closeCard: () => select(null),
  stop: (el) => act(el, "/api/stop", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  unstop: (el) => act(el, "/api/unstop", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  dismiss: (el) => act(el, "/api/dismiss", { session_id: el.dataset.session, agent_id: el.dataset.id }),
  decide: (el) => {
    if ((settling.get(el.dataset.id) ?? 0) > Date.now()) return;
    act(el, "/api/decide", { id: el.dataset.id, choice: el.dataset.choice, message: document.querySelector(`[data-reason="${CSS.escape(el.dataset.id)}"]`)?.value ?? "" });
  },
  budgetEdit: (el) => { state.budgetFor = el.dataset.session; renderTeams(); document.querySelector("[data-form=budget] input")?.select(); },
  budgetCancel: () => { state.budgetFor = null; renderTeams(); },
  limitsEdit: (el) => { state.limitsFor = el.dataset.for; renderTeams(); renderCard(); document.querySelector("[data-form=limits] input")?.focus(); },
  limitsCancel: () => { state.limitsFor = null; renderTeams(); renderCard(); },
  budgetClear: (el) => { state.budgetFor = null; act(el, "/api/budget", { session_id: el.dataset.session, usd: null }); },
  mark: (el) => act(el, "/api/mark", { id: Number(el.dataset.id), mark: el.getAttribute("aria-pressed") === "true" ? null : el.dataset.mark }),
  olderBrakes: () => { state.brakes += 200; loadAll().catch(fail); },
  tab: (el) => { setTab("tab", ["teams", "staff"], el.dataset.tab); },
  view: (el) => { state.view = el.dataset.view; setTab("view", ["timeline", "log", "brakes"], state.view); $("dock").classList.remove("folded"); fold(false); $("logFind").hidden = state.view !== "log"; $("keys").hidden = $("range").hidden = state.view !== "timeline"; renderAll(); },
  fold: () => fold(!$("dock").classList.contains("folded")),
  theme: () => { const t = document.documentElement.dataset.theme === "night" ? "day" : "night"; save("theme", t); setTheme(t); },
  notify: async () => {
    if (state.notify) state.notify = false;
    else if (!globalThis.Notification) return toast("This browser can't show desktop alerts.");
    else if ((await Notification.requestPermission()) !== "granted") return toast("Desktop alerts are blocked for this page. Allow them in your browser's site settings.");
    else state.notify = true;
    save("notify", state.notify); renderBar();
  },
  zoomIn: () => office.zoomAt(1.3), zoomOut: () => office.zoomAt(1 / 1.3), zoomFit: () => office.fit(),
  play: () => {
    if (state.replay) state.replay.playing = !state.replay.playing;
    else {
      const w = windowNow(), first = state.history.find((e) => e.ts >= w.t0); // replay what the timeline shows
      if (!first) return;
      state.replay = { ...w, at: first.ts, playing: true };
    }
    renderAll({ teleport: true });
  },
  speed: () => { state.speed = { 1: 8, 8: 30, 30: 1 }[state.speed]; renderTimeline(); },
  live: goLive,
  range: (el) => { state.range = Number(el.dataset.sec); if (state.replay) { const w = windowNow(); state.replay = { ...state.replay, t0: Math.min(w.t0, state.replay.at), t1: w.t1 }; } renderTimeline(); },
  replayFrom: (el) => { const ts = Number(el.dataset.ts), w = windowNow(); state.replay = { t0: Math.min(w.t0, ts - 5), t1: w.t1, at: ts, playing: false }; renderAll({ teleport: true }); },
  look: (el) => { const { role, part, i, agent } = el.dataset, f = find(state.shown, agent); if (!f) return; const lead = f.a.agent_id === "main"; state.wardrobe[role] = { ...baseLook(lead ? f.s.session_id : f.a.agent_id, lead), ...state.wardrobe[role], [part]: Number(i) }; saveWardrobe(); },
  lookReset: (el) => { delete state.wardrobe[el.dataset.role]; saveWardrobe(); },
  hire: () => { state.hiring = true; state.hired = null; renderStaff(); document.querySelector("[data-form=hire] input")?.focus(); },
  hireCancel: () => { state.hiring = false; renderStaff(); },
  copy: async (el) => { try { await navigator.clipboard.writeText(el.dataset.text); el.classList.add("ok"); setTimeout(() => el.classList.remove("ok"), 1500); } catch { toast("Copying was blocked. Select the command and copy it instead."); } },
};

function fold(on) {
  $("dock").classList.toggle("folded", on);
  $("foldBtn").setAttribute("aria-expanded", String(!on));
  $("foldBtn").setAttribute("aria-label", on ? "Show the timeline" : "Hide the timeline");
}

document.addEventListener("click", (e) => {
  const el = e.target.closest?.("[data-act]");
  if (el && !el.disabled) ACTIONS[el.dataset.act]?.(el, e);
});

document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const form = e.target, data = new FormData(form);
  if (form.dataset.form === "budget") {
    const v = String(data.get("usd")).trim();
    state.budgetFor = null;
    act(e.submitter ?? form, "/api/budget", { session_id: form.dataset.session, usd: v === "" ? null : Number(v) });
  } else if (form.dataset.form === "limits") {
    const { session, id } = form.dataset, l = Object.fromEntries(LIMITS.map(({ key }) => { const v = String(data.get(key)).trim(); return [key, v === "" ? null : Number(v)]; }));
    state.limitsFor = null;
    act(e.submitter ?? form, "/api/limits", session ? { session_id: session, agent_id: id, ...l } : { project: state.project, ...l });
  } else if (form.dataset.form === "hire") {
    const text = (k) => String(data.get(k) ?? "").trim();
    try {
      state.hired = await api("/api/agents", { project: state.project, name: text("name"), description: text("description"), prompt: text("prompt"), model: text("model"), tools: data.getAll("tools") });
      state.hiring = false;
      await loadStaff();
    } catch (err) { form.querySelector(".form-error").textContent = err.message; }
  }
});

document.addEventListener("pointerover", (e) => { const who = e.target.closest?.(".who, .lane"); if (who) office.setHover(who.dataset.agent); });
document.addEventListener("pointerout", (e) => { if (e.target.closest?.(".who, .lane")) office.setHover(null); });

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { if (state.budgetFor) ACTIONS.budgetCancel(); else if (state.limitsFor) ACTIONS.limitsCancel(); else if (state.replay) goLive(); else if (state.selected) select(null); return; }
  if (e.ctrlKey || e.metaKey || e.altKey || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.nodeName)) return;
  if (e.key === "n") { // the next request; Tab then reaches its buttons
    const cards = [...document.querySelectorAll(".ask")], i = cards.indexOf(document.activeElement?.closest?.(".ask"));
    cards[(i + 1) % cards.length]?.focus();
  } else if (e.key === " " && state.replay && e.target === document.body) { e.preventDefault(); ACTIONS.play(); }
});

$("logFind").addEventListener("input", renderLog);
