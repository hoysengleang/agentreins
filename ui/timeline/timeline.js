// The timeline under the office: a lane per agent, and the playhead you drag to replay.
import { h, render } from "../lib/dom.js";
import { STATUS, clock, lasted, roleName } from "../lib/labels.js";

const LANE = 20, TEAM_GAP = 9, BAR = 11;
const GROUPS = { run: "Running commands", read: "Reading and searching", edit: "Editing files", other: "Other tools", think: "Thinking", wait: "Waiting for you" };
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

export class Timeline {
  /** `els` are the page's timeline elements; `onSeek(ts)` moves the playhead, `onPick(key)` selects an agent. */
  constructor(els, { onSeek, onPick, onHover }) {
    Object.assign(this, { els, onSeek, onPick, onHover, lanes: [], rows: [], t0: 0, t1: 1, at: null, selected: null, hover: null });
    const { plot, tip, range } = els;
    let dragging = false;
    const seek = (e) => this.onSeek(this.timeAt(e));
    plot.addEventListener("pointerdown", (e) => {
      if (e.button) return;
      dragging = true; plot.setPointerCapture(e.pointerId);
      seek(e);
      const lane = this.laneAt(e);
      if (lane) this.onPick(lane.key);
    });
    plot.addEventListener("pointermove", (e) => { if (dragging) seek(e); this.showTip(e); });
    for (const type of ["pointerup", "pointercancel"]) plot.addEventListener(type, () => { dragging = false; });
    plot.addEventListener("pointerleave", () => { tip.hidden = true; this.onHover(null); if (this.hover) { this.hover = null; this.draw(); } });
    plot.addEventListener("contextrestored", () => this.draw()); // the graphics card restarted: the plot came back empty
    // the same playhead for the keyboard: a plain slider over the axis
    range.addEventListener("input", () => this.onSeek(Number(range.value)));
    new ResizeObserver(() => this.draw()).observe(els.plotBox);
  }

