import {
  View, COLORS, floorRect, floorEllipse, rrect, shade, drawPerson, drawDesk, drawChairSeat, drawChairBack, drawPlant,
  drawSofa, drawCoffeeTable, drawCoffeeMachine, drawWallTV, drawWindow, skyAt, drawWallBoard, drawDoor, activityOf,
  drawBadge, lookFor, softShadow, planks, sunPool, wainscot, drawBookshelf, drawPainting, drawFloorLamp, drawDeskProps,
} from "./scene.js";

// Floor plan, in metres.
const WALL_H = 2.6;
const LOUNGE_D = 3.6; // the glass lounge along the back wall
const CORR_X = 1.15; // main corridor from the door
const DOOR_Y = LOUNGE_D + 0.7;
const PODS_X0 = 2.3;
const PODS_Y0 = LOUNGE_D + 1.2;
const SUB_W = 1.4, SUB_D = 0.7, SUB_CELL = 1.9, ROW_D = 2.15;
const LEAD_W = 2.2, LEAD_D = 0.85, LEAD_ROW = 2.55;
const POD_PAD = 0.5, LABEL_D = 0.55;
const SPEED = 1.5; // metres per second
const SEAT_GAP = 0.42; // chair distance in front of a desk

const REDUCED = matchMedia("(prefers-reduced-motion: reduce)").matches;

const ROLE = { "general-purpose": "General", Explore: "Explore", Plan: "Planner", "statusline-setup": "Setup", "claude-code-guide": "Guide" };
/** Dollars with enough decimals that small amounts don't show as $0.00. */
export const money = (n) => "$" + (n || 0).toFixed(n >= 1 ? 2 : n >= 0.01 ? 3 : 4);

export function roleName(a) {
  if (a.agent_id === "main") return "Lead";
  return ROLE[a.agent_type] ?? (a.agent_type || "Helper");
}

function basename(s) {
  const m = String(s ?? "").match(/([^/\\]+)\/?$/);
  return m ? m[1] : String(s ?? "");
}

