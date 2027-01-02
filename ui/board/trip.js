// How a card travels, worked out before it leaves. No DOM in here, so tests can import it.

const clamp = (v, lo = 0, hi = 1) => Math.max(lo, Math.min(hi, v));
const ease = (a, b, v) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };
/** From 0 to 1 the way a hand moves: a slow start, a slow end, no jerk. */
const glide = (u) => u * u * u * (u * (u * 6 - 15) + 10);
/** How fast people run, in turns per second times 2π. The steps in crew/pose.js keep the same time. */
export const STEPS = 14.5;
/** No card leans further than this, in degrees. */
export const LEAN = 7.5;

/**
 * Picked up, carried, put down. `dx` and `dy` are where it starts, seen from where it ends, in pixels. The card hangs from
 * its carrier's hands: it lags behind when they set off and swings on when they stop. `small`: how big it is at first.
 * @returns {{ frames: { offset: number, transform: string, x: number, y: number, tilt: number }[], ms: number }}
 */
export function trip(dx, dy, { small = 1, speed = 1 } = {}) {
  const far = Math.hypot(dx, dy), up = 150, down = 260, cross = 330 + Math.min(620, far * 0.66), all = up + cross + down;
  const n = Math.max(12, Math.round((all / 1000) * 60)), dt = all / n / 1000, lift = 14 + Math.min(26, far / 24), frames = [];
  let tilt = 0, turning = 0, before = dx, going = 0;
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * all, k = glide(clamp((t - up * 0.5) / (all - up * 0.5 - down * 0.62))), x = dx * (1 - k), y = dy * (1 - k);
    const now = i ? (x - before) / dt : 0, push = i ? (now - going) / dt : 0; // speed and how it changes, sideways
    before = x; going = now;
    turning += (push * 0.15 - tilt * 105 - turning * 9.5) * dt; // a heavy pendulum
    tilt = clamp(tilt + turning * dt, -LEAN, LEAN);
    const high = ease(0, up, t) * (1 - ease(all - down, all - down * 0.42, t)), walking = high * Math.sin(Math.PI * clamp(k));
    const since = (t - (all - down * 0.42)) / 1000, touch = since > 0 ? Math.sin(since * 46) * Math.exp(-since * 22) * 5 : 0; // it gives a little when it lands
    const still = ease(all, all - 90, t), size = small + (1 - small) * ease(0, up + cross * 0.45, t);
    const top = y - lift * high - Math.abs(Math.sin((t / 1000) * STEPS)) * 4.5 * walking + touch * still, turn = clamp(tilt + Math.sin((t / 1000) * STEPS) * 0.9 * walking, -LEAN, LEAN) * still;
    frames.push({ offset: i / n, transform: i === n ? "none" : `translate(${x.toFixed(2)}px, ${top.toFixed(2)}px) rotate(${turn.toFixed(3)}deg) scale(${(size * (1 + 0.025 * high)).toFixed(4)})`, x, y: top, tilt: turn });
  }
  return { frames, ms: all / speed };
}

/** Paper for finished work: where each bit is on its way up and down. `i` of `n` picks the direction. */
export function paper(i, n, chance = Math.random) {
  const turn = -Math.PI / 2 + (i / (n - 1) - 0.5) * 2.3 + (chance() - 0.5) * 0.3, push = 190 + chance() * 250, vx = Math.cos(turn) * push, vy = Math.sin(turn) * push;
  const spin = 260 + chance() * 520, flip = 400 + chance() * 700, frames = [], secs = 1.15 + chance() * 0.55, drag = 1.6;
  for (let f = 0; f <= 14; f++) {
    const t = (f / 14) * secs, slow = (1 - Math.exp(-drag * t)) / drag, x = vx * slow, y = vy * slow + 330 * t * t * 0.5 * (1.2 - 0.2 * t);
    frames.push({ offset: f / 14, transform: `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) rotate(${(spin * t).toFixed(0)}deg) rotateX(${(flip * t).toFixed(0)}deg)`, opacity: f < 11 ? 1 : (14 - f) / 3.5 });
  }
  return { frames, ms: secs * 1000 };
}

/** A spring as an easing: past the end, then back. `bounce` from 0 to 1. */
export function spring(bounce = 0.35, points = 28) {
  const damp = 1 - bounce * 0.62, w = 11, out = [];
  for (let i = 0; i <= points; i++) {
    const t = i / points, d = w * Math.sqrt(Math.max(0.0001, 1 - damp * damp));
    out.push(i === points ? 1 : +(1 - Math.exp(-damp * w * t) * (Math.cos(d * t) + ((damp * w) / d) * Math.sin(d * t))).toFixed(4));
  }
  return `linear(${out.join(", ")})`;
}
