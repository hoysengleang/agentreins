// Builds the shapes of people in a worker, so the page never waits for them.
import { PARTS, build } from "./body.js";

for (const name of Object.keys(PARTS)) {
  const m = build(name);
  self.postMessage({ name, mesh: m }, { transfer: [m.pos.buffer, m.normal.buffer, m.index.buffer, m.joints.buffer, m.weights.buffer, m.open.buffer] });
}
self.close();
