import { View, shade, floorRect, floorEllipse, floorArc, rrect, COLORS, softShadow, floorText, drawCord } from "./shapes.js";
import { lookFor, drawPerson, drawBadge } from "./people.js";
import { drawDesk, drawChairSeat, drawChairBack, drawPlant, drawSofa, drawCoffeeTable, drawCoffeeMachine, drawBookshelf, drawFloorLamp, drawDeskProps } from "./furniture.js";
import { drawWallTV, drawWallClock, drawWindow, skyAt, drawWallBoard, drawDoor, planks, sunPool, wainscot, drawPainting, drawSlab, drawNight } from "./room.js";
import { roleName, teamNames, teamTitle, activityOf, doing, doingNow, limitShare, limitTone, money, spent, deskSpend } from "../lib/labels.js";
import { toolName } from "../lib/tools.js";

// Floor plan, in metres.
const WALL_H = 2.6;
const LOUNGE_D = 3.6; // the glass lounge along the back wall
const CORR_X = 1.15; // main corridor from the door
const DOOR_Y = LOUNGE_D + 0.7;
const PODS_X0 = 2.3;
const PODS_Y0 = LOUNGE_D + 0.9;
const SUB_W = 1.4, SUB_D = 0.7, SUB_CELL = 1.9, ROW_D = 2.5;
const LEAD_W = 2.2, LEAD_D = 0.85, LEAD_ROW = 2.55;
const POD_PAD = 0.5, POD_TOP = 0.4, SIGN_D = 1.45; // SIGN_D: the strip of rug the team's task is written on
const SPEED = 1.5; // metres per second
const SEAT_GAP = 0.42; // chair distance in front of a desk

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;
const SERIF = '"Iowan Old Style", "Palatino Linotype", Palatino, "URW Palladio L", P052, Georgia, serif';
const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';

const INKS = {
  day: { chip: "rgba(253,253,248,0.95)", line: "rgba(23,35,29,0.16)", ink: "#17231d", sub: "#5a6960", warnBg: "#fff1d2", warnLine: "#d8962a", warnInk: "#6b4606", pick: "#1d5a41", cord: "#8f7a4c", flow: "#1d5a41", rug: COLORS.rug, rugEdge: COLORS.rugEdge, sign: "#294536", signSub: "#4d6656" },
  night: { chip: "rgba(15,25,20,0.94)", line: "rgba(233,239,230,0.2)", ink: "#eef3ea", sub: "#a5b5aa", warnBg: "#3b2b0e", warnLine: "#e6ae4e", warnInk: "#ffe2ab", pick: "#f0bf62", cord: "#b89a5c", flow: "#ffd98a", rug: "#54745f", rugEdge: "#6f9079", sign: "#fbf5dc", signSub: "#dbe5cf" },
};
/** The light a screen throws at night, by what is on it. */
const GLOW = { terminal: "140,235,165", write: "255,244,214", read: "255,244,214", search: "214,236,196", web: "190,226,240", wait: "255,190,90" };

const fit = (text, n) => (text.length <= n ? text : text.slice(0, n - 1).trimEnd() + "…");
const mix = (a, b, k) => a + (b - a) * k;

