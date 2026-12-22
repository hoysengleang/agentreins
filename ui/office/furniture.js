// Everything that stands on the floor: desks and their screens, chairs, the lounge, plants, lamps.
import { shade, poly, box, COLORS } from "./shapes.js";

/** Screen content on a monitor: draws on the +y face of a thin panel. */
function screenFace(V, x, y, z, w, h, kind, t) {
  const ctx = V.ctx;
  const face = (x0, z0, x1, z1) => [V.P(x0, y, z0), V.P(x1, y, z0), V.P(x1, y, z1), V.P(x0, y, z1)];
  const bg = { terminal: "#1b1f1a", write: "#fbf8f1", read: "#fbf8f1", plan: "#fbf1dc", search: "#eef2e6", web: "#e3eef0", delegate: "#26302a", think: "#26302a", wait: "#c8902e", stop: "#b5543c", saver: "#1c2420", off: "#171a17", tool: "#26302a" }[kind] ?? "#11151c";
  poly(ctx, face(x, z, x + w, z + h), bg);
  const line = (fx0, fx1, fz, col, lw = 1.5) => {
    const a = V.P(x + w * fx0, y, z + h * fz), b = V.P(x + w * fx1, y, z + h * fz);
    ctx.strokeStyle = col; ctx.lineWidth = lw; ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
  };
  const blink = Math.floor(t * 2) % 2 === 0;
  if (kind === "terminal") {
    const s = Math.floor(t * 5);
    for (let i = 0; i < 4; i++) line(0.08, 0.2 + (((i + s) * 37) % 60) / 100, 0.8 - i * 0.18, "#9fd39a");
  } else if (kind === "write" || kind === "read" || kind === "plan") {
    const n = kind === "write" ? 2 + (Math.floor(t * 3) % 3) : 4;
    for (let i = 0; i < n; i++) line(0.1, 0.55 + ((i * 23) % 35) / 100, 0.8 - i * 0.17, kind === "plan" ? "#b7802a" : "#a39a8b");
  } else if (kind === "search") {
    line(0.08, 0.92, 0.82, "#6f8150", 2);
    for (let i = 0; i < 3; i++) line(0.1, 0.5 + i * 0.1, 0.55 - i * 0.18, i === Math.floor(t * 2) % 3 ? "#c8902e" : "#b9c4a3");
  } else if (kind === "web") {
    line(0.0, 1.0, 0.9, "#94a3b8", 2);
    line(0.1, 0.45, 0.6, "#557a8c", 3);
    line(0.1, 0.8, 0.35, "#9fc0cc");
  } else if (kind === "delegate") {
    for (let i = 0; i < 3; i++) line(0.15 + i * 0.27, 0.3 + i * 0.27, 0.5, ["#c8902e", "#62a06b", "#8fb1c2"][i], 3);
  } else if (kind === "think" || kind === "tool") {
    if (blink) line(0.1, 0.2, 0.3, "#e2e8f0", 2);
  } else if (kind === "wait") {
    line(0.46, 0.54, 0.7, "#1f2430", 3); line(0.48, 0.52, 0.3, "#1f2430", 3);
  } else if (kind === "stop") {
    line(0.25, 0.75, 0.5, "#fff", 3);
  } else if (kind === "saver") {
    const p = (t * 0.2) % 1;
    line(p * 0.8, p * 0.8 + 0.08, 0.3 + 0.4 * Math.abs(Math.sin(t)), "#60a5fa", 2);
  }
}

const DESK = { w: 1.4, d: 0.7, h: 0.74 };

/** A desk on legs with a monitor that shows what its owner is doing. */
export function drawDesk(V, x, y, { w = DESK.w, d = DESK.d, lead = false, screen = "off", t = 0 } = {}) {
  const h = DESK.h;
  const legC = COLORS.metal;
  for (const [lx, ly] of [[0.04, 0.04], [w - 0.08, 0.04], [0.04, d - 0.08], [w - 0.08, d - 0.08]]) box(V, x + lx, y + ly, 0, 0.04, 0.04, h - 0.03, legC);
  if (lead) box(V, x + w - 0.55, y + 0.08, 0, 0.48, d - 0.16, h - 0.05, "#8b6f55"); // drawers
  box(V, x, y, h - 0.03, w, d, 0.04, lead ? "#a97c56" : COLORS.wood, { top: lead ? "#b98b63" : "#e2c29e" });
  // monitor(s) on the far edge, screens facing the chair
  const mons = lead ? [x + 0.18, x + w * 0.52] : [x + w * 0.22];
  mons.forEach((mx, i) => {
    const mw = lead ? 0.6 : 0.74;
    box(V, mx + mw / 2 - 0.04, y + 0.16, h, 0.08, 0.06, 0.12, "#2b3038");
    box(V, mx, y + 0.12, h + 0.1, mw, 0.04, 0.42, "#20242b");
    screenFace(V, mx + 0.025, y + 0.16, h + 0.125, mw - 0.05, 0.37, i === 0 ? screen : screen === "off" ? "off" : "saver", t + i);
  });
  // keyboard, mug
  box(V, x + w * 0.34, y + d - 0.28, h + 0.01, 0.42, 0.14, 0.015, "#d9dde3");
  if (!lead) box(V, x + w - 0.2, y + d - 0.3, h + 0.01, 0.08, 0.08, 0.1, "#f8fafc", { top: "#7c4a2a" });
  if (lead) box(V, x + w / 2 - 0.25, y + d - 0.02, h - 0.12, 0.5, 0.03, 0.08, "#c9a44c", { left: "#d4b158" }); // nameplate
}

