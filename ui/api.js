// Talks to the server, or to the demo office at /?demo.
import { DemoOffice } from "./demo.js";
import { key } from "./key.js";

const params = new URLSearchParams(location.search);
export const demo = params.has("demo") ? new DemoOffice() : null;

export async function api(path, body) {
  if (demo) return demo.request(path, body);
  const authorization = "Bearer " + key;
  const r = await fetch(path, body ? { method: "POST", headers: { authorization, "content-type": "application/json" }, body: JSON.stringify(body) } : { headers: { authorization } });
  if (!r.ok) throw Object.assign(new Error(await r.text()), { locked: r.status === 401 });
  return r.json();
}
