// Talks to the server, or to the demo office at /?demo.
import { DemoOffice } from "./demo.js";

const params = new URLSearchParams(location.search);
export const demo = params.has("demo") ? new DemoOffice() : null;

export async function api(path, body) {
  if (demo) return demo.request(path, body);
  const r = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : undefined);
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}
