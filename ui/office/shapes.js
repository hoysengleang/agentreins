// The drawing kit's basics: projection, shaded boxes, floor shapes, lettering and colors.
// World units are metres: x runs to the right-down, y to the left-down, z is height.
// Everything is drawn in daylight colors; drawNight() in room.js darkens the finished picture around its lights.

export const C30 = Math.cos(Math.PI / 6);
export const S30 = 0.5;

export class View {
  constructor(ctx, U, ox, oy) { this.ctx = ctx; this.U = U; this.ox = ox; this.oy = oy; }
  P(x, y, z = 0) { return [this.ox + (x - y) * C30 * this.U, this.oy + (x + y) * S30 * this.U - z * this.U]; }
}

export function shade(hex, f) {
  const n = parseInt(hex.slice(1), 16);
  const ch = (v) => Math.max(0, Math.min(255, Math.round(f >= 0 ? v + (255 - v) * f : v * (1 + f))));
  return `rgb(${ch((n >> 16) & 255)},${ch((n >> 8) & 255)},${ch(n & 255)})`;
}

export function poly(ctx, pts, fill, stroke) {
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

export function rrect(ctx, x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

export const COLORS = {
  floor: "#ece3d3", floorLine: "#e1d6c2", wallL: "#f1f1e8", wallR: "#e1e4d9", wallTop: "#fbfbf5", trim: "#b9bba8",
  wood: "#d2ab7c", woodDark: "#ad8558", metal: "#3f3a34", chair: "#3d3a36", glass: "rgba(196,218,200,0.22)",
  glassEdge: "rgba(110,130,112,0.55)", rug: "#c9d6c3", rugEdge: "#a9bba3", lounge: "#d4bd98", loungeLine: "#c6ad86",
  plant: "#3b7a4c", plantLight: "#62a06b", pot: "#e9e2d4", terracotta: "#b8643f", sofa: "#5e7360", sofaLight: "#71876f",
  ink: "#2a2520", running: "#3f8f5a", waiting: "#c8902e", stopped: "#b5543c", idle: "#a39a8b", done: "#557a8c",
};

/** A soft shadow on the floor under furniture. */
export function softShadow(V, x, y, w, d, strength = 0.22) {
  const ctx = V.ctx;
  ctx.save();
  ctx.shadowColor = `rgba(60,42,22,${strength})`;
  ctx.shadowBlur = Math.max(4, V.U * 0.35);
  poly(ctx, [V.P(x, y, 0), V.P(x + w, y, 0), V.P(x + w, y + d, 0), V.P(x, y + d, 0)], `rgba(60,42,22,${strength * 0.35})`);
  ctx.restore();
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
