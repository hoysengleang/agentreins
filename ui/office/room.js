// The room itself: floor, walls and what hangs on them, windows, and night.
import { hash } from "../lib/labels.js";
import { C30, S30, shade, poly, floorRect } from "./shapes.js";

/** A wall-mounted screen on the back (y = 0) wall: tool calls over the last few minutes, one bar per value (0 to 1). */
export function drawWallTV(V, x, w, bars) {
  const y = 0.02, z = 1.05, h = 0.85;
  poly(V.ctx, [V.P(x - 0.04, y, z - 0.04), V.P(x + w + 0.04, y, z - 0.04), V.P(x + w + 0.04, y, z + h + 0.04), V.P(x - 0.04, y, z + h + 0.04)], "#2b322d");
  poly(V.ctx, [V.P(x, y, z), V.P(x + w, y, z), V.P(x + w, y, z + h), V.P(x, y, z + h)], "#12201a");
  const step = (w - 0.2) / bars.length;
  bars.forEach((v, i) => {
    const bx = x + 0.1 + i * step, bh = 0.03 + v * (h - 0.25);
    poly(V.ctx, [V.P(bx, y, z + 0.1), V.P(bx + step * 0.68, y, z + 0.1), V.P(bx + step * 0.68, y, z + 0.1 + bh), V.P(bx, y, z + 0.1 + bh)], i === bars.length - 1 ? "#f0bf62" : "#7cc79c");
  });
}

/** A round clock on the left (x = 0) wall, showing `date`. */
export function drawWallClock(V, y, z, date) {
  const ctx = V.ctx, U = V.U, [sx, sy] = V.P(0.02, y, z), r = 0.27;
  ctx.save();
  // the wall's own axes: right on the clock face runs towards the back corner (-y), up is up
  ctx.transform(C30 * U, -S30 * U, 0, U, sx, sy);
  ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fillStyle = "#fdfcf6"; ctx.fill();
  ctx.lineWidth = 0.045; ctx.strokeStyle = "#6b4a2e"; ctx.stroke();
  const hand = (turn, len, w, color) => {
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.sin(turn * Math.PI * 2) * len, -Math.cos(turn * Math.PI * 2) * len);
    ctx.lineWidth = w; ctx.strokeStyle = color; ctx.lineCap = "round"; ctx.stroke();
  };
  const m = date.getMinutes() + date.getSeconds() / 60, h = (date.getHours() % 12) + m / 60;
  hand(h / 12, 0.13, 0.035, "#24302a");
  hand(m / 60, 0.2, 0.024, "#24302a");
  hand(date.getSeconds() / 60, 0.21, 0.01, "#b5543c");
  ctx.restore();
}

export function drawWindow(V, x, w, sky) {
  const y = 0.01, z0 = 0.9, z1 = 2.35, ctx = V.ctx;
  const pane = (x0, x1, za, zb, fill) => poly(ctx, [V.P(x0, y, za), V.P(x1, y, za), V.P(x1, y, zb), V.P(x0, y, zb)], fill);
  pane(x - 0.06, x + w + 0.06, z0 - 0.06, z1 + 0.06, "#fbfbf5");
  pane(x, x + w, z0, z1, sky.top);
  // a skyline, the same one every time for this window
  for (let i = 0, bx = x; bx < x + w - 0.01; i++) {
    const h = hash(i + ":" + x.toFixed(1)), bw = Math.min(0.2 + (h % 5) * 0.05, x + w - bx), top = z0 + 0.25 + ((h >>> 4) % 7) * 0.07;
    pane(bx, bx + bw, z0, top, sky.city);
    if (sky.lights) for (let k = 0; k < 4; k++) if ((h >>> (8 + k)) & 1) pane(bx + 0.04, bx + 0.09, z0 + 0.08 + k * 0.12, z0 + 0.13 + k * 0.12, sky.lights);
    bx += bw;
  }
  ctx.strokeStyle = "#fbfbf5"; ctx.lineWidth = Math.max(1.2, V.U * 0.04);
  for (const [p, q] of [[V.P(x + w / 2, y, z0), V.P(x + w / 2, y, z1)], [V.P(x, y, 1.75), V.P(x + w, y, 1.75)]]) { ctx.beginPath(); ctx.moveTo(...p); ctx.lineTo(...q); ctx.stroke(); }
}

/** The view outside. By day it follows the clock; the night office always has a night sky. */
export function skyAt(date, night) {
  if (night) return { top: "#22345c", city: "#152241", lights: "#ffd98a" };
  const h = date.getHours() + date.getMinutes() / 60;
  if (h >= 5 && h < 7.5) return { top: "#d9cdea", city: "#a79dc0" };
  if (h >= 16.5 && h < 19.5) return { top: "#f8cfa4", city: "#c39a92" };
  return { top: "#b5def4", city: "#93b6c9" };
}

