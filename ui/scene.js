// Isometric drawing kit for the office: projection, shaded boxes, furniture and people.
// World units are metres: x runs to the right-down, y to the left-down, z is height.
// Everything is drawn in daylight colors; drawNight() darkens the finished picture around its lights.
import { hash } from "./labels.js";

const C30 = Math.cos(Math.PI / 6);
const S30 = 0.5;

export class View {
  constructor(ctx, U, ox, oy) { this.ctx = ctx; this.U = U; this.ox = ox; this.oy = oy; }
  P(x, y, z = 0) { return [this.ox + (x - y) * C30 * this.U, this.oy + (x + y) * S30 * this.U - z * this.U]; }
}

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

function poly(ctx, pts, fill, stroke) {
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 1; ctx.stroke(); }
}

/** A shaded box. Visible faces: top, the +y face (left) and the +x face (right). */
export function box(V, x, y, z, w, d, h, color, { top, left, right, edge } = {}) {
  const P = (a, b, c) => V.P(a, b, c);
  const t = top ?? shade(color, 0.12), l = left ?? color, r = right ?? shade(color, -0.16);
  poly(V.ctx, [P(x, y + d, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x, y + d, z + h)], l, edge);
  poly(V.ctx, [P(x + w, y, z), P(x + w, y + d, z), P(x + w, y + d, z + h), P(x + w, y, z + h)], r, edge);
  poly(V.ctx, [P(x, y, z + h), P(x + w, y, z + h), P(x + w, y + d, z + h), P(x, y + d, z + h)], t, edge);
}

/** A flat shape lying on the floor (or any height z). */
export function floorRect(V, x, y, w, d, fill, z = 0, stroke) {
  poly(V.ctx, [V.P(x, y, z), V.P(x + w, y, z), V.P(x + w, y + d, z), V.P(x, y + d, z)], fill, stroke);
}

export function floorEllipse(V, x, y, rx, fill, stroke, lw = 2) {
  const [sx, sy] = V.P(x, y, 0);
  const ctx = V.ctx;
  ctx.beginPath();
  ctx.ellipse(sx, sy, rx * V.U * C30 * 1.15, rx * V.U * S30 * 1.15, 0, 0, Math.PI * 2);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.stroke(); }
}

/** Part of a ring on the floor, clockwise from the back: share 0.25 is a quarter. */
export function floorArc(V, x, y, rx, share, stroke, lw) {
  const [sx, sy] = V.P(x, y, 0), ctx = V.ctx, from = -Math.PI / 2;
  ctx.beginPath();
  ctx.ellipse(sx, sy, rx * V.U * C30 * 1.15, rx * V.U * S30 * 1.15, 0, from, from + Math.PI * 2 * Math.min(1, share));
  ctx.strokeStyle = stroke; ctx.lineWidth = lw; ctx.lineCap = "butt"; ctx.stroke();
}

function rrect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}
export { rrect };

// ---------- palette ----------

export const COLORS = {
  floor: "#ece3d3", floorLine: "#e1d6c2", wallL: "#f1f1e8", wallR: "#e1e4d9", wallTop: "#fbfbf5", trim: "#b9bba8",
  wood: "#d2ab7c", woodDark: "#ad8558", metal: "#3f3a34", chair: "#3d3a36", glass: "rgba(196,218,200,0.22)",
  glassEdge: "rgba(110,130,112,0.55)", rug: "#c9d6c3", rugEdge: "#a9bba3", lounge: "#d4bd98", loungeLine: "#c6ad86",
  plant: "#3b7a4c", plantLight: "#62a06b", pot: "#e9e2d4", terracotta: "#b8643f", sofa: "#5e7360", sofaLight: "#71876f",
  ink: "#2a2520", running: "#3f8f5a", waiting: "#c8902e", stopped: "#b5543c", idle: "#a39a8b", done: "#557a8c",
};

export const SKINS = ["#f3cfb1", "#e8b894", "#d39a72", "#b57a52", "#8d5a3b", "#64402a"];
export const HAIRS = ["#1d1a18", "#3a2a1f", "#5e3d24", "#8a5a33", "#c99a5b", "#e2c58b", "#9b9b9b", "#a2402f", "#2f3e57", "#6b4f7a"];
export const SHIRTS = ["#557a8c", "#2f5d46", "#c08a3a", "#b0503a", "#6f8150", "#7d6a92", "#cdb68a", "#3e4a5c", "#a8644c", "#7d9a8c", "#efe6d4", "#2a2520"];
export const STYLES = ["short", "long", "bun", "cap"];
const PANTS = ["#3e4a5c", "#2e2b27", "#5a5246", "#3f3a36", "#2f3f4a", "#4a5240"];
const CAPS = ["#b0503a", "#2f5d46", "#c08a3a", "#3e4a5c", "#2a2520"];

