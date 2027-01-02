// Talks to the server, or to the demo office at /?demo.
import { DemoOffice } from "./demo.js";
import { accepted, key, refused, worked } from "./key.js";

const params = new URLSearchParams(location.search);
export const demo = params.has("demo") ? new DemoOffice() : null;

/**
 * Any program can take the address of an office that has closed. So once we've lost it, whoever answers next has to prove
 * that it has our key, before it gets to see it. At the start there's no need: who sent this page could read the key anyway.
 */
let sure = true;
export const lost = () => { sure = false; };

const bytes = (text) => new TextEncoder().encode(text);
/** The same as proofOf() in src/server/key.ts. */
async function proofOf(nonce) {
  const secret = await crypto.subtle.importKey("raw", bytes(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const proof = await crypto.subtle.sign("HMAC", secret, bytes(`${location.port || 80} ${nonce}`));
  return [...new Uint8Array(proof)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Throws if it's not our office that answers here. Without a key that worked before, all we can tell is that ours doesn't fit. */
export async function sureOfOffice() {
  if (sure || demo || !key || !globalThis.crypto?.subtle) return;
  const nonce = crypto.randomUUID(), r = await fetch("/api/health?nonce=" + nonce);
  const proof = r.ok ? (await r.json().catch(() => null))?.proof : null;
  if (proof !== await proofOf(nonce)) throw Object.assign(new Error("Another program answers at this address"), { locked: true, stranger: worked() });
  sure = true;
}

export async function api(path, body) {
  if (demo) return demo.request(path, body);
  await sureOfOffice();
  const used = key, authorization = "Bearer " + used;
  const r = await fetch(path, body ? { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body) } : { headers: { authorization } })
    .catch((err) => { lost(); throw err; });
  if (r.status === 401 && refused(used)) return api(path, body);
  if (!r.ok) throw Object.assign(new Error(await r.text()), { locked: r.status === 401 });
  accepted(used);
  return r.json();
}
