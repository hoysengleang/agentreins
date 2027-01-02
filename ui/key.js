// The key that lets this browser into the office. The link in the terminal ends in #key=…: take it out of the address, and
// remember it once the office has accepted it.
const NAME = "agentreins.key", KEY = /^(?:.*#key=)?([\w-]{22,})$/;

/** The key in what someone pasted, the whole link or only its end. */
export const keyIn = (text) => KEY.exec(text.trim())?.[1] ?? null;

let given = null, kept = null, works = null;
if (globalThis.location?.hash.startsWith("#key=")) { given = keyIn(location.hash); history.replaceState(null, "", location.pathname + location.search); }
try { kept = localStorage.getItem(NAME); } catch { /* storage is off */ }
export let key = given ?? kept ?? "";

/** Has the office taken this key since the page was opened? */
export const worked = () => works !== null && works === key;

/** It just did. */
export function accepted(used) {
  works = used;
  if (used === kept) return;
  kept = used;
  try { localStorage.setItem(NAME, used); } catch { /* private mode: keep it for this visit */ }
}

/** It refused it. Any site can send you here with a made-up key, so go back to the one that worked before. Returns whether there's another one to try. */
export function refused(used) {
  if (used === works) works = null;
  if (used === key && kept) key = kept;
  return used !== key;
}
