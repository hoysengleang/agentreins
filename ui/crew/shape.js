// Turns soft shapes into triangles. A shape is a function that says how far a point is from its surface: below 0 is
// inside. Shapes made this way melt into each other, which is what makes a jumper look like wool and not like pipes.

/** The smaller of two distances, melted together over `k`. */
export function melt(a, b, k) {
  const h = Math.max(k - Math.abs(a - b), 0) / k;
  return Math.min(a, b) - h * h * k * 0.25;
}
/** Only where both are, with a soft edge. */
export const both = (a, b, k) => -melt(-a, -b, k);
export const mix = (a, b, t) => a + (b - a) * t;
export const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
/** 0 before `a`, 1 after `b`, gently in between. */
export function ease(a, b, v) { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); }

/** An egg around (cx, cy, cz). */
export const egg = (cx, cy, cz, rx, ry, rz) => (x, y, z) => {
  const px = (x - cx) / rx, py = (y - cy) / ry, pz = (z - cz) / rz, a = Math.hypot(px, py, pz), b = Math.hypot(px / rx, py / ry, pz / rz);
  return b < 1e-6 ? -Math.min(rx, ry, rz) : (a * (a - 1)) / b;
};

/** A limb from `a` to `b`, thick `ra` at one end and `rb` at the other. `flat` below 1 presses it from front to back. */
export function limb([ax, ay, az], [bx, by, bz], ra, rb, flat = 1) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, len = dx * dx + dy * dy + dz * dz;
  return (x, y, z) => {
    const px = x - ax, py = y - ay, pz = z - az, t = clamp((px * dx + py * dy + pz * dz) / len);
    return Math.hypot(px - dx * t, py - dy * t, (pz - dz * t) / flat) - mix(ra, rb, t);
  };
}

/** A lying ring, like a collar. */
export const ring = (cx, cy, cz, r, thick, deep = 1) => (x, y, z) => Math.hypot(Math.hypot(x - cx, (z - cz) / deep) - r, y - cy) - thick;

const E = 0.003;
/** Which way is out, at a point of the surface. */
function outward(f, x, y, z) {
  const nx = f(x + E, y, z) - f(x - E, y, z), ny = f(x, y + E, z) - f(x, y - E, z), nz = f(x, y, z + E) - f(x, y, z - E), n = Math.hypot(nx, ny, nz) || 1;
  return [nx / n, ny / n, nz / n, n / (2 * E)];
}

/**
 * The surface of `f` as triangles ("surface nets"): one point in every cell the surface runs through, moved onto it.
 * `box` is [x0, y0, z0, x1, y1, z1] in metres and `cell` the size of a step.
 */