export class Office {
  constructor(canvas, { onSelect, onHover } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onSelect = onSelect ?? (() => {});
    this.onHover = onHover ?? (() => {});
    this.wardrobe = {};
    this.ents = new Map();
    this.podState = new Map();
    this.loungeOf = new Map();
    this.names = new Map(); // "session:agent" -> first name
    this.data = null;
    this.project = null;
    this.offset = 0;
    this.paused = false; // the board is showing: keep up with who is where, but draw nothing
    this.rate = 1; // replay speed: people walk faster when time does
    this.theme = "day";
    this.selected = null;
    this.hover = null;
    this.first = true;
    this.hits = [];
    this.cssW = 800; this.cssH = 560;
    this.inset = { l: 0, r: 0, t: 0, b: 0 }; // parts of the canvas covered by panels
    this.base = null; this.baseTo = null; // the fitted view { U, ox, oy }: now, and where it's easing to
    this.cam = { z: 1, x: 0, y: 0 }; this.camTo = { z: 1, x: 0, y: 0 }; // the user's zoom and pan on top of it
    this.rowW = null;
    this.room = document.createElement("canvas"); this.roomKey = "";
    this.dark = document.createElement("canvas");
    this.layout = null;
    this.last = performance.now();
    // the graphics card restarted (a laptop woke up, say) and gave its canvases back empty: draw the kept room again too
    for (const c of [canvas, this.room]) c.addEventListener("contextrestored", () => { this.roomKey = ""; this.redraw(); });

    // drag to look around, Ctrl/Cmd + scroll (or pinch) to zoom, click a person to select
    let drag = null;
    const grip = (now) => { canvas.classList.toggle("over", now === "over"); canvas.classList.toggle("held", now === "held"); }; // the pointer's shape
    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, cx: this.camTo.x, cy: this.camTo.y, moved: false }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) { this.cam.x = this.camTo.x = drag.cx + dx; this.cam.y = this.camTo.y = drag.cy + dy; grip("held"); this.redraw(); return; }
      }
      this.setHover(this.hitTest(e), true);
      grip(this.hover ? "over" : "");
    });
    canvas.addEventListener("pointerup", (e) => {
      const wasDrag = drag?.moved;
      drag = null;
      grip("");
      if (!wasDrag) this.onSelect(this.hitTest(e));
    });
    canvas.addEventListener("pointercancel", () => { drag = null; });
    canvas.addEventListener("pointerleave", () => this.setHover(null, true));
    canvas.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain scrolling keeps scrolling the page
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top, true);
    }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = (t) => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  now() { return Date.now() / 1000 + this.offset; }

  setData(detail, project, { teleport = false } = {}) {
    if (project !== this.project) { this.ents.clear(); this.podState.clear(); this.loungeOf.clear(); this.first = true; this.rowW = null; this.fit(); }
    this.project = project;
    this.data = detail;
    if (detail?.now) this.offset = detail.now - Date.now() / 1000;
    this.relayout({ teleport });
    this.first = false;
  }
  setNames(names) { this.names = names; }
  setTheme(theme) { this.theme = theme; this.roomKey = ""; this.redraw(); }
  setInset(inset) { this.inset = { ...this.inset, ...inset }; this.fitView(); this.redraw(); }

  setSelected(key) {
    this.selected = key;
    // zoomed in and they're out of sight: bring them into view
    const e = key && this.ents.get(key);
    if (e && this.camTo.z > 1.05) {
      const [x, y] = new View(this.ctx, this.U, this.ox, this.oy).P(e.x, e.y, 1);
      const cx = (this.inset.l + this.cssW - this.inset.r) / 2, cy = this.cssH / 2;
      if (Math.abs(x - cx) > (this.cssW - this.inset.l - this.inset.r) * 0.35 || Math.abs(y - cy) > this.cssH * 0.35) { this.camTo.x += cx - x; this.camTo.y += cy - y; }
    }
    this.redraw();
  }
  setHover(key, fromCanvas = false) {
    if (key === this.hover) return;
    this.hover = key;
    if (fromCanvas) this.onHover(key);
    this.redraw();
  }

  redraw() { if (!this.held) this.draw(performance.now() / 1000); }
  /** Change several things and draw only what comes out, in the next frame. */
  atOnce(work) { this.held = true; try { return work(); } finally { this.held = false; this.last = 0; } }

  /** Zoom by factor f, keeping the point (mx, my) on the canvas still. */
  zoomAt(f, mx = (this.inset.l + this.cssW - this.inset.r) / 2, my = this.cssH / 2, now = REDUCED) {
    const c = this.camTo, z = Math.max(0.6, Math.min(4, c.z * f));
    f = z / c.z;
    this.camTo = { z, x: mx - (mx - c.x) * f, y: my - (my - c.y) * f };
    if (now) this.cam = { ...this.camTo };
    this.redraw();
  }
  fit() { this.camTo = { z: 1, x: 0, y: 0 }; if (REDUCED) this.cam = { ...this.camTo }; this.redraw(); }

  lookOf(agent, session) {
    const isLead = agent.agent_id === "main";
    return lookFor(isLead ? session.session_id : agent.agent_id, isLead, this.wardrobe[roleName(agent)]);
  }
  setWardrobe(w) {
    this.wardrobe = w ?? {};
    for (const e of this.ents.values()) if (e.agent && e.session) e.look = this.lookOf(e.agent, e.session);
    this.redraw();
  }

  resize() {
    const el = this.canvas.parentElement;
    this.cssW = Math.max(300, el.clientWidth);
    this.cssH = Math.max(280, el.clientHeight || 560);
    const dpr = window.devicePixelRatio || 1, c = this.canvas, pw = Math.round(this.cssW * dpr), ph = Math.round(this.cssH * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw; c.height = ph;
      c.style.width = this.cssW + "px"; c.style.height = this.cssH + "px";
    }
    this.fitView(true);
    if (!this.layout) this.relayout(); else this.redraw();
  }

  // ---------- who goes where ----------

  visibleSessions() {
    if (!this.data) return [];
    const now = this.now();
    return this.data.sessions
      .filter((s) => !s.ended && (now - s.last_seen < 1800 || s.agents.some((a) => a.status === "running" || a.status === "waiting")))
      .sort((a, b) => a.started - b.started)
      .slice(-8);
  }

  /** Where this agent belongs right now: "desk", "ask" (at the lead's desk), "lounge" or null (gone home). */
  placeOf(a) {
    const age = this.now() - a.last_seen;
    if (a.agent_id === "main") {
      if (a.status === "idle") return age < 1800 ? "lounge" : null;
      return "desk";
    }
    if (a.status === "waiting") return "ask";
    if (a.status === "running" || a.status === "quiet") return "desk";
    if (a.status === "stopped") return age < 300 ? "desk" : null;
    if (a.status === "done") return age < 180 ? "lounge" : null;
    return null;
  }

  /** Put the pods in rows no wider than maxRowW. Returns the room's size and each pod's place. */
  flow(pods, maxRowW) {
    let x = PODS_X0, y = PODS_Y0, rowD = 0, maxX = PODS_X0 + 8;
    const at = [], aisles = [];
    for (const p of pods) {
      if (x + p.w > PODS_X0 + maxRowW && x > PODS_X0) { aisles.push(y + rowD + 0.4); y += rowD + 0.8; x = PODS_X0; rowD = 0; }
      at.push({ x, y });
      maxX = Math.max(maxX, x + p.w);
      x += p.w + 0.6;
      rowD = Math.max(rowD, p.d);
    }
    aisles.push(y + rowD + 0.4);
    return { at, aisles, Wm: Math.max(maxX + 0.9, 12.5), Dm: Math.max((pods.length ? y + rowD : PODS_Y0 + 4) + 0.9, LOUNGE_D + 6.5) };
  }

  relayout({ teleport = false } = {}) {
    // pods: one per team, a lead desk plus desks for the sub-agents
    const pods = [];
    for (const s of this.visibleSessions()) {
      const st = this.podState.get(s.session_id) ?? { deskOf: new Map() };
      this.podState.set(s.session_id, st);
      const atDesk = s.agents.filter((a) => a.agent_id !== "main" && ["desk", "ask"].includes(this.placeOf(a)));
      const ids = new Set(atDesk.map((a) => a.agent_id));
      for (const id of [...st.deskOf.keys()]) if (!ids.has(id)) st.deskOf.delete(id);
      for (const a of atDesk) {
        if (st.deskOf.has(a.agent_id)) continue;
        const used = new Set(st.deskOf.values());
        let i = 0; while (used.has(i)) i++;
        st.deskOf.set(a.agent_id, i);
      }
      const n = Math.max(2, ...[...st.deskOf.values()].map((i) => i + 1));
      const cols = Math.min(n, 3), rows = Math.ceil(n / cols);
      pods.push({ s, st, n, cols, rows, w: Math.max(cols * SUB_CELL, LEAD_W + 2.4) + POD_PAD * 2, d: POD_TOP + LEAD_ROW + rows * ROW_D + SIGN_D });
    }

    // On screen the room's size depends only on width + depth, so pick the wrap that keeps that smallest.
    // Stay with the last choice while it's nearly as good: the office shouldn't be rebuilt for a few pixels.
    const size = (w) => { const f = this.flow(pods, w); return f.Wm + f.Dm; };
    const best = [7, 11, 14, 18, 22, 26, 30].reduce((a, b) => (size(b) < size(a) - 0.01 ? b : a));
    if (this.rowW == null || size(this.rowW) > size(best) * 1.08) this.rowW = best;
    const { at, aisles, Wm, Dm } = this.flow(pods, this.rowW);

    const desks = [];
    pods.forEach((p, k) => {
      Object.assign(p, at[k]);
      p.aisleY = aisles.find((a) => a > p.y + p.d) ?? aisles[aisles.length - 1];
      const leadX = p.x + (p.w - LEAD_W) / 2, leadY = p.y + POD_TOP;
      p.leadX = leadX; p.leadY = leadY;
      p.innerY = leadY + LEAD_D + SEAT_GAP + 0.75;
      const main = p.s.agents.find((a) => a.agent_id === "main");
      desks.push({ x: leadX, y: leadY, w: LEAD_W, d: LEAD_D, lead: true, slot: "lead", pod: p, session: p.s, agent: main && this.placeOf(main) === "desk" ? main : null });
      const byIndex = new Map([...p.st.deskOf.entries()].map(([id, i]) => [i, p.s.agents.find((a) => a.agent_id === id)]));
      for (let i = 0; i < p.n; i++) {
        const c = i % p.cols, r = Math.floor(i / p.cols);
        const dx = p.x + POD_PAD + (p.w - POD_PAD * 2 - p.cols * SUB_CELL) / 2 + c * SUB_CELL + (SUB_CELL - SUB_W) / 2;
        const who = byIndex.get(i) ?? null;
        desks.push({ x: dx, y: p.y + POD_TOP + LEAD_ROW + r * ROW_D, w: SUB_W, d: SUB_D, lead: false, slot: i, pod: p, session: p.s, agent: who, away: who && this.placeOf(who) !== "desk" });
      }
    });
    for (const d of desks) {
      d.seatX = d.x + d.w / 2; d.seatY = d.y + d.d + SEAT_GAP;
      d.seed = [...(d.session.session_id + d.slot)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    }

    // lounge: a sofa and somewhere to stand by the screen
    const sofaSeats = Math.max(3, Math.min(6, Math.floor((Wm - 9) / 0.8)));
    const sofaX = 2.2, sofaY = 0.35, sofaW = sofaSeats * 0.8, tvX = sofaX + sofaW + 1.1;
    const seats = [];
    for (let i = 0; i < sofaSeats; i++) seats.push({ kind: "sofa", x: sofaX + 0.4 + i * 0.8, y: sofaY + 0.55 });
    for (let i = 0; i < 4; i++) seats.push({ kind: "stand", x: tvX + 0.3 + i * 0.6, y: 1.5 + (i % 2) * 0.35 });

    this.layout = { pods, desks, Wm, Dm, seats, sofaX, sofaY, sofaW, tvX, loungeAisle: 2.85, door: { x: 0.35, y: DOOR_Y + 0.5 } };
    this.fitView(this.first);
    this.retarget(teleport);
    this.redraw();
  }

  /** Fit the whole room into the part of the canvas no panel covers. */
  fitView(instant = false) {
    if (!this.layout) return;
    const { Wm, Dm } = this.layout, { l, r, t, b } = this.inset;
    const C30 = Math.cos(Math.PI / 6), top = WALL_H + 0.35, bottom = 0.75;
    const w = this.cssW - l - r, h = this.cssH - t - b;
    const roomW = (Wm + Dm) * C30, roomH = (Wm + Dm) * 0.5 + top + bottom;
    const U = Math.max(10, Math.min(78, (w - 28) / roomW, (h - 12) / roomH));
    this.baseTo = { U, ox: l + (w - roomW * U) / 2 + Dm * C30 * U, oy: t + (h - roomH * U) / 2 + top * U };
    if (instant || REDUCED || !this.base) this.base = { ...this.baseTo };
  }

  retarget(teleport = false) {
    const L = this.layout;
    const instant = this.first || REDUCED || teleport;
    const door = { x: L.door.x, y: L.door.y, aisleY: L.door.y };
    const wanted = new Map();

    for (const d of L.desks) {
      if (!d.agent || d.away) continue;
      wanted.set(d.session.session_id + ":" + d.agent.agent_id, {
        kind: "desk", slot: d.slot, x: d.seatX, y: d.seatY, aisleY: d.pod.aisleY, innerY: d.pod.innerY, pod: d.session.session_id, agent: d.agent, session: d.session,
      });
    }
    // people who need permission line up beside the lead's desk
    for (const p of L.pods) {
      p.s.agents.filter((a) => a.agent_id !== "main" && this.placeOf(a) === "ask").forEach((a, i) => {
        const side = i % 2 === 0 ? 1 : -1, k = Math.floor(i / 2);
        wanted.set(p.s.session_id + ":" + a.agent_id, {
          kind: "ask", slot: i, x: side > 0 ? p.leadX + LEAD_W + 0.45 + k * 0.55 : p.leadX - 0.45 - k * 0.55, y: p.leadY + LEAD_D * 0.6 + k * 0.25,
          aisleY: p.aisleY, innerY: p.innerY, pod: p.s.session_id, agent: a, session: p.s,
        });
      });
    }
    // lounge slots stay the same while people are there
    const lounge = [];
    for (const s of this.visibleSessions()) for (const a of s.agents) if (this.placeOf(a) === "lounge") lounge.push([s.session_id + ":" + a.agent_id, a, s]);
    const inLounge = new Set(lounge.map(([k]) => k));
    for (const k of [...this.loungeOf.keys()]) if (!inLounge.has(k)) this.loungeOf.delete(k);
    for (const [k, a, s] of lounge) {
      if (!this.loungeOf.has(k)) {
        const used = new Set(this.loungeOf.values());
        let i = 0; while (used.has(i)) i++;
        this.loungeOf.set(k, i);
      }
      const slot = this.loungeOf.get(k), seat = L.seats[slot % L.seats.length], over = Math.floor(slot / L.seats.length);
      wanted.set(k, { kind: seat.kind === "sofa" && over === 0 ? "sofa" : "stand", slot, x: seat.x + over * 0.3, y: seat.y + over * 0.5, aisleY: L.loungeAisle, agent: a, session: s });
    }

    for (const [key, dest] of wanted) {
      let e = this.ents.get(key);
      if (!e) {
        e = { key, look: this.lookOf(dest.agent, dest.session), x: door.x, y: door.y, path: [], dest: null, step: 0, facing: "toward" };
        this.ents.set(key, e);
        if (instant) { e.x = dest.x; e.y = dest.y; } else e.path = this.route(door, dest);
      } else if (instant) { e.x = dest.x; e.y = dest.y; e.path = []; }
      else if (!samePlace(e.dest, dest)) {
        // the same seat somewhere else means the furniture moved, not the person
        const moved = this.arrived(e) && e.dest.kind === dest.kind && e.dest.pod === dest.pod && e.dest.slot === dest.slot;
        if (moved) { e.x = dest.x; e.y = dest.y; }
        else e.path = this.route({ x: e.x, y: e.y, aisleY: e.dest?.aisleY ?? door.aisleY, innerY: e.dest?.innerY, pod: e.dest?.pod }, dest);
      }
      e.dest = dest; e.agent = dest.agent; e.session = dest.session; e.leaving = false;
    }
    for (const e of [...this.ents.values()]) {
      if (wanted.has(e.key) || e.leaving) continue;
      if (instant) { this.ents.delete(e.key); continue; }
      e.leaving = true;
      e.path = this.route({ x: e.x, y: e.y, aisleY: e.dest?.aisleY ?? door.aisleY }, { ...door, kind: "exit" });
      e.dest = { kind: "exit", ...door };
    }
  }

  /** Walk along the aisles and the main corridor; within a team, cross in front of the lead's desk. */
  route(from, to) {
    if (from.pod && from.pod === to.pod && from.innerY != null) {
      return trim(from, [{ x: from.x, y: from.innerY }, { x: to.x, y: from.innerY }, { x: to.x, y: to.y }]);
    }
    return trim(from, [
      { x: from.x, y: from.aisleY }, { x: CORR_X, y: from.aisleY },
      { x: CORR_X, y: to.aisleY }, { x: to.x, y: to.aisleY }, { x: to.x, y: to.y },
    ]);
  }

  // ---------- frame ----------

  /** Where everyone is on the screen, by key: { x, y }. */
  spots() {
    const r = this.canvas.getBoundingClientRect(), out = new Map();
    if (this.layout && this.U) for (const e of this.ents.values()) { const [x, y] = new View(this.ctx, this.U, this.ox, this.oy).P(e.x, e.y, 0.9); out.set(e.key, { x: r.left + x, y: r.top + y }); }
    return out;
  }

  pause(on) {
    if (on === this.paused) return;
    this.paused = on;
    if (!on) { this.resize(); this.relayout({ teleport: true }); }
  }

  frame(t) {
    if (this.paused) { this.last = t; return; }
    const passed = (t - this.last) / 1000, dt = Math.min(0.12, passed);
    let walking = false;
    for (const e of this.ents.values()) if (e.path.length) { walking = true; break; }
    const easing = this.base && (Math.abs(this.base.U - this.baseTo.U) > 0.02 || Math.abs(this.base.ox - this.baseTo.ox) > 0.3 || Math.abs(this.base.oy - this.baseTo.oy) > 0.3
      || Math.abs(this.cam.z - this.camTo.z) > 0.002 || Math.abs(this.cam.x - this.camTo.x) > 0.3 || Math.abs(this.cam.y - this.camTo.y) > 0.3);
    // only screens and cords moving: a few frames a second are enough, and kinder to a laptop battery
    if (dt < (easing ? 1 / 60 : walking ? 1 / 40 : REDUCED ? 0.11 : 1 / 14)) return;
    this.last = t;
    if (easing) {
      const k = 1 - Math.exp(-dt * 9);
      for (const p of ["U", "ox", "oy"]) this.base[p] = mix(this.base[p], this.baseTo[p], k);
      for (const p of ["z", "x", "y"]) this.cam[p] = mix(this.cam[p], this.camTo[p], k);
    }
    for (const e of [...this.ents.values()]) {
      let step = SPEED * this.rate * passed; // real time: after a while in a background tab they've simply arrived
      while (e.path.length && step > 0) {
        const p = e.path[0], dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy);
        if (d > 0.001) e.facing = dx + dy > 0.001 ? "toward" : dx + dy < -0.001 ? "away" : e.facing;
        if (d <= step) { e.x = p.x; e.y = p.y; e.path.shift(); step -= d; } else { e.x += (dx / d) * step; e.y += (dy / d) * step; step = 0; }
        if (!e.path.length && e.dest?.kind === "exit") this.ents.delete(e.key);
      }
      e.step += dt;
    }
    this.draw(t / 1000);
  }

  arrived(e) {
    return !e.path.length && e.dest && Math.abs(e.x - e.dest.x) < 0.01 && Math.abs(e.y - e.dest.y) < 0.01;
  }

  draw(t) {
    const L = this.layout;
    if (!L || !this.base || this.paused) return;
    const ctx = this.ctx, dpr = window.devicePixelRatio || 1, night = this.theme === "night";
    const ink = this.ink = INKS[this.theme];
    this.U = this.base.U * this.cam.z;
    this.ox = this.base.ox * this.cam.z + this.cam.x;
    this.oy = this.base.oy * this.cam.z + this.cam.y;
    const V = new View(ctx, this.U, this.ox, this.oy);
    const date = new Date(this.now() * 1000);
    if (REDUCED) t = 0;
    this.hits = [];

    // walls and floor change rarely, so they're kept as a picture
    const key = [this.U.toFixed(3), this.ox.toFixed(2), this.oy.toFixed(2), this.canvas.width, this.canvas.height, dpr, this.theme, date.getHours(), Math.floor(date.getMinutes() / 30), L.Wm, L.Dm, L.pods.map((p) => [p.x, p.y, p.w, p.d]).join()].join("|");
    if (key !== this.roomKey) {
      this.roomKey = key;
      this.room.width = this.canvas.width; this.room.height = this.canvas.height;
      const rc = this.room.getContext("2d");
      rc.setTransform(dpr, 0, 0, dpr, 0, 0);
      this.drawRoom(new View(rc, this.U, this.ox, this.oy), date, night, ink);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
    ctx.drawImage(this.room, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    drawWallTV(V, L.tvX, 1.7, this.pulse());
    drawWallClock(V, DOOR_Y + 1.42, 2.1, date);
    const doorOpen = [...this.ents.values()].some((e) => e.path.length && e.x < 1.0 && Math.abs(e.y - L.door.y) < 0.9);
    drawDoor(V, DOOR_Y, doorOpen);
    for (const p of L.pods) this.drawSign(V, p, ink);
    for (const d of L.desks) this.drawRein(V, d, t, ink);

    const items = [], seatedAt = new Map();
    for (const e of this.ents.values()) if (this.arrived(e) && (e.dest.kind === "desk" || e.dest.kind === "sofa")) seatedAt.set(e.key, e);
    for (const d of L.desks) items.push({ depth: d.seatX + d.seatY, draw: () => this.drawDeskGroup(V, d, t, seatedAt) });
    const sofaDepth = L.sofaX + L.sofaW / 2 + L.sofaY + 0.4, lampX = L.sofaX - 0.55, shelfY = DOOR_Y + 4.4;
    items.push({ depth: sofaDepth, draw: () => { softShadow(V, L.sofaX - 0.2, L.sofaY, L.sofaW + 0.4, 0.95); drawSofa(V, L.sofaX, L.sofaY, L.sofaW); } });
    items.push({ depth: sofaDepth + 0.5, draw: () => drawCoffeeTable(V, L.sofaX + 0.5, 1.55, Math.min(2.4, L.sofaW - 0.6)) });
    items.push({ depth: L.Wm - 0.4, draw: () => drawCoffeeMachine(V, L.Wm - 1.25, 0.25, t) });
    items.push({ depth: 1.2, draw: () => drawPlant(V, 0.6, 0.6, 1.2) });
    items.push({ depth: lampX + 0.6, draw: () => drawFloorLamp(V, lampX, 0.6) });
    if (shelfY + 1.6 < L.Dm - 0.9) items.push({ depth: 0.45 + shelfY + 1.6, draw: () => drawBookshelf(V, shelfY, 1.6) });
    for (const [px, py, size] of [[L.Wm - 0.5, LOUNGE_D - 0.6, 1], [0.5, L.Dm - 0.5, 1.1], [L.Wm - 0.45, L.Dm - 0.45, 1.1], [L.Wm - 2.3, 0.45, 0.8]]) items.push({ depth: px + py, draw: () => drawPlant(V, px, py, size) });
    for (const p of L.pods) items.push({ depth: p.x + p.w + p.y + 0.6, draw: () => drawPlant(V, p.x + p.w + 0.3, p.y + 0.3, 0.9) });
    // glass wall in front of the lounge, open where the corridor meets it
    for (let gx = 0; gx < L.Wm; gx += 1) {
      const x0 = gx, x1 = Math.min(L.Wm, gx + 1);
      const segs = x1 <= CORR_X - 0.55 || x0 >= CORR_X + 0.55 ? [[x0, x1]]
        : [[x0, Math.min(x1, CORR_X - 0.55)], [Math.max(x0, CORR_X + 0.55), x1]].filter(([a, b]) => b - a > 0.05);
      for (const [a, b] of segs) items.push({ depth: (a + b) / 2 + LOUNGE_D + 0.02, draw: () => this.glass(V, a, b) });
    }
    for (const e of this.ents.values()) {
      const seated = seatedAt.has(e.key);
      if (seated && e.dest.kind === "desk") continue; // drawn with their desk
      // people on the sofa sit on it, so they're drawn right after it
      items.push({ depth: seated ? sofaDepth + 0.01 + e.x * 0.001 : e.x + e.y, draw: () => this.drawPersonEnt(V, e, t, seated) });
    }
    items.sort((a, b) => a.depth - b.depth);
    for (const it of items) it.draw();

    if (night) drawNight(ctx, this.dark, this.cssW, this.cssH, this.lights(V, seatedAt, lampX));

    for (const d of L.desks) this.drawDeskLabel(V, d, ink);
    this.bubbles = [];
    const ents = [...this.ents.values()], front = (e) => (e.key === this.hover ? 3 : e.agent?.status === "waiting" ? 2 : e.key === this.selected ? 1 : 0);
    for (const e of ents.sort((a, b) => front(a) - front(b))) this.drawOverhead(V, e, t, seatedAt.has(e.key), ink);
  }

  /** Tool calls in the last four minutes, in twelve steps, as heights from 0 to 1. */
  pulse() {
    const now = this.now(), bars = new Array(12).fill(0);
    for (const ev of this.data?.events ?? []) {
      const i = 11 - Math.floor((now - ev.ts) / 20);
      if (i < 0) break; // newest first
      if (ev.type === "tool_call" && i < 12) bars[i]++;
    }
    const max = Math.max(4, ...bars);
    return bars.map((b) => b / max);
  }

  /** Every light in the night office. A desk is lit only while someone works at it. */
  lights(V, seatedAt, lampX) {
    const L = this.layout, U = this.U, out = [];
    const add = (x, y, z, r, a, tint, flat) => { const [sx, sy] = V.P(x, y, z); out.push({ x: sx, y: sy, r: r * U, a, tint, flat }); };
    for (const p of L.pods) add(p.x + p.w / 2, p.y + p.d / 2, 0, p.w * 0.95, 0.34);
    for (const d of L.desks) {
      const e = d.agent && seatedAt.get(d.session.session_id + ":" + d.agent.agent_id);
      if (!e || e.agent.status === "stopped") continue;
      add(d.seatX, d.y + d.d * 0.75, 0.75, d.lead ? 2.2 : 1.75, 0.95, GLOW[activityOf(e.agent)] ?? "255,226,170", 0.8);
    }
    for (const e of this.ents.values()) {
      if (seatedAt.has(e.key) && e.dest.kind === "desk" && e.key !== this.selected && e.key !== this.hover) continue;
      add(e.x, e.y, 0.9, 1.35, e.agent?.status === "waiting" ? 1 : 0.75, e.agent?.status === "waiting" ? "255,190,90" : null, 1);
    }
    add(lampX, 0.6, 1.2, 3.4, 1, "255,205,130", 0.75);
    add(L.sofaX + L.sofaW / 2, 1, 0.4, 2.8, 0.5, "255,205,130");
    add(L.tvX + 0.85, 0.1, 1.45, 1.5, 0.85, "124,199,156", 0.8);
    add(0.1, DOOR_Y + 1.42, 2.1, 0.8, 0.7, null, 1);
    for (const [wx, ww] of this.windows()) add(wx + ww / 2, 0, 1.65, 1.35, 0.7, "120,160,255", 1);
    return out;
  }

  windows() {
    const L = this.layout, out = [[0.5, 1.2]];
    for (let x = L.tvX + 2.3; x + 1.6 <= L.Wm - 1.8; x += 2.2) out.push([x, 1.6]);
    return out;
  }

  glass(V, x0, x1) {
    const ctx = V.ctx, y = LOUNGE_D, h = 2.3;
    const q = [V.P(x0, y, 0), V.P(x1, y, 0), V.P(x1, y, h), V.P(x0, y, h)];
    ctx.beginPath(); ctx.moveTo(...q[0]); q.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.fillStyle = COLORS.glass; ctx.fill();
    ctx.strokeStyle = COLORS.glassEdge; ctx.lineWidth = 1.2;
    ctx.beginPath(); ctx.moveTo(...q[3]); ctx.lineTo(...q[2]); ctx.moveTo(...q[0]); ctx.lineTo(...q[1]); ctx.stroke();
    // a thin frame every two metres
    if (Math.round(x1) % 2 === 0) { ctx.lineWidth = 1; ctx.globalAlpha = 0.5; ctx.beginPath(); ctx.moveTo(...q[1]); ctx.lineTo(...q[2]); ctx.stroke(); ctx.globalAlpha = 1; }
    const b = [V.P(x0, y, 1.0), V.P(x1, y, 1.0), V.P(x1, y, 1.12), V.P(x0, y, 1.12)];
    ctx.beginPath(); ctx.moveTo(...b[0]); b.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath();
    ctx.fillStyle = "rgba(255,255,255,0.45)"; ctx.fill();
  }

  drawRoom(V, date, night, ink) {
    const L = this.layout, ctx = V.ctx, { Wm, Dm } = L;
    drawSlab(V, Wm, Dm, night);
    // light oak in the office, a deeper oak in the lounge
    planks(V, 0, LOUNGE_D, Wm, Dm - LOUNGE_D, "#e8d3ab", "#d6bd90");
    planks(V, 0, 0, Wm, LOUNGE_D, "#d0ae80", "#bf9b6e", 0.18);
    const rugW = Math.min(3.6, L.sofaW + 0.6);
    floorRect(V, L.sofaX - 0.3, 1.2, rugW, 1.45, "#a8553f");
    floorRect(V, L.sofaX - 0.18, 1.32, rugW - 0.24, 1.21, null, 0, "rgba(255,226,196,0.6)");
    floorRect(V, CORR_X - 0.45, LOUNGE_D + 0.15, 0.9, Dm - LOUNGE_D - 0.4, "#c7b188", 0, "rgba(120,96,64,0.3)");
    for (const p of L.pods) {
      floorRect(V, p.x, p.y, p.w, p.d, ink.rug, 0, ink.rugEdge);
      floorRect(V, p.x + 0.14, p.y + 0.14, p.w - 0.28, p.d - 0.28, null, 0, "rgba(255,255,255,0.5)");
    }

    const h = WALL_H;
    const q = (pts, fill) => { ctx.beginPath(); ctx.moveTo(...pts[0]); pts.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
    q([V.P(0, 0, 0), V.P(Wm, 0, 0), V.P(Wm, 0, h), V.P(0, 0, h)], COLORS.wallR);
    q([V.P(0, 0, 0), V.P(0, Dm, 0), V.P(0, Dm, h), V.P(0, 0, h)], COLORS.wallL);
    q([V.P(-0.15, -0.15, h), V.P(Wm, -0.15, h), V.P(Wm, 0, h), V.P(0, 0, h), V.P(0, Dm, h), V.P(-0.15, Dm, h)], COLORS.wallTop);
    q([V.P(0, 0.01, 0), V.P(Wm, 0.01, 0), V.P(Wm, 0.01, 0.1), V.P(0, 0.01, 0.1)], COLORS.trim);
    q([V.P(0.01, 0, 0), V.P(0.01, Dm, 0), V.P(0.01, Dm, 0.1), V.P(0.01, 0, 0.1)], shade(COLORS.trim, 0.1));
    wainscot(V, Wm, Dm);
    const sky = skyAt(date, night);
    for (const [wx, ww] of this.windows()) { drawWindow(V, wx, ww, sky); sunPool(V, wx, ww, 3.2, !night); }
    drawPainting(V, 1.0, 1.4);
    drawWallBoard(V, DOOR_Y + 2.0, 2.2);
  }

  /** The team's task, its money and what it runs in, written on the front edge of its rug. */
  drawSign(V, p, ink) {
    const s = p.s, over = s.budget_usd != null && s.cost_usd >= s.budget_usd;
    const busy = s.agents.filter((a) => a.status === "running" || a.status === "waiting").length;
    const spend = s.cost_usd > 0 || s.budget_usd != null ? spent(s.cost_usd, s.estimated) + (s.budget_usd != null ? " of " + money(s.budget_usd) : "") : null;
    const x = p.x + 0.36, y = p.y + p.d - 0.32, note = s.stop_requested ? "Stopping" : over ? (s.estimated ? "Over budget" : "Budget spent") : busy ? `${busy} working` : "On a break";
    floorText(V, [note, spend, toolName(s.source)].filter(Boolean).join("  ·  "), x, y, { size: 0.27, maxW: p.w - 0.7, color: ink.signSub, font: "500", family: SANS });
    floorText(V, teamTitle(s), x, y - 0.4, { size: 0.42, maxW: p.w - 0.7, color: ink.sign, family: SERIF });
  }

  /** The rein: a cord along the rug from the lead's chair to a sub-agent's. It runs while they work. */
  drawRein(V, d, t, ink) {
    if (d.lead || !d.agent) return;
    const p = d.pod, lx = p.leadX + LEAD_W / 2, gapX = d.x - (SUB_CELL - SUB_W) / 2, st = d.agent.status, U = this.U;
    const pts = [[lx, p.leadY + LEAD_D + SEAT_GAP + 0.3], [lx, p.innerY], [gapX, p.innerY], [gapX, d.seatY], [d.seatX - 0.4, d.seatY]];
    const w = Math.max(1.4, U * 0.045), picked = this.selected === d.session.session_id + ":" + d.agent.agent_id;
    drawCord(V, pts, st === "stopped" ? COLORS.stopped : ink.cord, w);
    if (st === "waiting") drawCord(V, pts, ink.warnLine, w * 1.5);
    else if (st === "running") drawCord(V, pts, picked ? ink.pick : limitShare(d.agent) >= 0.8 ? ink.warnLine : ink.flow, w * (picked ? 1.9 : 1.35), { dash: [U * 0.1, U * 0.34], offset: -t * U * 0.5 });
  }

  drawDeskGroup(V, d, t, seatedAt) {
    const occ = d.agent ? seatedAt.get(d.session.session_id + ":" + d.agent.agent_id) : null;
    const a = occ?.agent;
    const screen = occ ? (a.status === "quiet" ? "saver" : activityOf(a)) : d.agent ? (d.away ? "wait" : "saver") : "off";
    softShadow(V, d.x, d.y, d.w, d.d, 0.18);
    drawDesk(V, d.x, d.y, { w: d.w, d: d.d, lead: d.lead, screen, t });
    drawDeskProps(V, d.x, d.y, d.w, d.d, d.seed);
    const chairColor = d.lead ? "#2a332e" : "#46524b";
    if (occ) this.ring(V, d.seatX, d.seatY, 0.4, occ);
    drawChairSeat(V, d.seatX, d.seatY, chairColor);
    if (occ) {
      const think = screen === "think" ? Math.sin(t * 2) * 0.012 : 0;
      drawPerson(V, d.seatX, d.seatY + think, occ.look, { pose: "sit", facing: "away", grey: a.status === "stopped", handUp: a.status === "waiting" });
      this.hit(occ, V, d.seatX, d.seatY, true);
    }
    drawChairBack(V, d.seatX, d.seatY, chairColor);
  }

  ring(V, x, y, r, e) {
    const share = e.agent?.status === "stopped" ? null : limitShare(e.agent);
    if (share) { // how much of its limit is used, as a gauge around the agent
      floorArc(V, x, y, r + 0.13, 1, this.ink.line, 3);
      floorArc(V, x, y, r + 0.13, share, { ok: COLORS.running, near: COLORS.waiting, over: COLORS.stopped }[limitTone(share)], 3);
    }
    if (this.selected === e.key) floorEllipse(V, x, y, r + (share ? 0.24 : 0.16), null, this.ink.pick, 2.5);
    floorEllipse(V, x, y, r, this.hover === e.key ? "rgba(255,255,255,0.35)" : null, statusColor(e.agent, e), 2.2);
  }

  drawPersonEnt(V, e, t, seated) {
    const grey = e.agent?.status === "stopped", onSofa = seated && e.dest.kind === "sofa";
    if (!onSofa) this.ring(V, e.x, e.y, 0.36, e);
    if (onSofa) drawPerson(V, e.x, e.y, e.look, { pose: "lounge", facing: "toward", grey });
    else if (e.path.length) drawPerson(V, e.x, e.y, e.look, { pose: "walk", facing: e.facing, step: e.step, grey });
    else drawPerson(V, e.x, e.y, e.look, { pose: e.dest?.kind === "ask" ? "ask" : "stand", facing: "toward", grey });
    this.hit(e, V, e.x, e.y, onSofa);
  }

  /** Who sits at each taken desk and what they spent, drawn on top so furniture never hides it. */
  drawDeskLabel(V, d, ink) {
    if (!d.agent || this.U < 20) return;
    const ctx = V.ctx, [lx, ly] = V.P(d.seatX, d.seatY + 0.35, 0), spend = deskSpend(d.agent);
    const name = this.U > 34 ? this.names.get(d.session.session_id + ":" + d.agent.agent_id) : null;
    const px = Math.max(11, Math.min(13, this.U * 0.27));
    // one line only: a taller label would run into the desk in front
    const parts = [[roleName(d.agent), 600, ink.ink], name && [name, 400, ink.sub], spend && [spend.text, 500, spend.tone === "ok" ? ink.sub : ink.warnInk]].filter(Boolean)
      .map(([text, weight, color]) => { const font = `${weight} ${px}px ${SANS}`; ctx.font = font; return { text, font, color, w: ctx.measureText(text).width }; });
    const w = parts.reduce((n, p) => n + p.w + 5, 9), h = px + 7;
    let x = lx - w / 2;
    ctx.fillStyle = ink.chip; rrect(ctx, x, ly - h / 2, w, h, h / 2); ctx.fill();
    ctx.strokeStyle = ink.line; ctx.lineWidth = 1; ctx.stroke();
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    x += 7;
    for (const p of parts) { ctx.font = p.font; ctx.fillStyle = p.color; ctx.fillText(p.text, x, ly + 0.5); x += p.w + 5; }
  }

  drawOverhead(V, e, t, seated, ink) {
    if (e.leaving || !e.agent) return;
    const U = this.U, a = e.agent, [hx, hy] = V.P(e.x, e.y, seated ? 1.55 : 2.2);
    const moving = e.path.length > 0, inLounge = e.dest && (e.dest.kind === "sofa" || e.dest.kind === "stand");
    const pointed = this.selected === e.key || this.hover === e.key, waiting = a.status === "waiting";
    const r = Math.max(6, Math.min(12, U * 0.17));
    if (!moving) {
      const badge = inLounge ? (this.now() - a.last_seen > 300 ? "sleep" : "coffee") : activityOf(a);
      drawBadge(V.ctx, badge, hx, hy + (badge === "wait" ? Math.sin(t * 4) * 2 : 0), r);
    }
    // speech bubbles only when they matter: someone needs you, or you point at them
    if (!pointed && !waiting) return;
    const who = [roleName(a), this.names.get(e.key) ?? (e.session && a.agent_id === "main" ? toolName(e.session.source) : null)].filter(Boolean).join(" ");
    const text = moving && !waiting ? "On the way" : inLounge ? doingNow(a, this.now()) : doing(a, this.now());
    this.bubble(e.key, fit(text, 42), hx, moving ? hy + U * 0.3 : hy - r - 3, waiting, pointed ? who : null, ink);
  }

  bubble(key, text, cx, bottom, warn, title, ink) {
    const ctx = this.ctx, font = `500 12px ${SANS}`, tfont = `650 12px ${SANS}`;
    ctx.font = font;
    const tw = ctx.measureText(text).width;
    ctx.font = tfont;
    const titleW = title ? ctx.measureText(title).width + 8 : 0;
    const w = tw + titleW + 20, h = 26, lo = this.inset.l + 6, hi = this.cssW - this.inset.r - w - 6;
    const x = Math.max(lo, Math.min(hi, cx - w / 2));
    let y = bottom - h - 6;
    for (const b of this.bubbles) if (x < b.x + b.w + 4 && b.x < x + w + 4 && y < b.y + h + 4 && b.y < y + h + 4) y = b.y - h - 8; // never on top of each other
    this.bubbles.push({ x, y, w });
    const tip = Math.max(x + 12, Math.min(x + w - 12, cx));
    const bg = warn ? ink.warnBg : ink.chip;
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 7);
    ctx.save(); ctx.shadowColor = "rgba(10,25,18,0.28)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3; ctx.fillStyle = bg; ctx.fill(); ctx.restore();
    ctx.strokeStyle = warn ? ink.warnLine : ink.line; ctx.lineWidth = 1; ctx.stroke();
    ctx.fillStyle = bg;
    ctx.beginPath(); ctx.moveTo(tip - 5, y + h - 1); ctx.lineTo(tip + 5, y + h - 1); ctx.lineTo(tip, y + h + 5); ctx.closePath(); ctx.fill();
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    if (title) { ctx.font = tfont; ctx.fillStyle = warn ? ink.warnInk : ink.ink; ctx.fillText(title, x + 10, y + h / 2 + 0.5); }
    ctx.font = font; ctx.fillStyle = warn ? ink.warnInk : title ? ink.sub : ink.ink;
    ctx.fillText(text, x + 10 + titleW, y + h / 2 + 0.5);
    this.hits.push({ key, x, y, w, h });
  }

  hit(e, V, x, y, seated) {
    const [bx, by] = V.P(x, y, 0), U = this.U, top = seated ? 1.75 : 2.0, half = Math.max(0.32 * U, 12);
    this.hits.push({ key: e.key, x: bx - half, y: by - top * U, w: half * 2, h: top * U });
  }

  hitTest(ev) {
    const r = this.canvas.getBoundingClientRect(), x = ev.clientX - r.left, y = ev.clientY - r.top;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h.key;
    }
    return null;
  }
}

/** First names for everyone on a floor, keyed "session:agent". */
export function floorNames(sessions) {
  const out = new Map();
  for (const s of sessions) for (const [id, name] of teamNames(s.agents)) out.set(s.session_id + ":" + id, name);
  return out;
}

function statusColor(a, e) {
  if (!a) return COLORS.idle;
  if (e?.dest?.kind === "sofa" || e?.dest?.kind === "stand") return "rgba(163,154,139,0.6)";
  return { running: COLORS.running, waiting: COLORS.waiting, stopped: COLORS.stopped, done: COLORS.done }[a.status] ?? COLORS.idle;
}

function trim(from, pts) {
  const out = [];
  let cx = from.x, cy = from.y;
  for (const p of pts) {
    if (Math.abs(p.x - cx) < 0.01 && Math.abs(p.y - cy) < 0.01) continue;
    out.push(p); cx = p.x; cy = p.y;
  }
  return out;
}

function samePlace(a, b) {
  return a && b && a.kind === b.kind && Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001;
}
