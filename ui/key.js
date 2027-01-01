// The key that lets this browser into the office. The link in the terminal ends in #key=…: remember it, and take it out of the address.
const NAME = "agentreins.key", KEY = /^(?:.*#key=)?([\w-]{22,})$/;

/** The key in what someone pasted, the whole link or only its end. */
export const keyIn = (text) => KEY.exec(text.trim())?.[1] ?? null;
export function remember(key) { try { localStorage.setItem(NAME, key); } catch { /* private mode: keep it for this visit */ } }

const given = keyIn(globalThis.location?.hash ?? "");
if (given && location.hash.startsWith("#key=")) { remember(given); history.replaceState(null, "", location.pathname + location.search); }
let kept = null;
try { kept = localStorage.getItem(NAME); } catch { /* storage is off */ }
export const key = given ?? kept ?? "";