export function drawChairSeat(V, x, y, color = COLORS.chair) {
  box(V, x - 0.03, y - 0.03, 0.05, 0.06, 0.06, 0.38, COLORS.metal);
  box(V, x - 0.22, y - 0.2, 0.42, 0.44, 0.42, 0.07, color);
}

export function drawChairBack(V, x, y, color = COLORS.chair) {
  box(V, x - 0.2, y + 0.2, 0.5, 0.4, 0.06, 0.5, shade(color, 0.08));
}

export function drawPlant(V, x, y, size = 1) {
  box(V, x - 0.18 * size, y - 0.18 * size, 0, 0.36 * size, 0.36 * size, 0.38 * size, COLORS.pot);
  const ctx = V.ctx;
  const [px, py] = V.P(x, y, 0.38 * size);
  const U = V.U * size;
  const leaves = [[-0.18, -0.25, 0.2, COLORS.plant], [0.18, -0.3, 0.2, COLORS.plant], [0, -0.48, 0.22, COLORS.plantLight], [-0.12, -0.62, 0.17, COLORS.plantLight], [0.14, -0.58, 0.16, COLORS.plant], [0, -0.75, 0.13, COLORS.plantLight]];
  for (const [dx, dy, r, c] of leaves) { ctx.fillStyle = c; ctx.beginPath(); ctx.ellipse(px + dx * U, py + dy * U, r * U, r * U * 0.8, dx, 0, Math.PI * 2); ctx.fill(); }
}

export function drawSofa(V, x, y, w) {
  box(V, x, y, 0, w, 0.85, 0.4, COLORS.sofa);
  box(V, x, y, 0.4, w, 0.24, 0.48, COLORS.sofaLight);
  box(V, x - 0.18, y, 0, 0.18, 0.85, 0.62, COLORS.sofa);
  box(V, x + w, y, 0, 0.18, 0.85, 0.62, COLORS.sofa);
  for (let i = 0; i < Math.round(w / 0.8); i++) box(V, x + 0.06 + i * 0.8, y + 0.24, 0.4, 0.72, 0.58, 0.06, "#93a68c");
}

export function drawCoffeeTable(V, x, y, w) {
  box(V, x, y, 0, w, 0.55, 0.36, "#8b6f55", { top: "#c8a27a" });
  box(V, x + 0.2, y + 0.15, 0.36, 0.1, 0.1, 0.1, "#f8fafc", { top: "#5b3a22" });
  box(V, x + 0.55, y + 0.2, 0.36, 0.3, 0.22, 0.03, "#93c5fd");
}

export function drawCoffeeMachine(V, x, y, t) {
  box(V, x, y, 0, 0.7, 0.6, 0.9, "#cbd2da"); // counter
  box(V, x + 0.12, y + 0.08, 0.9, 0.42, 0.38, 0.5, "#2b3038");
  const [lx, ly] = V.P(x + 0.5, y + 0.46, 1.28);
  V.ctx.fillStyle = Math.floor(t) % 2 ? "#22c55e" : "#16a34a";
  V.ctx.beginPath(); V.ctx.arc(lx, ly, 0.035 * V.U, 0, Math.PI * 2); V.ctx.fill();
}

