// Small helpers for building the page without a framework.

/** Make an element. Children may be strings, nodes, arrays or nothing. Text is always text, never HTML. */
export function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === "class") el.className = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat(3)) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}

const PATHS = {
  stop: '<rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" stroke="none"/>',
  close: '<path d="M4 4l8 8M12 4l-8 8"/>',
  play: '<path d="M5 3.5v9l7-4.5z" fill="currentColor"/>',
  pause: '<path d="M5.5 4v8M10.5 4v8" stroke-width="2.2"/>',
  bell: '<path d="M4 11.5V7a4 4 0 018 0v4.5M2.8 11.5h10.4M6.8 13.8h2.4"/>',
  bellOff: '<path d="M4 11.5V7a4 4 0 016-3.4M12 7v4.5M2.8 11.5h10.4M6.8 13.8h2.4M2.5 2.5l11 11"/>',
  sun: '<circle cx="8" cy="8" r="2.8"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/>',
  moon: '<path d="M13 9.6A5.4 5.4 0 016.4 3a5.4 5.4 0 106.6 6.6z"/>',
  warn: '<path d="M8 2.6l6 10.6H2z"/><path d="M8 6.8v3M8 11.6v.1"/>',
  down: '<path d="M4 6.5l4 4 4-4"/>',
  office: '<path d="M8 2.2l5.8 3.3v5L8 13.8l-5.8-3.3v-5z"/><path d="M2.4 5.6L8 8.8l5.6-3.2M8 8.8v4.8"/>',
  board: '<rect x="2" y="2.8" width="3.4" height="10.4" rx="1"/><rect x="6.8" y="2.8" width="3.4" height="6.6" rx="1"/><rect x="11.6" y="2.8" width="2.4" height="8.6" rx="1"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6"/>',
  check: '<path d="M3.5 8.6l3 3 6-6.6"/>',
  copy: '<rect x="5.5" y="5.5" width="7.5" height="7.5" rx="1.2"/><path d="M10.5 5.5V3.8A.8.8 0 009.7 3H3.8a.8.8 0 00-.8.8v5.9a.8.8 0 00.8.8h1.7"/>',
};
/** A 16px line icon. The markup is fixed text from the table above. */
export function icon(name) {
  const t = document.createElement("template");
  t.innerHTML = `<svg class="ico" viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  return t.content.firstChild;
}

/**
 * Make `box` show `kids`, changing only what differs. The page redraws whenever an agent does something,
 * and this keeps focus, typed text and open sections as you left them. Give list items a data-key.
 * One with data-same stands for "what this key showed before": the old element stays, untouched.
 */
export function render(box, ...kids) {
  const next = document.createElement("div");
  for (const kid of kids.flat(3)) if (kid != null && kid !== false) next.append(kid instanceof Node ? kid : String(kid));
  patchChildren(box, next);
}

function patchChildren(from, to) {
  const keyed = new Map();
  for (const c of from.children) if (c.dataset?.key) keyed.set(c.dataset.key, c);
  let cur = from.firstChild;
  for (const next of [...to.childNodes]) {
    const key = next.dataset?.key;
    const match = key ? keyed.get(key) : cur && !cur.dataset?.key ? cur : null;
    if (!match) { from.insertBefore(next, cur); continue; }
    if (match === cur) cur = cur.nextSibling; else from.insertBefore(match, cur);
    patch(match, next);
  }
  while (cur) { const gone = cur; cur = cur.nextSibling; gone.remove(); }
}

function patch(from, to) {
  if (to.dataset?.same != null) return;
  if (from.nodeType !== to.nodeType || from.nodeName !== to.nodeName) { from.replaceWith(to); return; }
  if (from.nodeType === Node.TEXT_NODE) { if (from.data !== to.data) from.data = to.data; return; }
  if (from.nodeType !== Node.ELEMENT_NODE) return;
  const keepOpen = from.nodeName === "DETAILS";
  for (const { name } of [...from.attributes]) if (!to.hasAttribute(name) && !(keepOpen && name === "open")) from.removeAttribute(name);
  for (const { name, value } of to.attributes) if (from.getAttribute(name) !== value && !(keepOpen && name === "open")) from.setAttribute(name, value);
  if (/^(INPUT|TEXTAREA|SELECT)$/.test(from.nodeName)) return; // what you typed stays
  patchChildren(from, to);
}

/** An element of index.html by its id. */
export const $ = (id) => document.getElementById(id);
