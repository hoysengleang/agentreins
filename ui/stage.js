// The one office and the one timeline on the page. page.js says what a click on them does.
import { Office } from "./office/office.js";
import { Timeline } from "./timeline/timeline.js";
import { $ } from "./lib/dom.js";
import { state } from "./state.js";

export const office = new Office($("office"));
window.__agentreins = { office }; // handy for debugging in the console
office.setWardrobe(state.wardrobe);

export const timeline = new Timeline(
  { plot: $("plot"), plotBox: $("plotBox"), labels: $("laneLabels"), axis: $("axis"), range: $("scrub"), head: $("head"), tip: $("tip"), empty: $("tlEmpty") },
  { onHover: (k) => office.setHover(k) },
);