/** A tall bookshelf standing against the left (x = 0) wall. */
export function drawBookshelf(V, y, w = 1.6) {
  const x = 0.05, d = 0.38, h = 2.0;
  box(V, x, y, 0, d, w, h, "#8a6a4a", { top: "#9c7a57", left: "#7a5c3e", right: "#6b5036" });
  const spines = ["#2f5d46", "#b0503a", "#c08a3a", "#557a8c", "#e8dcc2", "#6f8150", "#3e4a5c", "#a8644c", "#7d6a92", "#cdb68a"];
  for (let s = 0; s < 4; s++) {
    const z0 = 0.12 + s * 0.47;
    // shelf board
    poly(V.ctx, [V.P(x + d, y + 0.04, z0), V.P(x + d, y + w - 0.04, z0), V.P(x + d, y + w - 0.04, z0 + 0.03), V.P(x + d, y + 0.04, z0 + 0.03)], "#6b5036");
    let yy = y + 0.07, i = s * 3;
    while (yy < y + w - 0.12) {
      const bw = 0.05 + ((i * 37) % 5) * 0.012, bh = 0.26 + ((i * 53) % 7) * 0.018;
      if ((i * 13) % 11 === 0) { yy += 0.1; i++; continue; } // a gap now and then
      poly(V.ctx, [V.P(x + d, yy, z0 + 0.03), V.P(x + d, yy + bw, z0 + 0.03), V.P(x + d, yy + bw, z0 + 0.03 + bh), V.P(x + d, yy, z0 + 0.03 + bh)], spines[i % spines.length]);
      yy += bw + 0.008; i++;
    }
  }
}

/** A floor lamp with a warm glow. */
export function drawFloorLamp(V, x, y, on = true) {
  const ctx = V.ctx;
  box(V, x - 0.12, y - 0.12, 0, 0.24, 0.24, 0.03, "#3f3a34");
  box(V, x - 0.015, y - 0.015, 0.03, 0.03, 0.03, 1.45, "#3f3a34");
  const [sx, sy] = V.P(x, y, 1.62), U = V.U;
  if (on) {
    const g = ctx.createRadialGradient(sx, sy, 0, sx, sy, U * 1.3);
    g.addColorStop(0, "rgba(255,214,150,0.45)"); g.addColorStop(1, "rgba(255,214,150,0)");
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(sx, sy, U * 1.3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.fillStyle = "#efe3c8";
  ctx.beginPath(); ctx.moveTo(sx - U * 0.16, sy + U * 0.1); ctx.lineTo(sx + U * 0.16, sy + U * 0.1); ctx.lineTo(sx + U * 0.11, sy - U * 0.14); ctx.lineTo(sx - U * 0.11, sy - U * 0.14); ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "rgba(120,96,64,0.4)"; ctx.lineWidth = 1; ctx.stroke();
}

/** Small things on a desk, picked by a seed so each desk looks lived-in but stays the same. */
export function drawDeskProps(V, x, y, w, d, seed) {
  const h = DESK.h + 0.01, ctx = V.ctx;
  const kind = seed % 4;
  if (kind === 0) {
    // desk lamp
    box(V, x + w - 0.32, y + 0.12, h, 0.12, 0.12, 0.02, "#2f3a33");
    const a = V.P(x + w - 0.26, y + 0.18, h + 0.02), b = V.P(x + w - 0.3, y + 0.22, h + 0.4), c = V.P(x + w - 0.42, y + 0.3, h + 0.36);
    ctx.strokeStyle = "#2f3a33"; ctx.lineWidth = Math.max(1.5, V.U * 0.03); ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.lineTo(...c); ctx.stroke(); ctx.lineCap = "butt";
    ctx.fillStyle = "#2f5d46"; ctx.beginPath(); ctx.ellipse(c[0], c[1] + V.U * 0.03, V.U * 0.09, V.U * 0.05, 0.3, 0, Math.PI * 2); ctx.fill();
  } else if (kind === 1) {
    // a stack of books
    const cols = ["#b0503a", "#e8dcc2", "#557a8c"];
    cols.forEach((c, i) => box(V, x + w - 0.36 + i * 0.01, y + 0.14, h + i * 0.045, 0.26, 0.18, 0.045, c));
  } else if (kind === 2) {
    // a small succulent
    box(V, x + w - 0.26, y + 0.14, h, 0.12, 0.12, 0.1, "#e9e2d4");
    const [px, py] = V.P(x + w - 0.2, y + 0.2, h + 0.1);
    for (const [dx, dy, r] of [[-0.05, -0.03, 0.06], [0.05, -0.04, 0.055], [0, -0.09, 0.06]]) {
      ctx.fillStyle = "#5f9a68"; ctx.beginPath(); ctx.ellipse(px + dx * V.U, py + dy * V.U, r * V.U, r * V.U * 0.75, 0, 0, Math.PI * 2); ctx.fill();
    }
  } else {
    // a notebook and pen
    box(V, x + w - 0.42, y + 0.16, h, 0.22, 0.16, 0.015, "#2f5d46", { top: "#3d7058" });
    const a = V.P(x + w - 0.38, y + 0.2, h + 0.02), b = V.P(x + w - 0.24, y + 0.26, h + 0.02);
    ctx.strokeStyle = "#c08a3a"; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(...a); ctx.lineTo(...b); ctx.stroke();
  }
}
