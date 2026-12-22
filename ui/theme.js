// Sets the theme before anything is drawn, so the page never flashes the wrong one. Loaded first, and not as a module.
(() => {
  let t = null;
  try { t = localStorage.getItem("agentreins.theme"); } catch { /* storage is off: follow the system */ }
  t = new URLSearchParams(location.search).get("theme") || t;
  document.documentElement.dataset.theme = t === "day" || t === "night" ? t : matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
})();