/** Short line for the speech bubble. */
export function bubbleText(a) {
  const s = a.last_summary ?? "";
  switch (activityOf(a)) {
    case "terminal": return "$ " + s;
    case "read": return "Reading " + basename(s);
    case "write": return "Editing " + basename(s);
    case "search": return "Searching " + s;
    case "web": return "Web: " + s.replace(/^https?:\/\//, "");
    case "delegate": return "Delegating: " + s;
    case "plan": return "Planning";
    case "wait": return "Needs your OK: " + (a.last_tool ?? "") + (s ? " " + s : "");
    case "stop": return "Stopped";
    case "think": return "Thinking…";
    default: return (a.last_tool ?? "Working") + (s ? " " + s : "");
  }
}

function fit(text, n) {
  const t = String(text ?? "");
  return t.length <= n ? t : t.slice(0, n - 1) + "…";
}

export class Office {
  constructor(canvas, { onSelect } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d");
    this.onSelect = onSelect ?? (() => {});
    this.wardrobe = {};
    this.ents = new Map();
    this.podState = new Map();
    this.loungeOf = new Map();
    this.data = null;
    this.project = null;
    this.offset = 0;
    this.selected = null;
    this.hover = null;
    this.first = true;
    this.hits = [];
    this.cssW = 800;
    this.cssH = 560;
    this.zoom = 1; this.tx = 0; this.ty = 0; // view: zoom around the fitted picture, plus a pan offset
    this.layout = null;
    this.last = performance.now();

    // drag to move around, Ctrl/Cmd + scroll (or pinch) to zoom, click a person to select
    let drag = null;
    canvas.addEventListener("pointerdown", (e) => { drag = { x: e.clientX, y: e.clientY, tx: this.tx, ty: this.ty, moved: false }; canvas.setPointerCapture(e.pointerId); });
    canvas.addEventListener("pointermove", (e) => {
      if (drag) {
        const dx = e.clientX - drag.x, dy = e.clientY - drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 4) drag.moved = true;
        if (drag.moved) { this.tx = drag.tx + dx; this.ty = drag.ty + dy; canvas.style.cursor = "grabbing"; this.redraw(); return; }
      }
      const k = this.hitTest(e);
      if (k !== this.hover) this.hover = k;
      canvas.style.cursor = k ? "pointer" : "grab";
    });
    canvas.addEventListener("pointerup", (e) => {
      const wasDrag = drag?.moved;
      drag = null;
      canvas.style.cursor = "grab";
      if (!wasDrag) { const k = this.hitTest(e); if (k) this.onSelect(k); }
    });
    canvas.addEventListener("pointerleave", () => { this.hover = null; });
    canvas.addEventListener("wheel", (e) => {
      if (!e.ctrlKey && !e.metaKey) return; // plain scrolling keeps scrolling the page
      e.preventDefault();
      const r = canvas.getBoundingClientRect();
      this.zoomAt(Math.exp(-e.deltaY * 0.0025), e.clientX - r.left, e.clientY - r.top);
    }, { passive: false });
    new ResizeObserver(() => this.resize()).observe(canvas.parentElement);
    this.resize();
    const loop = (t) => { this.frame(t); requestAnimationFrame(loop); };
    requestAnimationFrame(loop);
  }

  now() { return Date.now() / 1000 + this.offset; }

  setData(detail, project) {
    if (project !== this.project) { this.ents.clear(); this.podState.clear(); this.loungeOf.clear(); this.first = true; }
    this.project = project;
    this.data = detail;
    if (detail?.now) this.offset = detail.now - Date.now() / 1000;
    this.relayout();
    this.first = false;
  }

  setSelected(key) { this.selected = key; this.redraw(); }

  redraw() { this.draw(performance.now() / 1000); }

  /** Zoom by factor f, keeping the point (mx, my) on the canvas still. */
  zoomAt(f, mx = this.cssW / 2, my = this.cssH / 2) {
    const z = Math.max(0.6, Math.min(3.5, this.zoom * f));
    f = z / this.zoom;
    // screen = base * zoom + t; keep (mx, my) fixed
    this.tx = mx - (mx - this.tx) * f;
    this.ty = my - (my - this.ty) * f;
    this.zoom = z;
    this.redraw();
  }

  fit() { this.zoom = 1; this.tx = 0; this.ty = 0; this.redraw(); }

  lookOf(agent, session) {
    const isLead = agent.agent_id === "main";
    return lookFor(isLead ? session.session_id : agent.agent_id, isLead, this.wardrobe[roleName(agent)]);
  }

  setWardrobe(w) {
    this.wardrobe = w ?? {};
    for (const e of this.ents.values()) if (e.agent && e.session) e.look = this.lookOf(e.agent, e.session);
    this.draw(performance.now() / 1000);
  }

  resize() {
    const el = this.canvas.parentElement;
    this.cssW = Math.max(320, el.clientWidth);
    this.cssH = Math.max(380, el.clientHeight || 560);
    this.relayout({ teleport: true });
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
    if (a.status === "running") return "desk";
    if (a.status === "stopped") return age < 300 ? "desk" : null;
    if (a.status === "done") return age < 180 ? "lounge" : null;
    return null;
  }

  relayout({ teleport = false } = {}) {
    const sessions = this.visibleSessions();

    // pods: one per team, a lead desk plus desks for the sub-agents
    const pods = [];
    for (const s of sessions) {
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
      const cols = Math.min(n, 3);
      const rows = Math.ceil(n / cols);
      const w = Math.max(cols * SUB_CELL, LEAD_W + 2.4) + POD_PAD * 2;
      const d = LABEL_D + LEAD_ROW + rows * ROW_D + 0.2;
      pods.push({ s, st, n, cols, rows, w, d });
    }

    // flow pods into rows; wrap when a row gets too wide to read comfortably
    const maxRowW = Math.max(12, Math.min(26, (this.cssW / 46) * 1.15));
    let x = PODS_X0, y = PODS_Y0, rowD = 0, maxX = PODS_X0 + 8;
    const rowAisles = [];
    for (const p of pods) {
      if (x + p.w > PODS_X0 + maxRowW && x > PODS_X0) { rowAisles.push(y + rowD + 0.45); y += rowD + 0.9; x = PODS_X0; rowD = 0; }
      p.x = x; p.y = y;
      x += p.w + 0.6;
      rowD = Math.max(rowD, p.d);
      maxX = Math.max(maxX, p.x + p.w);
    }
    rowAisles.push(y + rowD + 0.45);
    for (const p of pods) p.aisleY = rowAisles.find((a) => a > p.y + p.d) ?? rowAisles[rowAisles.length - 1];
    const Wm = Math.max(maxX + 1.0, 12.5);
    const Dm = Math.max((pods.length ? y + rowD : PODS_Y0 + 4) + 1.2, LOUNGE_D + 6.5);

    // desks
    const desks = [];
    for (const p of pods) {
      const leadX = p.x + (p.w - LEAD_W) / 2, leadY = p.y + LABEL_D;
      p.leadX = leadX; p.leadY = leadY;
      p.innerY = leadY + LEAD_D + SEAT_GAP + 0.75;
      const main = p.s.agents.find((a) => a.agent_id === "main");
      desks.push({ x: leadX, y: leadY, w: LEAD_W, d: LEAD_D, lead: true, pod: p, session: p.s, agent: main && this.placeOf(main) === "desk" ? main : null });
      const byIndex = new Map([...p.st.deskOf.entries()].map(([id, i]) => [i, p.s.agents.find((a) => a.agent_id === id)]));
      for (let i = 0; i < p.n; i++) {
        const c = i % p.cols, r = Math.floor(i / p.cols);
        const dx = p.x + POD_PAD + (p.w - POD_PAD * 2 - p.cols * SUB_CELL) / 2 + c * SUB_CELL + (SUB_CELL - SUB_W) / 2;
        const dy = p.y + LABEL_D + LEAD_ROW + r * ROW_D;
        const who = byIndex.get(i) ?? null;
        desks.push({ x: dx, y: dy, w: SUB_W, d: SUB_D, lead: false, pod: p, session: p.s, agent: who, away: who && this.placeOf(who) !== "desk" });
      }
    }
    for (const d of desks) {
      d.seatX = d.x + d.w / 2; d.seatY = d.y + d.d + SEAT_GAP;
      d.seed = [...(d.session.session_id + Math.round(d.x * 10) + Math.round(d.y * 10))].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
    }

    // lounge: a sofa, a karaoke corner, a coffee bar
    const sofaSeats = Math.max(3, Math.min(6, Math.floor((Wm - 9) / 0.8)));
    const sofaX = 2.2, sofaY = 0.35, sofaW = sofaSeats * 0.8;
    const tvX = sofaX + sofaW + 1.3;
    const seats = [];
    for (let i = 0; i < sofaSeats; i++) seats.push({ kind: "sofa", x: sofaX + 0.4 + i * 0.8, y: sofaY + 0.55 });
    for (let i = 0; i < 4; i++) seats.push({ kind: "stand", x: tvX + 0.3 + i * 0.6, y: 1.5 + (i % 2) * 0.35 });

    this.layout = { pods, desks, Wm, Dm, seats, sofaX, sofaY, sofaW, tvX, loungeAisle: 2.85, door: { x: 0.35, y: DOOR_Y + 0.5 } };
    this.fitView();
    this.retarget(teleport);
    this.draw(performance.now() / 1000);
  }

  /** Fit the whole room into the canvas; zoom and pan are applied on top in draw(). */
  fitView() {
    const { Wm, Dm } = this.layout;
    const C30 = Math.cos(Math.PI / 6);
    const top = WALL_H + 0.9;
    const roomW = (Wm + Dm) * C30, roomH = (Wm + Dm) * 0.5 + top + 0.3;
    const U = Math.max(14, Math.min(70, (this.cssW - 32) / roomW, (this.cssH - 24) / roomH));
    this.U0 = U;
    this.ox0 = (this.cssW - roomW * U) / 2 + Dm * C30 * U;
    this.oy0 = (this.cssH - roomH * U) / 2 + top * U;
    const dpr = window.devicePixelRatio || 1;
    const c = this.canvas;
    const pw = Math.round(this.cssW * dpr), ph = Math.round(this.cssH * dpr);
    if (c.width !== pw || c.height !== ph) {
      c.width = pw; c.height = ph;
      c.style.width = this.cssW + "px"; c.style.height = this.cssH + "px";
    }
  }

  retarget(teleport = false) {
    const L = this.layout;
    const instant = this.first || REDUCED || teleport;
    const door = { x: L.door.x, y: L.door.y, aisleY: L.door.y };
    const wanted = new Map();

    for (const d of L.desks) {
      if (!d.agent || d.away) continue;
      wanted.set(d.session.session_id + ":" + d.agent.agent_id, {
        kind: "desk", x: d.seatX, y: d.seatY, aisleY: d.pod.aisleY, innerY: d.pod.innerY, pod: d.session.session_id, agent: d.agent, session: d.session,
      });
    }
    // people who need permission line up beside the lead's desk
    for (const p of L.pods) {
      const askers = p.s.agents.filter((a) => a.agent_id !== "main" && this.placeOf(a) === "ask");
      askers.forEach((a, i) => {
        const side = i % 2 === 0 ? 1 : -1, k = Math.floor(i / 2);
        const ax = side > 0 ? p.leadX + LEAD_W + 0.45 + k * 0.55 : p.leadX - 0.45 - k * 0.55;
        wanted.set(p.s.session_id + ":" + a.agent_id, {
          kind: "ask", x: ax, y: p.leadY + LEAD_D * 0.6 + k * 0.25, aisleY: p.aisleY, innerY: p.innerY, pod: p.s.session_id, agent: a, session: p.s,
        });
      });
    }
    // lounge slots stay stable while people are there
    const loungeKeys = [];
    for (const s of this.visibleSessions()) for (const a of s.agents) if (this.placeOf(a) === "lounge") loungeKeys.push([s.session_id + ":" + a.agent_id, a, s]);
    const inLounge = new Set(loungeKeys.map(([k]) => k));
    for (const k of [...this.loungeOf.keys()]) if (!inLounge.has(k)) this.loungeOf.delete(k);
    for (const [k, a, s] of loungeKeys) {
      if (!this.loungeOf.has(k)) {
        const used = new Set(this.loungeOf.values());
        let i = 0; while (used.has(i)) i++;
        this.loungeOf.set(k, i);
      }
      const slot = this.loungeOf.get(k);
      const seat = L.seats[slot % L.seats.length];
      const over = Math.floor(slot / L.seats.length);
      const sofa = seat.kind === "sofa" && over === 0;
      wanted.set(k, { kind: sofa ? "sofa" : "stand", x: seat.x + over * 0.3, y: seat.y + over * 0.5, aisleY: L.loungeAisle, agent: a, session: s });
    }

    for (const [key, dest] of wanted) {
      let e = this.ents.get(key);
      if (!e) {
        e = { key, look: this.lookOf(dest.agent, dest.session), x: door.x, y: door.y, path: [], dest: null, step: 0, facing: "toward" };
        this.ents.set(key, e);
        if (instant) { e.x = dest.x; e.y = dest.y; } else e.path = this.route(door, dest);
      } else if (!sameDest(e.dest, dest)) {
        if (instant) { e.x = dest.x; e.y = dest.y; e.path = []; }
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

  frame(t) {
    const dt = Math.min(0.1, (t - this.last) / 1000);
    if (dt < 1 / 40) return;
    this.last = t;
    for (const e of [...this.ents.values()]) {
      if (!e.path.length) continue;
      const p = e.path[0];
      const dx = p.x - e.x, dy = p.y - e.y, d = Math.hypot(dx, dy), step = SPEED * dt;
      if (d > 0.001) e.facing = dx + dy > 0.001 ? "toward" : dx + dy < -0.001 ? "away" : e.facing;
      if (d <= step) { e.x = p.x; e.y = p.y; e.path.shift(); } else { e.x += (dx / d) * step; e.y += (dy / d) * step; }
      e.step += dt;
      if (!e.path.length && e.dest?.kind === "exit") this.ents.delete(e.key);
    }
    this.draw(t / 1000);
  }

  arrived(e) {
    return !e.path.length && e.dest && Math.abs(e.x - e.dest.x) < 0.01 && Math.abs(e.y - e.dest.y) < 0.01;
  }

  draw(t) {
    const L = this.layout;
    if (!L) return;
    const ctx = this.ctx;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, this.cssW, this.cssH);
    // the fitted view, zoomed around the canvas origin and panned
    this.U = this.U0 * this.zoom;
    this.ox = this.ox0 * this.zoom + this.tx;
    this.oy = this.oy0 * this.zoom + this.ty;
    const V = new View(ctx, this.U, this.ox, this.oy);
    this.hits = [];
    const date = new Date();

    this.drawRoom(V, t, date);

    const items = [];
    const seatedAt = new Map();
    for (const e of this.ents.values()) if (this.arrived(e) && (e.dest.kind === "desk" || e.dest.kind === "sofa")) seatedAt.set(e.key, e);
    for (const d of L.desks) items.push({ depth: d.seatX + d.seatY, draw: () => this.drawDeskGroup(V, d, t, seatedAt) });
    items.push({ depth: L.sofaX + L.sofaW / 2 + L.sofaY + 0.4, draw: () => { softShadow(V, L.sofaX - 0.2, L.sofaY, L.sofaW + 0.4, 0.95); drawSofa(V, L.sofaX, L.sofaY, L.sofaW); } });
    items.push({ depth: L.sofaX + L.sofaW / 2 + L.sofaY + 0.9, draw: () => drawCoffeeTable(V, L.sofaX + 0.5, 1.55, Math.min(2.4, L.sofaW - 0.6)) });
    items.push({ depth: L.Wm - 1 + 0.6, draw: () => drawCoffeeMachine(V, L.Wm - 1.25, 0.25, t) });
    items.push({ depth: 1.2, draw: () => drawPlant(V, 0.6, 0.6, 1.2) });
    items.push({ depth: L.sofaX - 0.55 + 0.6, draw: () => drawFloorLamp(V, L.sofaX - 0.55, 0.6) });
    const shelfY = DOOR_Y + 4.4;
    if (shelfY + 1.6 < L.Dm - 0.9) items.push({ depth: 0.45 + shelfY + 1.6, draw: () => drawBookshelf(V, shelfY, 1.6) });
    items.push({ depth: L.Wm - 0.5 + LOUNGE_D - 0.6, draw: () => drawPlant(V, L.Wm - 0.5, LOUNGE_D - 0.6, 1.0) });
    items.push({ depth: L.Dm, draw: () => drawPlant(V, 0.5, L.Dm - 0.5, 1.1) });
    items.push({ depth: L.Wm + L.Dm - 1, draw: () => drawPlant(V, L.Wm - 0.5, L.Dm - 0.5, 1.1) });
    for (const p of L.pods) items.push({ depth: p.x + p.w + 0.3 + p.y + 0.3, draw: () => drawPlant(V, p.x + p.w + 0.3, p.y + 0.3, 0.9) });
    items.push({ depth: L.Wm - 0.6 + 0.7, draw: () => drawPlant(V, L.Wm - 2.3, 0.45, 0.8) });
    // glass wall in front of the lounge, open where the corridor meets it
    for (let gx = 0; gx < L.Wm; gx += 1) {
      const x0 = gx, x1 = Math.min(L.Wm, gx + 1);
      const segs = x1 <= CORR_X - 0.55 || x0 >= CORR_X + 0.55 ? [[x0, x1]]
        : [[x0, Math.min(x1, CORR_X - 0.55)], [Math.max(x0, CORR_X + 0.55), x1]].filter(([a, b]) => b - a > 0.05);
      for (const [a, b] of segs) items.push({ depth: (a + b) / 2 + LOUNGE_D + 0.02, draw: () => this.glass(V, a, b) });
    }
    const sofaDepth = L.sofaX + L.sofaW / 2 + L.sofaY + 0.4;
    for (const e of this.ents.values()) {
      const seated = seatedAt.has(e.key);
      if (seated && e.dest.kind === "desk") continue; // drawn with their desk
      // people on the sofa sit on it, so they're drawn right after it
      const depth = seated ? sofaDepth + 0.01 + e.x * 0.001 : e.x + e.y;
      items.push({ depth, draw: () => this.drawPersonEnt(V, e, t, seated) });
    }
    items.sort((a, b) => a.depth - b.depth);
    for (const it of items) it.draw();

    for (const d of L.desks) this.drawDeskLabel(V, d);
    for (const p of L.pods) this.drawTeamTag(V, p);
    for (const e of this.ents.values()) this.drawOverhead(V, e, t, seatedAt.has(e.key));
    if (!this.data || !L.pods.length) this.drawEmpty();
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

  drawRoom(V, t, date) {
    const L = this.layout, ctx = V.ctx, { Wm, Dm } = L;
    // light oak in the office, a deeper walnut-toned oak in the lounge
    planks(V, 0, LOUNGE_D, Wm, Dm - LOUNGE_D, "#e5d3b2", "#d5bf98");
    planks(V, 0, 0, Wm, LOUNGE_D, "#d3b58c", "#c3a37a", 0.18);
    // wool rug in the lounge, a long runner down the corridor
    floorRect(V, L.sofaX - 0.3, 1.2, Math.min(3.6, L.sofaW + 0.6), 1.45, "#b9876a");
    floorRect(V, L.sofaX - 0.18, 1.32, Math.min(3.6, L.sofaW + 0.6) - 0.24, 1.21, null, 0, "rgba(255,240,220,0.55)");
    floorRect(V, CORR_X - 0.45, LOUNGE_D + 0.15, 0.9, Dm - LOUNGE_D - 0.4, "#cbb796", 0, "rgba(120,96,64,0.25)");
    for (const p of L.pods) {
      floorRect(V, p.x, p.y, p.w, p.d, COLORS.rug, 0, COLORS.rugEdge);
      floorRect(V, p.x + 0.15, p.y + 0.15, p.w - 0.3, p.d - 0.3, null, 0, "rgba(255,255,255,0.55)");
    }

    const h = WALL_H;
    const q = (pts, fill) => { ctx.beginPath(); ctx.moveTo(...pts[0]); pts.slice(1).forEach((p) => ctx.lineTo(...p)); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); };
    q([V.P(0, 0, 0), V.P(Wm, 0, 0), V.P(Wm, 0, h), V.P(0, 0, h)], COLORS.wallR);
    q([V.P(0, 0, 0), V.P(0, Dm, 0), V.P(0, Dm, h), V.P(0, 0, h)], COLORS.wallL);
    q([V.P(-0.15, -0.15, h), V.P(Wm, -0.15, h), V.P(Wm, 0, h), V.P(0, 0, h), V.P(0, Dm, h), V.P(-0.15, Dm, h)], COLORS.wallTop);
    q([V.P(0, 0.01, 0), V.P(Wm, 0.01, 0), V.P(Wm, 0.01, 0.1), V.P(0, 0.01, 0.1)], COLORS.trim);
    q([V.P(0.01, 0, 0), V.P(0.01, Dm, 0), V.P(0.01, Dm, 0.1), V.P(0.01, 0, 0.1)], shade(COLORS.trim, 0.1));

    wainscot(V, Wm, Dm);
    const sky = skyAt(date);
    const day = date.getHours() >= 7 && date.getHours() < 19;
    const windows = [[0.5, 1.2]];
    for (let x = L.tvX + 2.9; x + 1.6 <= Wm - 1.8; x += 2.2) windows.push([x, 1.6]);
    for (const [wx, ww] of windows) { drawWindow(V, wx, ww, sky); sunPool(V, wx, ww, 3.2, day); }
    drawPainting(V, 1.0, 1.4);
    drawWallTV(V, L.tvX, 2.0, t, this.loungeOf.size > 0);
    drawWallBoard(V, DOOR_Y + 1.8, 2.2);
    const doorOpen = [...this.ents.values()].some((e) => e.path.length && e.x < 1.0 && Math.abs(e.y - L.door.y) < 0.9);
    drawDoor(V, DOOR_Y, doorOpen);
  }

  drawDeskGroup(V, d, t, seatedAt) {
    const occ = d.agent ? seatedAt.get(d.session.session_id + ":" + d.agent.agent_id) : null;
    const a = occ?.agent;
    const screen = occ ? activityOf(a) : d.agent ? (d.away ? "wait" : "saver") : "off";
    softShadow(V, d.x, d.y, d.w, d.d, 0.18);
    drawDesk(V, d.x, d.y, { w: d.w, d: d.d, lead: d.lead, screen, t });
    drawDeskProps(V, d.x, d.y, d.w, d.d, d.seed);
    const chairColor = d.lead ? "#2a2f38" : "#454c57";
    if (occ) floorEllipse(V, d.seatX, d.seatY, 0.4, null, statusColor(a, occ), this.selected === occ.key ? 3 : 2);
    drawChairSeat(V, d.seatX, d.seatY, chairColor);
    if (occ) {
      const think = screen === "think" && !REDUCED ? Math.sin(t * 2) * 0.012 : 0;
      drawPerson(V, d.seatX, d.seatY + think, occ.look, { pose: "sit", facing: "away", grey: a.status === "stopped", handUp: a.status === "waiting" });
      this.hit(occ, V, d.seatX, d.seatY, true);
    }
    drawChairBack(V, d.seatX, d.seatY, chairColor);
  }

  /** Role names under each occupied chair, drawn on top so furniture never hides them. */
  drawDeskLabel(V, d) {
    if (!d.agent) return;
    const ctx = V.ctx;
    const [lx, ly] = V.P(d.seatX, d.seatY + 0.62, 0);
    const text = roleName(d.agent);
    ctx.font = "600 12px \"Iowan Old Style\", \"Palatino Linotype\", Palatino, P052, Georgia, serif";
    const w = ctx.measureText(text).width + 14;
    ctx.fillStyle = "rgba(251,248,241,0.9)";
    rrect(ctx, lx - w / 2, ly - 8, w, 16, 8); ctx.fill();
    ctx.fillStyle = "#3a332b"; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.fillText(text, lx, ly + 0.5);
  }

  drawPersonEnt(V, e, t, seated) {
    const a = e.agent, grey = a?.status === "stopped";
    const onSofa = seated && e.dest.kind === "sofa";
    if (!onSofa) floorEllipse(V, e.x, e.y, 0.36, null, statusColor(a, e), this.selected === e.key ? 3 : 2);
    if (onSofa) drawPerson(V, e.x, e.y, e.look, { pose: "lounge", facing: "toward", grey });
    else if (e.path.length) drawPerson(V, e.x, e.y, e.look, { pose: "walk", facing: e.facing, step: e.step, grey });
    else drawPerson(V, e.x, e.y, e.look, { pose: e.dest?.kind === "ask" ? "ask" : "stand", facing: "toward", grey });
    this.hit(e, V, e.x, e.y, onSofa);
  }

  drawOverhead(V, e, t, seated) {
    if (e.leaving || !e.agent) return;
    const ctx = V.ctx, U = this.U, a = e.agent;
    const onSofa = seated && e.dest.kind === "sofa";
    const z = seated ? 1.55 : 2.2;
    const [hx, hy] = V.P(e.x, e.y, z);
    const moving = e.path.length > 0;
    const inLounge = e.dest && (e.dest.kind === "sofa" || e.dest.kind === "stand");
    const selected = this.selected === e.key, hovered = this.hover === e.key;
    const r = Math.max(7, Math.min(11, U * 0.17));

    if (!moving) {
      const badge = inLounge ? (this.now() - a.last_seen > 300 ? "sleep" : "coffee") : activityOf(a);
      const bob = (badge === "wait" || badge === "sleep") && !REDUCED ? Math.sin(t * 4) * 2 : 0;
      drawBadge(ctx, badge, hx, hy + bob, r);
    }
    // speech bubbles only when they matter: someone needs you, or you point at them
    if (!moving && (selected || hovered || a.status === "waiting")) {
      const text = inLounge ? (a.agent_id === "main" ? "On a break" : "Done") : bubbleText(a);
      this.bubble(fit(text, 36), hx, hy - r - 3, a.status === "waiting" ? "warn" : "plain", selected || hovered ? roleName(a) : null);
    } else if (moving && (selected || hovered)) {
      this.bubble(roleName(a), hx, hy + U * 0.3, "plain");
    }
  }

  bubble(text, cx, bottom, kind, title) {
    const ctx = this.ctx;
    const font = "500 12px ui-sans-serif, system-ui, sans-serif", tfont = "600 12px ui-sans-serif, system-ui, sans-serif";
    ctx.font = font;
    const tw = ctx.measureText(text).width;
    let titleW = 0;
    if (title) { ctx.font = tfont; titleW = ctx.measureText(title).width + 8; }
    const w = tw + titleW + 20, h = 26;
    const x = Math.max(4, Math.min(this.cssW - w - 4, cx - w / 2)), y = bottom - h - 6;
    const warn = kind === "warn";
    ctx.save();
    ctx.shadowColor = "rgba(60,45,25,0.2)"; ctx.shadowBlur = 10; ctx.shadowOffsetY = 3;
    ctx.fillStyle = warn ? "#fbf1dc" : "#fbf8f1";
    rrect(ctx, x, y, w, h, 9); ctx.fill();
    ctx.restore();
    ctx.strokeStyle = warn ? "#c8902e" : "rgba(60,45,25,0.18)"; ctx.lineWidth = 1;
    rrect(ctx, x + 0.5, y + 0.5, w - 1, h - 1, 9); ctx.stroke();
    ctx.fillStyle = warn ? "#fbf1dc" : "#fbf8f1";
    ctx.beginPath(); ctx.moveTo(cx - 5, y + h - 1); ctx.lineTo(cx + 5, y + h - 1); ctx.lineTo(cx, y + h + 5); ctx.closePath(); ctx.fill();
    ctx.textBaseline = "middle"; ctx.textAlign = "left";
    let tx = x + 10;
    if (title) { ctx.font = tfont; ctx.fillStyle = "#2f5d46"; ctx.fillText(title, tx, y + h / 2 + 0.5); tx += titleW; }
    ctx.font = font; ctx.fillStyle = warn ? "#6e4a12" : "#2a2520";
    ctx.fillText(text, tx, y + h / 2 + 0.5);
  }

  drawTeamTag(V, p) {
    const ctx = this.ctx, s = p.s;
    const [x, y] = V.P(p.x + 0.2, p.y + 0.2, 0);
    const over = s.budget_usd != null && s.cost_usd >= s.budget_usd;
    const spend = s.cost_usd > 0 || s.budget_usd != null
      ? ` · ${money(s.cost_usd)}${s.budget_usd != null ? " of " + money(s.budget_usd) : ""}` : "";
    const text = `Team ${s.session_id.slice(0, 4)}${spend}${s.stop_requested ? " · stopping" : ""}`;
    const alert = over || s.stop_requested;
    ctx.font = "600 13px \"Iowan Old Style\", \"Palatino Linotype\", Palatino, P052, Georgia, serif";
    const w = ctx.measureText(text).width + 22;
    ctx.save();
    ctx.shadowColor = "rgba(60,45,25,0.15)"; ctx.shadowBlur = 6; ctx.shadowOffsetY = 1;
    ctx.fillStyle = alert ? "#f6e3dc" : "#fbf8f1";
    rrect(ctx, x - 6, y - 12, w, 24, 12); ctx.fill();
    ctx.restore();
    ctx.fillStyle = alert ? "#b5543c" : "#3f8f5a";
    ctx.beginPath(); ctx.arc(x + 3, y, 3.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = alert ? "#8e2f22" : "#2a2520";
    ctx.textAlign = "left"; ctx.textBaseline = "middle";
    ctx.fillText(text, x + 11, y + 0.5);
  }

  drawEmpty() {
    const ctx = this.ctx;
    const lines = this.data ? ["No one at work yet", "Run npx agentreins init in a project, then start Claude Code there."] : ["Opening the office…"];
    const fonts = ["600 15px ui-sans-serif, system-ui, sans-serif", "13px ui-sans-serif, system-ui, sans-serif"];
    const w = Math.max(...lines.map((l, i) => { ctx.font = fonts[i]; return ctx.measureText(l).width; })) + 40;
    const cx = this.cssW / 2, cy = this.cssH * 0.6, h = lines.length * 24 + 20;
    ctx.save(); ctx.shadowColor = "rgba(60,45,25,0.18)"; ctx.shadowBlur = 16; ctx.fillStyle = "#fbf8f1";
    rrect(ctx, cx - w / 2, cy - h / 2, w, h, 12); ctx.fill(); ctx.restore();
    ctx.textAlign = "center"; ctx.textBaseline = "middle";
    lines.forEach((l, i) => { ctx.font = fonts[i]; ctx.fillStyle = i ? "#625a4f" : "#2a2520"; ctx.fillText(l, cx, cy - (lines.length - 1) * 12 + i * 24); });
  }

  hit(e, V, x, y, seated) {
    const [bx, by] = V.P(x, y, 0), U = this.U;
    const top = seated ? 1.75 : 2.0;
    this.hits.push({ key: e.key, x: bx - 0.32 * U, y: by - top * U, w: 0.64 * U, h: top * U });
  }

  hitTest(ev) {
    const r = this.canvas.getBoundingClientRect();
    const x = ev.clientX - r.left, y = ev.clientY - r.top;
    for (let i = this.hits.length - 1; i >= 0; i--) {
      const h = this.hits[i];
      if (x >= h.x && x < h.x + h.w && y >= h.y && y < h.y + h.h) return h.key;
    }
    return null;
  }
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

function sameDest(a, b) {
  return a && b && a.kind === b.kind && Math.abs(a.x - b.x) < 0.001 && Math.abs(a.y - b.y) < 0.001;
}
