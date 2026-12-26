// People: how each one looks, how they're drawn, and the badge above their head.
import { hash } from "../lib/labels.js";
import { shade, rrect } from "./shapes.js";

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

const BADGE = {
  terminal: "#2a2520", read: "#557a8c", write: "#2f5d46", search: "#6f8150", web: "#4f7f8f", delegate: "#b7802a",
  plan: "#a7772a", tool: "#625a4f", think: "#8a8172", wait: "#c8902e", stop: "#b5543c", quiet: "#a39a8b", coffee: "#7a4a2a", sleep: "#625a4f",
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
    case "quiet": ctx.arc(cx, cy, s * 0.85, 0, Math.PI * 2); ctx.moveTo(cx, cy - s * 0.5); ctx.lineTo(cx, cy); ctx.lineTo(cx + s * 0.4, cy + s * 0.2); ctx.stroke(); break; // a clock
    case "coffee": ctx.moveTo(cx - s * 0.6, cy - s * 0.3); ctx.lineTo(cx - s * 0.5, cy + s * 0.7); ctx.lineTo(cx + s * 0.4, cy + s * 0.7); ctx.lineTo(cx + s * 0.5, cy - s * 0.3); ctx.closePath(); ctx.stroke(); ctx.beginPath(); ctx.arc(cx + s * 0.6, cy + s * 0.15, s * 0.25, -Math.PI / 2, Math.PI / 2); ctx.stroke(); break;
    case "sleep": ctx.moveTo(cx - s * 0.5, cy - s * 0.5); ctx.lineTo(cx + s * 0.5, cy - s * 0.5); ctx.lineTo(cx - s * 0.5, cy + s * 0.5); ctx.lineTo(cx + s * 0.5, cy + s * 0.5); ctx.stroke(); break;
    default: for (const dx of [-0.6, 0, 0.6]) { ctx.moveTo(cx + dx * s + 1, cy); ctx.arc(cx + dx * s, cy, r * 0.1, 0, Math.PI * 2); } ctx.fill();
  }
  ctx.lineCap = "butt";
}