/** The look picked from an id, before any wardrobe choices: indexes into the lists above. */
export function baseLook(id, isLead) {
  const h = hash(id);
  return {
    skin: h % SKINS.length,
    hair: (h >>> 4) % HAIRS.length,
    shirt: isLead ? -1 : (h >>> 8) % SHIRTS.length,
    style: isLead ? 0 : (h >>> 16) % STYLES.length,
  };
}

/** A stable look for an agent. `wardrobe` (indexes) overrides parts, e.g. a uniform for a role. */
export function lookFor(id, isLead, wardrobe = null) {
  const h = hash(id);
  const b = { ...baseLook(id, isLead), ...(wardrobe ?? {}) };
  return {
    skin: SKINS[b.skin % SKINS.length],
    hair: HAIRS[b.hair % HAIRS.length],
    shirt: b.shirt < 0 ? "#2e3a33" : SHIRTS[b.shirt % SHIRTS.length],
    pants: isLead ? "#1f2937" : PANTS[(h >>> 12) % PANTS.length],
    style: STYLES[b.style % STYLES.length],
    cap: CAPS[(h >>> 20) % CAPS.length],
    lead: isLead,
  };
}

const GREY = { skin: "#b9b9b9", hair: "#8a8a8a", shirt: "#c7c7c7", pants: "#9a9a9a", cap: "#9a9a9a" };

// ---------- people ----------

/**
 * Draw a person standing at world point (x, y).
 * pose: "stand" | "walk" | "ask" (hand up) | "sit" (at a desk, seen from behind) | "lounge" (on a sofa, facing us).
 * facing: "toward" (we see the face) | "away".
 */