export function mesh(f, [x0, y0, z0, x1, y1, z1], cell) {
  const nx = Math.ceil((x1 - x0) / cell) + 1, ny = Math.ceil((y1 - y0) / cell) + 1, nz = Math.ceil((z1 - z0) / cell) + 1;
  const d = new Float32Array(nx * ny * nz), point = new Int32Array(nx * ny * nz).fill(-1), sx = 1, sy = nx, sz = nx * ny;
  for (let k = 0, i = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let n = 0; n < nx; n++, i++) d[i] = f(x0 + n * cell, y0 + j * cell, z0 + k * cell);
  const pos = [], normal = [], index = [];
  const corners = [0, sx, sy, sx + sy, sz, sx + sz, sy + sz, sx + sy + sz];
  for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let n = 0; n < nx - 1; n++) {
    const i = n + j * sy + k * sz;
    let mask = 0;
    for (let c = 0; c < 8; c++) if (d[i + corners[c]] < 0) mask |= 1 << c;
    if (mask === 0 || mask === 255) continue;
    let px = 0, py = 0, pz = 0, count = 0;
    for (let a = 0; a < 8; a++) for (const step of [1, 2, 4]) {
      const b = a | step;
      if (b === a || !((mask >> a) & 1) === !((mask >> b) & 1)) continue;
      const da = d[i + corners[a]], t = da / (da - d[i + corners[b]]);
      px += (a & 1) + (step === 1 ? t : 0); py += ((a >> 1) & 1) + (step === 2 ? t : 0); pz += ((a >> 2) & 1) + (step === 4 ? t : 0);
      count++;
    }
    let x = x0 + (n + px / count) * cell, y = y0 + (j + py / count) * cell, z = z0 + (k + pz / count) * cell, out = outward(f, x, y, z);
    for (let r = 0; r < 2; r++) { const by = f(x, y, z) / Math.max(0.5, out[3]); x -= out[0] * by; y -= out[1] * by; z -= out[2] * by; out = outward(f, x, y, z); }
    point[i] = pos.length / 3;
    pos.push(x, y, z); normal.push(out[0], out[1], out[2]);
  }
  // four cells share each grid line; where the surface crosses it, their points make two triangles
  for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let n = 1; n < nx - 1; n++) {
    const i = n + j * sy + k * sz, inside = d[i] < 0;
    for (const [step, u, v] of [[sx, sy, sz], [sy, sz, sx], [sz, sx, sy]]) {
      if (inside === d[i + step] < 0) continue;
      const a = point[i], b = point[i - u], c = point[i - u - v], e = point[i - v];
      if (inside) index.push(a, b, c, a, c, e); else index.push(a, c, b, a, e, c);
    }
  }
  return { pos, normal, index };
}

/** A box with rounded edges, for things like a laptop. `turn` moves each point afterwards. */
export function slab(cx, cy, cz, w, h, d, r, turn = (p) => p) {
  const pos = [], normal = [], index = [], n = 6, half = [w / 2, h / 2, d / 2], o = turn([0, 0, 0]);
  for (const [axis, side] of [[0, 1], [0, -1], [1, 1], [1, -1], [2, 1], [2, -1]]) {
    const u = (axis + 1) % 3, v = (axis + 2) % 3, first = pos.length / 3;
    // most of the points sit on the rounded edges, where they are needed
    const steps = (s) => [-half[s], -half[s] + r * 0.35, -half[s] + r, 0, half[s] - r, half[s] - r * 0.35, half[s]];
    for (const a of steps(u)) for (const b of steps(v)) {
      const p = [0, 0, 0]; p[axis] = side * half[axis]; p[u] = a; p[v] = b;
      const core = p.map((q, s) => clamp(q, r - half[s], half[s] - r)), dir = p.map((q, s) => q - core[s]), len = Math.hypot(...dir) || 1;
      const q = turn(core.map((c, s) => c + (dir[s] / len) * r + [cx, cy, cz][s])), t = turn(dir.map((e) => e / len));
      pos.push(...q); normal.push(t[0] - o[0], t[1] - o[1], t[2] - o[2]);
    }
    for (let a = 0; a < n; a++) for (let b = 0; b < n; b++) {
      const i = first + a * (n + 1) + b, q = [i, i + n + 1, i + n + 2, i + 1];
      if (side > 0) index.push(q[0], q[1], q[2], q[0], q[2], q[3]); else index.push(q[0], q[2], q[1], q[0], q[3], q[2]);
    }
  }
  return { pos, normal, index };
}

/** The same mesh for the other side: hands and shoes come in pairs. */
export function mirror({ pos, normal, index }) {
  const flip = (list) => list.map((v, i) => (i % 3 === 0 ? -v : v)), back = [];
  for (let i = 0; i < index.length; i += 3) back.push(index[i], index[i + 2], index[i + 1]);
  return { pos: flip(pos), normal: flip(normal), index: back };
}

/** Several meshes as one. */
export function join(...parts) {
  const out = { pos: [], normal: [], index: [] };
  for (const p of parts) {
    const first = out.pos.length / 3;
    for (const v of p.pos) out.pos.push(v);
    for (const v of p.normal) out.normal.push(v);
    for (const v of p.index) out.index.push(v + first);
  }
  return out;
}