  timeAt(e) { const r = this.els.plotBox.getBoundingClientRect(); return this.t0 + Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)) * (this.t1 - this.t0); }
  laneAt(e) { const y = e.clientY - this.els.plotBox.getBoundingClientRect().top; return this.rows.find((r) => y >= r.y && y < r.y + LANE)?.lane; }

  /** `at` is the playhead's time while replaying, or null when live. */
  set({ lanes, t0, t1, at, selected, names, titles }) {
    this.t0 = t0; this.t1 = t1; this.at = at; this.selected = selected; this.names = names;
    this.lanes = lanes.filter((l) => l.to >= t0 && l.from <= t1);
    this.rows = [];
    let y = 4, team = null;
    for (const lane of this.lanes) {
      if (team !== null && lane.session_id !== team) y += TEAM_GAP;
      this.rows.push({ lane, y, first: lane.session_id !== team });
      team = lane.session_id;
      y += LANE;
    }
    this.height = Math.max(y + 4, 40);
    const { labels, empty, plotBox, axis, range, head } = this.els;
    labels.style.height = plotBox.style.height = this.height + "px";
    render(labels, this.rows.map(({ lane, y: top, first }) => h("button", {
      class: "lane" + (lane.agent_id === "main" ? " lead" : ""), "data-key": lane.key, "data-act": "pick", "data-agent": lane.key, style: `top:${top}px`,
      "aria-pressed": String(lane.key === selected), title: first ? titles.get(lane.session_id) : null,
    }, h("b", {}, roleName(lane)), h("span", {}, lane.agent_id === "main" ? titles.get(lane.session_id) : names.get(lane.key) ?? ""))));
    empty.hidden = this.rows.length > 0;

    // the scrollbar narrows the plot, so the axis and playhead take their right edge from it
    const box = plotBox.closest(".tl");
    box.style.setProperty("--end", Math.max(0, box.getBoundingClientRect().right - plotBox.getBoundingClientRect().right) + "px");
    const ticks = tickTimes(t0, t1, plotBox.clientWidth);
    render(axis, ticks.times.map((t) => h("span", { style: `left:${this.pct(t)}%` }, label(t, ticks.step))));
    const now = at ?? t1;
    range.min = Math.floor(t0); range.max = Math.ceil(t1); range.value = now;
    range.setAttribute("aria-valuetext", at == null ? "Live" : clock(at));
    head.style.left = this.pct(now) + "%";
    head.classList.toggle("replay", at != null);
    this.ticks = ticks.times;
    this.draw();
  }

  pct(t) { return Math.max(0, Math.min(100, ((t - this.t0) / (this.t1 - this.t0)) * 100)); }

  draw() {
    const { plot, plotBox } = this.els, dpr = window.devicePixelRatio || 1, W = plotBox.clientWidth, H = this.height ?? 40;
    if (!W) return;
    const pw = Math.round(W * dpr), ph = Math.round(H * dpr);
    if (plot.width !== pw || plot.height !== ph) { plot.width = pw; plot.height = ph; plot.style.height = H + "px"; }
    const ctx = plot.getContext("2d"), X = (t) => ((t - this.t0) / (this.t1 - this.t0)) * W;
    const col = { run: css("--run"), read: css("--read"), edit: css("--edit"), other: css("--other"), think: css("--line-2"), wait: css("--amber"), stop: css("--stop"), line: css("--line"), pick: css("--pick"), panel: css("--panel") };
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = col.line;
    for (const t of this.ticks ?? []) ctx.fillRect(Math.round(X(t)), 0, 1, H);
    for (const { lane, y } of this.rows) {
      const mid = y + LANE / 2;
      if (lane.key === this.selected) { ctx.fillStyle = col.pick; ctx.fillRect(0, y, W, LANE); }
      for (const s of lane.segments) {
        if (s.to < this.t0 || s.from > this.t1) continue;
        const x0 = Math.max(0, X(s.from)), x1 = Math.min(W, X(s.to)), w = Math.max(1.5, x1 - x0 - 1), hot = this.hover === s;
        ctx.fillStyle = col[s.group];
        if (s.group === "think") { ctx.fillRect(x0, mid - 1.5, w, 3); continue; }
        ctx.beginPath(); ctx.roundRect(x0, mid - BAR / 2 - (hot ? 1.5 : 0), w, BAR + (hot ? 3 : 0), Math.min(2.5, w / 2)); ctx.fill();
        if (s.group === "wait") { // hatched, so waiting doesn't depend on color alone
          ctx.save(); ctx.clip(); ctx.strokeStyle = col.panel; ctx.lineWidth = 1.6; ctx.beginPath();
          for (let hx = x0 - BAR; hx < x1; hx += 5) { ctx.moveTo(hx, mid + BAR / 2); ctx.lineTo(hx + BAR, mid - BAR / 2); }
          ctx.stroke(); ctx.restore();
        }
      }
      for (const m of lane.marks) {
        if (m.ts < this.t0 || m.ts > this.t1) continue;
        const x = X(m.ts);
        if (m.kind === "error") { ctx.fillStyle = col.stop; ctx.beginPath(); ctx.moveTo(x - 4, y + 1); ctx.lineTo(x + 4, y + 1); ctx.lineTo(x, y + 6); ctx.fill(); continue; }
        if (m.kind === "warn") { // a small sign above the bar
          ctx.fillStyle = col.wait; ctx.strokeStyle = col.panel; ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 5, y + 8.5); ctx.lineTo(x - 5, y + 8.5); ctx.closePath(); ctx.fill(); ctx.stroke(); continue;
        }
        ctx.fillStyle = col.panel; ctx.beginPath(); ctx.arc(x, mid, 7, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = col.stop; ctx.beginPath(); ctx.arc(x, mid, 5.5, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = "#fff"; ctx.fillRect(x - 2, mid - 2, 4, 4);
      }
    }
  }

  showTip(e) {
    const { tip, plotBox } = this.els, lane = this.laneAt(e), t = this.timeAt(e);
    this.onHover(lane?.key ?? null);
    const slack = ((this.t1 - this.t0) / plotBox.clientWidth) * 5; // a few pixels, so thin steps can be hit
    const near = lane?.segments.filter((s) => t >= s.from - slack && t <= s.to + slack).sort((a, b) => Math.abs((a.from + a.to) / 2 - t) - Math.abs((b.from + b.to) / 2 - t)) ?? [];
    const seg = near.find((s) => t >= s.from && t <= s.to && s.group !== "think") ?? near.find((s) => s.group !== "think") ?? near[0] ?? null;
    if (seg !== this.hover) { this.hover = seg; this.draw(); }
    if (!lane) { tip.hidden = true; return; }
    const mark = lane.marks.find((m) => Math.abs(m.ts - t) < slack * 1.5);
    const what = mark ? ({ stop: STATUS.stopped, warn: mark.ev?.reason }[mark.kind] ?? "A step failed") : seg ? GROUPS[seg.group] : "Off work";
    const detail = seg && seg.group !== "think" ? [seg.ev.tool, seg.ev.summary].filter(Boolean).join("  ") : null;
    render(tip, h("b", {}, what), h("span", {}, [roleName(lane), this.names.get(lane.key)].filter(Boolean).join(" ")),
      detail ? h("code", {}, detail) : null,
      h("span", {}, seg ? `${clock(seg.from)}, ${lasted(seg.to - seg.from)}` : clock(t)));
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, e.clientX - r.width / 2)) + "px";
    tip.style.top = Math.max(8, e.clientY - r.height - 16) + "px";
  }
}

function tickTimes(t0, t1, width) {
  const steps = [15, 30, 60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400];
  const step = steps.find((s) => ((t1 - t0) / s) * 90 <= width) ?? 86400 * 7;
  const tz = new Date(t0 * 1000).getTimezoneOffset() * 60, times = [];
  const end = t1 - ((t1 - t0) * 30) / Math.max(width, 1); // leave room for the playhead's handle
  for (let t = Math.ceil((t0 - tz) / step) * step + tz; t < end; t += step) times.push(t);
  return { times, step };
}
function label(t, step) {
  const d = new Date(t * 1000);
  if (step >= 86400) return d.toLocaleDateString([], { month: "short", day: "numeric" });
  return d.toLocaleTimeString([], { hour12: false, hour: "2-digit", minute: "2-digit", ...(step < 60 ? { second: "2-digit" } : {}) });
}