/** A framed board on the left (x = 0) wall with the floor's numbers. */
export function drawWallBoard(V, y, w) {
  const x = 0.01, z0 = 1.0, z1 = 1.9;
  poly(V.ctx, [V.P(x, y, z0), V.P(x, y + w, z0), V.P(x, y + w, z1), V.P(x, y, z1)], "#ffffff", "#cbd5e1");
  const notes = ["#fde68a", "#bbf7d0", "#bfdbfe", "#fecaca"];
  notes.forEach((c, i) => {
    const ny = y + 0.15 + i * (w - 0.3) / 4, nz = z0 + 0.2 + (i % 2) * 0.3;
    poly(V.ctx, [V.P(x, ny, nz), V.P(x, ny + 0.28, nz), V.P(x, ny + 0.28, nz + 0.25), V.P(x, ny, nz + 0.25)], c);
  });
}

export function drawDoor(V, y, open) {
  const x = 0.015;
  poly(V.ctx, [V.P(x, y, 0), V.P(x, y + 1, 0), V.P(x, y + 1, 2.1), V.P(x, y, 2.1)], open ? "#3b3f47" : "#9a7553", "#7a5a3e");
  if (!open) {
    const [hx, hy] = V.P(x, y + 0.85, 1.0);
    V.ctx.fillStyle = "#e5e7eb"; V.ctx.beginPath(); V.ctx.arc(hx, hy, 0.04 * V.U, 0, Math.PI * 2); V.ctx.fill();
  }
}

/** Oak planks running along x, with staggered joints and a little grain. */
export function planks(V, x0, y0, w, d, base, line, width = 0.22) {
  const ctx = V.ctx;
  floorRect(V, x0, y0, w, d, base);
  ctx.lineWidth = 1;
  let row = 0;
  for (let y = y0 + width; y < y0 + d - 0.01; y += width, row++) {
    ctx.strokeStyle = line;
    ctx.beginPath(); ctx.moveTo(...V.P(x0, y, 0)); ctx.lineTo(...V.P(x0 + w, y, 0)); ctx.stroke();
    // joints every ~1.6 m, staggered per row
    ctx.strokeStyle = shade(line.startsWith("#") ? line : "#c9b08a", 0.1);
    for (let x = x0 + ((row * 0.53) % 1.6); x < x0 + w; x += 1.6) {
      ctx.beginPath(); ctx.moveTo(...V.P(x, y - width, 0)); ctx.lineTo(...V.P(x, y, 0)); ctx.stroke();
    }
  }
}

/** Sunlight through a window on the back (y = 0) wall, falling across the floor. */
export function sunPool(V, x, w, depth, warm = true) {
  const ctx = V.ctx;
  const a = V.P(x, 0.02, 0), b = V.P(x + w, 0.02, 0), c = V.P(x + w + depth * 0.25, depth, 0), d = V.P(x + depth * 0.25, depth, 0);
  const g = ctx.createLinearGradient(...V.P(x + w / 2, 0, 0), ...V.P(x + w / 2 + depth * 0.25, depth, 0));
  g.addColorStop(0, warm ? "rgba(255,236,190,0.5)" : "rgba(200,215,255,0.25)");
  g.addColorStop(1, "rgba(255,236,190,0)");
  poly(ctx, [a, b, c, d], g);
}

/** Panelled lower walls with a rail, on both back walls. */
export function wainscot(V, Wm, Dm) {
  const ctx = V.ctx, h = 0.9;
  poly(ctx, [V.P(0, 0.005, 0), V.P(Wm, 0.005, 0), V.P(Wm, 0.005, h), V.P(0, 0.005, h)], "rgba(120,96,64,0.07)");
  poly(ctx, [V.P(0.005, 0, 0), V.P(0.005, Dm, 0), V.P(0.005, Dm, h), V.P(0.005, 0, h)], "rgba(120,96,64,0.05)");
  ctx.strokeStyle = "rgba(120,96,64,0.28)"; ctx.lineWidth = 1.5;
  ctx.beginPath(); ctx.moveTo(...V.P(0, 0.005, h)); ctx.lineTo(...V.P(Wm, 0.005, h)); ctx.moveTo(...V.P(0.005, 0, h)); ctx.lineTo(...V.P(0.005, Dm, h)); ctx.stroke();
  ctx.strokeStyle = "rgba(120,96,64,0.12)"; ctx.lineWidth = 1;
  for (let x = 0.8; x < Wm; x += 0.8) { ctx.beginPath(); ctx.moveTo(...V.P(x, 0.005, 0.12)); ctx.lineTo(...V.P(x, 0.005, h - 0.08)); ctx.stroke(); }
  for (let y = 0.8; y < Dm; y += 0.8) { ctx.beginPath(); ctx.moveTo(...V.P(0.005, y, 0.12)); ctx.lineTo(...V.P(0.005, y, h - 0.08)); ctx.stroke(); }
}

