// Lines from each lead to the agents it handed work to. They run through the gaps between the cards, and behind them.

const SVG = "http://www.w3.org/2000/svg";
/** How far beside a card a line turns up or down. */
const GAP = 8;

/** A path through these points, with round corners. Every step is straight across or straight down. */
function path(points) {
  let d = `M${points[0][0]} ${points[0][1]}`;
  for (let i = 1; i < points.length - 1; i++) {
    const [p, q, n] = [points[i - 1], points[i], points[i + 1]], far = (u, v) => Math.abs(u[0] - v[0]) + Math.abs(u[1] - v[1]), r = Math.min(9, far(p, q) / 2, far(q, n) / 2);
    const to = (u) => [q[0] + Math.sign(u[0] - q[0]) * r, q[1] + Math.sign(u[1] - q[1]) * r].join(" ");
    d += `L${to(p)}Q${q[0]} ${q[1]} ${to(n)}`;
  }
  return d + "L" + points.at(-1).join(" ");
}

/**
 * The way from the box `a` to the box `b`, each { left, right, y }: out at the side, along the gap, in at the side. Boxes
 * in the same column share the gap on their left. To a box further off it goes below `a` and what's beside it, at `a.low`.
 */
export function way(a, b) {
  const same = Math.abs(a.left - b.left) < 12, right = !same && b.left > a.left, x1 = right ? a.right : a.left, x2 = same || right ? b.left : b.right;
  const gap = same ? a.left - GAP : right ? b.left - GAP : b.right + GAP, near = same || Math.abs(x2 - x1) < 60;
  if (near && Math.abs(a.y - b.y) < 2) return path([[x1, a.y], [x2, a.y]]);
  if (near) return path([[x1, a.y], [gap, a.y], [gap, b.y], [x2, b.y]]);
  const out = right ? x1 + GAP * 0.8 : x1 - GAP * 0.8;
  return path([[x1, a.y], [out, a.y], [out, a.low], [gap, a.low], [gap, b.y], [x2, b.y]]);
}

export class Lines {
  /** `svg` lies behind the cards; `columns` is the element that holds them. */
  constructor(svg, columns) {
    this.svg = svg; this.columns = columns; this.links = []; this.team = null; this.raf = 0;
    const later = () => { this.raf ||= requestAnimationFrame(() => { this.raf = 0; this.place(); }); };
    columns.addEventListener("scroll", later, { passive: true, capture: true });
    new ResizeObserver(later).observe(columns);
    this.later = later;
  }

  /** `links` are { lead, to, color }: card keys, and the team's color. */
  set(links) {
    const sign = JSON.stringify(links);
    if (sign !== this.sign) {
      this.sign = sign; this.links = links;
      this.svg.replaceChildren(...links.map(({ color, lead, to }) => { const g = document.createElementNS(SVG, "g"); g.dataset.team = lead; g.dataset.to = to; g.style.setProperty("--team", color); for (const name of ["wire", "run"]) { const p = document.createElementNS(SVG, "path"); p.setAttribute("class", name); g.append(p); } return g; }));
    }
    this.place();
  }

  /** Draw the lines that show between the cards, where those are now. */
  place() {
    if (!this.svg.querySelector(".on, .run-now")) return;
    const base = this.svg.getBoundingClientRect(), boxes = new Map(), heads = new Set(this.links.map((l) => l.lead));
    const rect = (el) => (el?.querySelector(".plate") ?? el)?.getBoundingClientRect();
    const box = (key) => {
      if (!boxes.has(key)) {
        const el = this.columns.querySelector(`.card[data-key="${CSS.escape(key)}"]`), r = rect(el), view = el?.parentElement.getBoundingClientRect();
        // a card that's scrolled away: its line ends at the edge it left through
        const seen = (y) => Math.round(Math.max(view.top + 6, Math.min(view.bottom - 6, y)) - base.top);
        // the free space below it, and below whoever sits beside it
        const low = () => { let y = r.bottom; if (el.parentElement.children.length < 60) for (const o of el.parentElement.children) { const q = rect(o); if (Math.abs(q.top - r.top) < 24) y = Math.max(y, q.bottom); } return y + 7; };
        boxes.set(key, r ? { left: r.left - base.left, right: r.right - base.left, y: seen(r.top + r.height / 2), low: heads.has(key) ? seen(low()) : 0 } : null);
      }
      return boxes.get(key);
    };
    this.links.forEach(({ lead, to }, i) => { if (!/on|run-now/.test(this.svg.children[i].getAttribute("class") ?? "")) return; const a = box(lead), b = box(to), d = a && b ? way(a, b) : ""; for (const p of this.svg.children[i].children) p.setAttribute("d", d); });
  }

  /** Show the lines of one team, or none with null. */
  focus(lead) { for (const g of this.svg.children) g.classList.toggle("on", g.dataset.team === lead); this.place(); }

  /** Show for a moment who sent this agent. */
  flash(to) {
    const g = [...this.svg.children].find((x) => x.dataset.to === to);
    if (!g) return;
    g.classList.add("run-now");
    this.place();
    g.animate([{ opacity: 0 }, { opacity: 1, offset: 0.15 }, { opacity: 1, offset: 0.65 }, { opacity: 0 }], { duration: 2200, easing: "ease-in-out" }).onfinish = () => g.classList.remove("run-now");
  }
}