export function drawPerson(V, x, y, look, { pose = "stand", facing = "toward", step = 0, grey = false, handUp = false } = {}) {
  const ctx = V.ctx, U = V.U;
  const L = grey ? { ...look, ...GREY } : look;
  const [bx, by] = V.P(x, y, 0);
  const seated = pose === "sit" || pose === "lounge";
  // seated: hips rest on the seat (0.42 m) instead of on 0.86 m of legs
  const lift = seated ? 0.42 - 0.86 : 0;
  const Z = (z) => by - (z + lift) * U;
  const X = (dx) => bx + dx * U;
  const skinShade = shade(L.skin, -0.12);
  const shirtShade = shade(L.shirt, -0.18);

  if (!seated) {
    // soft shadow
    ctx.beginPath();
    ctx.ellipse(bx, by, 0.3 * U, 0.14 * U, 0, 0, Math.PI * 2);
    ctx.fillStyle = "rgba(20,24,32,0.16)";
    ctx.fill();
  }

  // legs
  if (pose === "lounge") {
    // seated on a sofa: short thighs over the cushion, shins down in front of it
    const hipY = by - 0.42 * U;
    for (const s of [-1, 1]) {
      ctx.fillStyle = s < 0 ? L.pants : shade(L.pants, -0.12);
      rrect(ctx, X(s * 0.08 - 0.07) - 0.04 * U, hipY - 0.02 * U, 0.14 * U, 0.16 * U, 0.06 * U); ctx.fill();
      rrect(ctx, X(s * 0.08 - 0.06) - 0.08 * U, hipY + 0.1 * U, 0.12 * U, 0.3 * U, 0.05 * U); ctx.fill();
      ctx.fillStyle = "#2b2824";
      ctx.beginPath(); ctx.ellipse(X(s * 0.08) - 0.07 * U, hipY + 0.41 * U, 0.08 * U, 0.04 * U, 0, 0, Math.PI * 2); ctx.fill();
    }
  } else if (!seated) {
    const swing = pose === "walk" ? Math.sin(step * 9) : 0;
    for (const s of [-1, 1]) {
      const lift2 = pose === "walk" ? Math.max(0, swing * s) * 0.06 : 0;
      const shift = pose === "walk" ? swing * s * 0.04 : 0;
      ctx.fillStyle = s < 0 ? L.pants : shade(L.pants, -0.12);
      rrect(ctx, X(s * 0.075 - 0.062 + shift), Z(0.88), 0.124 * U, (0.84 - lift2) * U, 0.05 * U); ctx.fill();
      ctx.fillStyle = "#26262a";
      ctx.beginPath(); ctx.ellipse(X(s * 0.075 + shift + 0.01), Z(0.03 + lift2), 0.085 * U, 0.042 * U, 0, 0, Math.PI * 2); ctx.fill();
    }
  }

  const armSwing = pose === "walk" ? Math.sin(step * 9) * 0.05 : 0;
  const drawArm = (side, behind) => {
    if (side > 0 && (handUp || pose === "ask")) return;
    if ((facing === "away") !== behind) return;
    const ax = side < 0 ? -0.29 : 0.19;
    ctx.fillStyle = side < 0 ? L.shirt : shirtShade;
    const len = pose === "sit" ? 0.36 : 0.48;
    rrect(ctx, X(ax), Z(1.37) + armSwing * side * U, 0.1 * U, len * U, 0.05 * U); ctx.fill();
    ctx.fillStyle = L.skin;
    ctx.beginPath(); ctx.arc(X(ax + 0.05), Z(1.37) + (len + 0.02 + armSwing * side) * U, 0.052 * U, 0, Math.PI * 2); ctx.fill();
  };
  drawArm(-1, true); drawArm(1, true);

  // torso, with a soft outline so people read clearly against the floor
  ctx.fillStyle = L.shirt;
  rrect(ctx, X(-0.21), Z(1.42), 0.42 * U, 0.62 * U, 0.1 * U); ctx.fill();
  ctx.strokeStyle = "rgba(40,30,20,0.28)"; ctx.lineWidth = 1; ctx.stroke();
  ctx.save();
  rrect(ctx, X(-0.21), Z(1.42), 0.42 * U, 0.62 * U, 0.1 * U); ctx.clip();
  ctx.fillStyle = shirtShade; ctx.fillRect(X(0.07), Z(1.42), 0.2 * U, 0.62 * U);
  if (L.lead && facing === "toward") {
    // jacket lapels and tie
    ctx.fillStyle = "#e9edf2"; ctx.beginPath(); ctx.moveTo(X(-0.06), Z(1.42)); ctx.lineTo(X(0.06), Z(1.42)); ctx.lineTo(X(0), Z(1.22)); ctx.fill();
    ctx.fillStyle = grey ? "#999" : "#8e2f22"; ctx.beginPath(); ctx.moveTo(X(-0.022), Z(1.38)); ctx.lineTo(X(0.022), Z(1.38)); ctx.lineTo(X(0.03), Z(1.06)); ctx.lineTo(X(0), Z(1.0)); ctx.lineTo(X(-0.03), Z(1.06)); ctx.fill();
  }
  if (!seated) { ctx.fillStyle = "rgba(0,0,0,0.25)"; ctx.fillRect(X(-0.21), Z(0.86), 0.42 * U, 0.035 * U); }
  ctx.restore();

  drawArm(-1, false); drawArm(1, false);
  if (handUp || pose === "ask") {
    // right arm raised
    ctx.fillStyle = shirtShade;
    rrect(ctx, X(0.17), Z(1.86), 0.1 * U, 0.52 * U, 0.05 * U); ctx.fill();
    ctx.fillStyle = L.skin;
    ctx.beginPath(); ctx.arc(X(0.22), Z(1.9), 0.058 * U, 0, Math.PI * 2); ctx.fill();
  }

  // neck and head
  ctx.fillStyle = skinShade;
  ctx.fillRect(X(-0.05), Z(1.5), 0.1 * U, 0.1 * U);
  const hx = X(0), hy = Z(1.6), r = 0.145 * U;
  if (L.style === "long") {
    ctx.fillStyle = shade(L.hair, -0.1);
    rrect(ctx, hx - r * 1.05, hy - r * 0.3, r * 2.1, r * (facing === "away" ? 2.5 : 2.1), r * 0.6); ctx.fill();
  }
  ctx.fillStyle = L.skin;
  ctx.beginPath(); ctx.arc(hx, hy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "rgba(40,30,20,0.25)"; ctx.lineWidth = 1; ctx.stroke();
  ctx.fillStyle = L.hair;
  if (facing === "away") {
    ctx.beginPath(); ctx.arc(hx, hy - r * 0.04, r * 1.04, Math.PI * 0.92, Math.PI * 2.08); ctx.lineTo(hx + r, hy + r * 0.45); ctx.lineTo(hx - r, hy + r * 0.45); ctx.fill();
  } else {
    ctx.beginPath(); ctx.arc(hx, hy - r * 0.08, r * 1.05, Math.PI * 1.02, Math.PI * 1.98); ctx.quadraticCurveTo(hx + r * 0.4, hy - r * 0.55, hx - r * 0.2, hy - r * 0.35); ctx.quadraticCurveTo(hx - r * 0.7, hy - r * 0.2, hx - r * 1.03, hy - r * 0.05); ctx.fill();
    // eyes
    ctx.fillStyle = "#1f2430";
    ctx.beginPath(); ctx.arc(hx - r * 0.38, hy + r * 0.12, r * 0.11, 0, Math.PI * 2); ctx.arc(hx + r * 0.38, hy + r * 0.12, r * 0.11, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = shade(L.skin, -0.35); ctx.lineWidth = Math.max(1, r * 0.08);
    ctx.beginPath(); ctx.arc(hx, hy + r * 0.38, r * 0.22, Math.PI * 0.2, Math.PI * 0.8); ctx.stroke();
  }
  // a soft highlight on the hair
  if (L.style !== "cap") {
    ctx.strokeStyle = "rgba(255,255,255,0.22)"; ctx.lineWidth = Math.max(1, r * 0.16);
    ctx.beginPath(); ctx.arc(hx, hy - r * 0.05, r * 0.78, Math.PI * 1.15, Math.PI * 1.45); ctx.stroke();
  }
  if (L.style === "bun") {
    ctx.fillStyle = L.hair; ctx.beginPath(); ctx.arc(hx, hy - r * 1.05, r * 0.42, 0, Math.PI * 2); ctx.fill();
  } else if (L.style === "cap") {
    ctx.fillStyle = L.cap;
    ctx.beginPath(); ctx.arc(hx, hy - r * 0.1, r * 1.06, Math.PI, Math.PI * 2); ctx.fill();
    if (facing !== "away") { ctx.beginPath(); ctx.ellipse(hx + r * 0.35, hy - r * 0.1, r * 0.9, r * 0.22, 0, 0, Math.PI * 2); ctx.fill(); }
  }
}

// ---------- furniture ----------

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

export const DESK = { w: 1.4, d: 0.7, h: 0.74 };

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

// ---------- badges ----------

const BADGE = {
  terminal: "#2a2520", read: "#557a8c", write: "#2f5d46", search: "#6f8150", web: "#4f7f8f", delegate: "#b7802a",
  plan: "#a7772a", tool: "#625a4f", think: "#8a8172", wait: "#c8902e", stop: "#b5543c", coffee: "#7a4a2a", sleep: "#625a4f",
};

/** A small round badge with a vector icon, shown above a person's head. */
export function drawBadge(ctx, kind, cx, cy, r) {
  ctx.fillStyle = BADGE[kind] ?? "#475569";
  ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#fff"; ctx.fillStyle = "#fff"; ctx.lineWidth = Math.max(1.2, r * 0.17); ctx.lineCap = "round"; ctx.lineJoin = "round";
  const s = r * 0.5;
  ctx.beginPath();
  switch (kind) {
    case "terminal": ctx.moveTo(cx - s, cy - s * 0.6); ctx.lineTo(cx - s * 0.2, cy); ctx.lineTo(cx - s, cy + s * 0.6); ctx.moveTo(cx, cy + s * 0.6); ctx.lineTo(cx + s, cy + s * 0.6); ctx.stroke(); break;
    case "read": case "plan": ctx.moveTo(cx - s * 0.7, cy - s * 0.5); ctx.lineTo(cx + s * 0.7, cy - s * 0.5); ctx.moveTo(cx - s * 0.7, cy); ctx.lineTo(cx + s * 0.7, cy); ctx.moveTo(cx - s * 0.7, cy + s * 0.5); ctx.lineTo(cx + s * 0.3, cy + s * 0.5); ctx.stroke(); break;
    case "write": ctx.moveTo(cx - s * 0.7, cy + s * 0.7); ctx.lineTo(cx + s * 0.6, cy - s * 0.6); ctx.moveTo(cx - s * 0.7, cy + s * 0.7); ctx.lineTo(cx - s * 0.75, cy + s * 0.25); ctx.stroke(); break;
    case "search": ctx.arc(cx - s * 0.15, cy - s * 0.15, s * 0.55, 0, Math.PI * 2); ctx.moveTo(cx + s * 0.25, cy + s * 0.25); ctx.lineTo(cx + s * 0.8, cy + s * 0.8); ctx.stroke(); break;
    case "web": ctx.arc(cx, cy, s * 0.85, 0, Math.PI * 2); ctx.moveTo(cx - s * 0.85, cy); ctx.lineTo(cx + s * 0.85, cy); ctx.moveTo(cx, cy - s * 0.85); ctx.quadraticCurveTo(cx + s * 0.6, cy, cx, cy + s * 0.85); ctx.quadraticCurveTo(cx - s * 0.6, cy, cx, cy - s * 0.85); ctx.stroke(); break;
    case "delegate": ctx.moveTo(cx - s * 0.8, cy); ctx.lineTo(cx + s * 0.7, cy); ctx.moveTo(cx + s * 0.2, cy - s * 0.5); ctx.lineTo(cx + s * 0.75, cy); ctx.lineTo(cx + s * 0.2, cy + s * 0.5); ctx.stroke(); break;
    case "wait": ctx.moveTo(cx, cy - s * 0.75); ctx.lineTo(cx, cy + s * 0.15); ctx.stroke(); ctx.beginPath(); ctx.arc(cx, cy + s * 0.65, r * 0.1, 0, Math.PI * 2); ctx.fill(); break;
    case "stop": ctx.moveTo(cx - s * 0.6, cy - s * 0.6); ctx.lineTo(cx + s * 0.6, cy + s * 0.6); ctx.moveTo(cx + s * 0.6, cy - s * 0.6); ctx.lineTo(cx - s * 0.6, cy + s * 0.6); ctx.stroke(); break;
    case "coffee": ctx.moveTo(cx - s * 0.6, cy - s * 0.3); ctx.lineTo(cx - s * 0.5, cy + s * 0.7); ctx.lineTo(cx + s * 0.4, cy + s * 0.7); ctx.lineTo(cx + s * 0.5, cy - s * 0.3); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + s * 0.6, cy + s * 0.15, s * 0.25, -Math.PI / 2, Math.PI / 2); ctx.stroke(); break;
    case "sleep": ctx.moveTo(cx - s * 0.5, cy - s * 0.5); ctx.lineTo(cx + s * 0.5, cy - s * 0.5); ctx.lineTo(cx - s * 0.5, cy + s * 0.5); ctx.lineTo(cx + s * 0.5, cy + s * 0.5); ctx.stroke(); break;
    default: for (const dx of [-0.6, 0, 0.6]) { ctx.moveTo(cx + dx * s + 1, cy); ctx.arc(cx + dx * s, cy, r * 0.1, 0, Math.PI * 2); } ctx.fill();
  }
  ctx.lineCap = "butt";
}

// ---------- materials and details ----------

/** A soft shadow on the floor under furniture. */
export function softShadow(V, x, y, w, d, strength = 0.22) {
  const ctx = V.ctx;
  ctx.save();
  ctx.shadowColor = `rgba(60,42,22,${strength})`;
  ctx.shadowBlur = Math.max(4, V.U * 0.35);
  poly(ctx, [V.P(x, y, 0), V.P(x + w, y, 0), V.P(x + w, y + d, 0), V.P(x, y + d, 0)], `rgba(60,42,22,${strength * 0.35})`);
  ctx.restore();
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

/** Lettering painted on the floor, running along x. `size` and `maxW` are in metres. */
export function floorText(V, text, x, y, { size = 0.34, maxW = 6, color = "#2c4636", font = "600", family = "serif", align = "left" } = {}) {
  const ctx = V.ctx, U = V.U, [sx, sy] = V.P(x, y, 0);
  ctx.save();
  ctx.transform(C30, S30, -C30, S30, sx, sy);
  ctx.font = `${font} ${size * U}px ${family}`;
  let t = text;
  if (ctx.measureText(t).width > maxW * U) {
    while (t.length > 1 && ctx.measureText(t + "\u2026").width > maxW * U) t = t.slice(0, -1);
    t = t.trimEnd() + "\u2026";
  }
  ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = "alphabetic";
  ctx.fillText(t, 0, 0);
  ctx.restore();
}

/** A cord along the floor through `pts` (world points), with rounded corners. */
export function drawCord(V, pts, color, width, { dash = null, offset = 0 } = {}) {
  const ctx = V.ctx, p = pts.map(([x, y]) => V.P(x, y, 0)), r = V.U * 0.22;
  ctx.save();
  ctx.beginPath(); ctx.moveTo(...p[0]);
  for (let i = 1; i < p.length - 1; i++) {
    const near = Math.min(r, Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]) / 2, Math.hypot(p[i + 1][0] - p[i][0], p[i + 1][1] - p[i][1]) / 2);
    ctx.arcTo(...p[i], ...p[i + 1], near);
  }
  ctx.lineTo(...p[p.length - 1]);
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.lineCap = "round"; ctx.lineJoin = "round";
  if (dash) { ctx.setLineDash(dash); ctx.lineDashOffset = offset; }
  ctx.stroke();
  ctx.restore();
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