/** A framed landscape painting on the left (x = 0) wall. */
export function drawPainting(V, y, w = 1.3) {
  const x = 0.01, z0 = 1.25, z1 = 2.1, ctx = V.ctx;
  const P = (yy, z) => V.P(x, yy, z);
  poly(ctx, [P(y - 0.06, z0 - 0.06), P(y + w + 0.06, z0 - 0.06), P(y + w + 0.06, z1 + 0.06), P(y - 0.06, z1 + 0.06)], "#6b5036");
  poly(ctx, [P(y, z0), P(y + w, z0), P(y + w, z1), P(y, z1)], "#f1dfb8");
  poly(ctx, [P(y, z0 + 0.35), P(y + w, z0 + 0.35), P(y + w, z1), P(y, z1)], "#c9dbe0");
  poly(ctx, [P(y, z0), P(y + w * 0.35, z0 + 0.55), P(y + w * 0.6, z0 + 0.3), P(y + w, z0 + 0.5), P(y + w, z0), ], "#6f8150");
  poly(ctx, [P(y, z0), P(y + w * 0.5, z0 + 0.25), P(y + w, z0 + 0.12), P(y + w, z0)], "#3e6b4c");
  const sun = P(y + w * 0.72, z0 + 0.62);
  ctx.fillStyle = "#f0c27a"; ctx.beginPath(); ctx.arc(sun[0], sun[1], V.U * 0.07, 0, Math.PI * 2); ctx.fill();
}

/** The edge of the floor, so the office reads as a model standing on the page. */
export function drawSlab(V, Wm, Dm, night) {
  const ctx = V.ctx, t = 0.32;
  ctx.save();
  ctx.filter = `blur(${Math.max(4, V.U * 0.4)}px)`;
  poly(ctx, [V.P(0, Dm, -t - 0.5), V.P(Wm, Dm, -t - 0.5), V.P(Wm, 0, -t - 0.5), V.P(0, 0, -t - 0.5)], night ? "rgba(0,0,0,0.55)" : "rgba(24,48,34,0.3)");
  ctx.restore();
  poly(ctx, [V.P(0, Dm, 0), V.P(Wm, Dm, 0), V.P(Wm, Dm, -t), V.P(0, Dm, -t)], "#a27c50");
  poly(ctx, [V.P(Wm, 0, 0), V.P(Wm, Dm, 0), V.P(Wm, Dm, -t), V.P(Wm, 0, -t)], "#86643e");
  poly(ctx, [V.P(0, Dm, 0), V.P(Wm, Dm, 0), V.P(Wm, Dm, -0.05), V.P(0, Dm, -0.05)], "#c9a26f");
  poly(ctx, [V.P(Wm, 0, 0), V.P(Wm, Dm, 0), V.P(Wm, Dm, -0.05), V.P(Wm, 0, -0.05)], "#ab8456");
}

/**
 * Turn the picture drawn so far into night: a dark layer with a soft hole at each light.
 * Lights are { x, y, r, a, tint } in canvas pixels. Only pixels already drawn are touched.
 */
export function drawNight(ctx, layer, w, h, lights) {
  const k = 0.5; // the layer is soft, so half size is plenty
  if (layer.width !== Math.ceil(w * k) || layer.height !== Math.ceil(h * k)) { layer.width = Math.ceil(w * k); layer.height = Math.ceil(h * k); }
  const g = layer.getContext("2d");
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalCompositeOperation = "copy"; g.fillStyle = "rgba(7,17,27,0.7)"; g.fillRect(0, 0, layer.width, layer.height);
  g.globalCompositeOperation = "destination-out";
  const pool = (c, l, stops) => {
    c.save(); c.translate(l.x, l.y); c.scale(1, l.flat ?? 0.62);
    const grad = c.createRadialGradient(0, 0, 0, 0, 0, l.r);
    for (const [at, color] of stops) grad.addColorStop(at, color);
    c.fillStyle = grad; c.beginPath(); c.arc(0, 0, l.r, 0, Math.PI * 2); c.fill(); c.restore();
  };
  g.setTransform(k, 0, 0, k, 0, 0);
  for (const l of lights) pool(g, l, [[0, `rgba(0,0,0,${l.a})`], [0.45, `rgba(0,0,0,${l.a * 0.55})`], [1, "rgba(0,0,0,0)"]]);
  ctx.save();
  ctx.globalCompositeOperation = "source-atop";
  ctx.drawImage(layer, 0, 0, w, h);
  for (const l of lights) if (l.tint) pool(ctx, l, [[0, `rgba(${l.tint},0.2)`], [1, `rgba(${l.tint},0)`]]);
  ctx.restore();
}
