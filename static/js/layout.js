/* Token Monitor layout controls and the first-time tour.
   Both are local to the browser: the layout lives in localStorage and the tour
   only remembers whether it was already shown. */
(function () {
  "use strict";
  const TM = window.TM, esc = TM.esc, el = TM.el;
  const t = (x) => (TM.t ? TM.t(x) : x);
  const LAYOUT_KEY = "tm.layout.v1", TOUR_KEY = "tm.tour.v1";
  const DEFAULTS = { mode: "advanced", density: "comfortable", width: "full", zoom: 100, hidden: [], order: [] };
  const CARD_LABELS = {
    liveCard: "Live throughput", scoreCard: "Tuning score", statTiles: "Stat cards",
    efficiencyCard: "Efficiency", healthCard: "Stack health", chartThroughput: "Throughput chart",
    chartVram: "GPU chart", chartSystem: "CPU & RAM chart", modelCard: "Loaded model",
    adviceCard: "Advisor", procsCard: "Processes", testsCard: "Speed tests", sysCard: "System & app",
  };

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(LAYOUT_KEY) || "{}");
      return Object.assign({}, DEFAULTS, raw && typeof raw === "object" ? raw : {});
    } catch (e) { return Object.assign({}, DEFAULTS); }
  }
  let L = load();
  function save() {
    try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(L)); } catch (e) { /* storage blocked */ }
  }
  function cardIds() {
    return Array.from(document.querySelectorAll("#dashGrid [data-card]")).map((c) => c.id);
  }

  function applyZoom() {
    const z = Math.max(90, Math.min(150, Number(L.zoom) || 100));
    document.documentElement.style.zoom = z === 100 ? "" : String(z / 100);
    document.documentElement.style.setProperty("--app-zoom", String(z / 100));
  }

  function apply() {
    document.body.dataset.mode = L.mode;
    document.body.dataset.density = L.density;
    document.body.dataset.width = L.width;
    applyZoom();
    const grid = el("dashGrid");
    if (grid) {
      const present = cardIds();
      const order = (L.order || []).filter((id) => present.indexOf(id) !== -1);
      present.forEach((id) => { if (order.indexOf(id) === -1) order.push(id); });
      order.forEach((id) => { const card = document.getElementById(id); if (card) grid.appendChild(card); });
      present.forEach((id) => {
        const card = document.getElementById(id);
        if (card) card.classList.toggle("hidden", (L.hidden || []).indexOf(id) !== -1);
      });
    }
    renderPanel();
  }

  function move(id, dir) {
    const ids = cardIds();
    const i = ids.indexOf(id);
    const j = dir === "up" ? i - 1 : i + 1;
    if (i < 0 || j < 0 || j >= ids.length) return;
    const tmp = ids[i]; ids[i] = ids[j]; ids[j] = tmp;
    L.order = ids;
    save(); apply();
  }

  function toggle(id) {
    const hidden = L.hidden || (L.hidden = []);
    const i = hidden.indexOf(id);
    if (i === -1) hidden.push(id); else hidden.splice(i, 1);
    save(); apply();
  }

  function row(label, control) {
    return '<div class="layout-row"><span>' + esc(label) + "</span>" + control + "</div>";
  }
  function seg(key, options) {
    return '<div class="seg">' + options.map((o) =>
      '<button data-layout-set="' + key + '" data-value="' + o[0] + '" class="' + (String(L[key]) === String(o[0]) ? "active" : "") + '">' + esc(t(o[1])) + "</button>").join("") + "</div>";
  }

  function renderPanel() {
    const panel = el("layoutPanel");
    if (!panel) return;
    let html = "<h4>" + esc(t("Display")) + "</h4>";
    html += '<div class="hint" style="margin:-4px 0 10px">' + esc(t("Swipe left or right on a phone to change tabs; pinch or zoom here.")) + "</div>";
    html += row(t("Mode"), seg("mode", [["simple", "Simple"], ["advanced", "Advanced"]]));
    html += row(t("Density"), seg("density", [["compact", "Compact"], ["comfortable", "Comfortable"], ["large", "Large"]]));
    html += row(t("Width"), seg("width", [["contained", "Contained"], ["wide", "Wide"], ["full", "Full"]]));
    html += row(t("Zoom"), seg("zoom", [[90, "90%"], [100, "100%"], [115, "115%"], [130, "130%"], [150, "150%"]]));
    html += '<h4 style="margin-top:4px">' + esc(t("Dashboard cards")) + "</h4>";
    const ids = cardIds();
    html += ids.map((id, i) => {
      const hidden = (L.hidden || []).indexOf(id) !== -1;
      return '<div class="layout-card-row"><b>' + esc(t(CARD_LABELS[id] || id)) + "</b>" +
        '<button class="btn sm icon" data-layout-move="up" data-id="' + id + '"' + (i === 0 ? " disabled" : "") + ' title="' + esc(t("Move up")) + '">&#8593;</button>' +
        '<button class="btn sm icon" data-layout-move="down" data-id="' + id + '"' + (i === ids.length - 1 ? " disabled" : "") + ' title="' + esc(t("Move down")) + '">&#8595;</button>' +
        '<button class="btn sm icon" data-layout-toggle="' + id + '" title="' + esc(hidden ? t("Show") : t("Hide")) + '" style="' + (hidden ? "opacity:.4" : "") + '">' + TM.icon("eye") + "</button></div>";
    }).join("");
    html += '<div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:10px"><button class="btn sm" data-action="tour-start">' + TM.icon("help") + esc(t("Take the tour")) + '</button><button class="btn sm" data-layout-reset>' + TM.icon("refresh") + esc(t("Reset layout")) + "</button></div>";
    panel.innerHTML = html;
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-action='layout-open']")) {
      const panel = el("layoutPanel");
      if (panel) panel.classList.toggle("hidden");
      return;
    }
    const panel = el("layoutPanel");
    if (panel && !panel.classList.contains("hidden") &&
        !e.target.closest("#layoutPanel") && !e.target.closest("#layoutBtn")) {
      panel.classList.add("hidden");
    }
    const set = e.target.closest("[data-layout-set]");
    if (set) {
      const key = set.getAttribute("data-layout-set"), value = set.getAttribute("data-value");
      L[key] = key === "zoom" ? Number(value) : value;
      save(); apply(); return;
    }
    const mv = e.target.closest("[data-layout-move]");
    if (mv) { move(mv.getAttribute("data-id"), mv.getAttribute("data-layout-move")); return; }
    const tg = e.target.closest("[data-layout-toggle]");
    if (tg) { toggle(tg.getAttribute("data-id")); return; }
    if (e.target.closest("[data-layout-reset]")) {
      L = Object.assign({}, DEFAULTS, { hidden: [], order: [] });
      save(); apply(); return;
    }
  });

  /* ------------------------------------------------------------------ tour */
  const STEPS = [
    { sel: "#sideNav", selMobile: "#bottomNav", title: "Six tabs, one control centre",
      text: "Dashboard is live telemetry, Playground chats with the model, Tune changes settings safely, Launcher starts servers, Models manages presets, and Help explains everything." },
    { sel: "#dashGrid", title: "Your dashboard, your layout",
      text: "The tune button in the top bar switches Simple/Advanced, changes density, width and zoom, and lets you reorder or hide every card. On a phone, swipe left or right to change tabs." },
    { sel: "#efficiencyCard", title: "Efficiency at a glance",
      text: "Decode and prompt speed, the GPU/CPU expert split, cache hits and session totals in one card - built for tuning, not just watching." },
    { sel: "#healthCard", title: "One honest health check",
      text: "Green means fine. Amber and red always come with a concrete hint. Copy diagnostics gives you a clean block for a bug report." },
    { sel: "#langSelect", title: "Speak your language",
      text: "The interface shell is translated into eight languages. Model replies stay in whatever language the model writes." },
    { sel: "#view-chat", title: "Try the model",
      text: "Pick a model, type a prompt and watch tokens stream with live speed. Save prompts on the shelf and export the chat when you are done." },
    { sel: "#view-run", title: "Install, launch, connect",
      text: "The Launcher finds llama.cpp and your GGUF files, suggests settings for your hardware and starts the server. The setup card guides a fresh machine." },
  ];
  let tourIndex = 0, highlighted = null;

  function clearHighlight() {
    if (highlighted) highlighted.classList.remove("tour-highlight");
    highlighted = null;
  }
  function endTour(finished) {
    clearHighlight();
    ["tourBack", "tourCard"].forEach((id) => { const n = el(id); if (n) n.remove(); });
    try { localStorage.setItem(TOUR_KEY, "done"); } catch (e) { /* ignore */ }
    if (finished) TM.toast("Tour finished. You can reopen it from Help.", "ok", 2200);
  }
  function showStep(i) {
    tourIndex = Math.max(0, Math.min(STEPS.length - 1, i));
    const step = STEPS[tourIndex];
    clearHighlight();
    const narrow = window.matchMedia && window.matchMedia("(max-width: 960px)").matches;
    const target = document.querySelector((narrow && step.selMobile) ? step.selMobile : step.sel);
    if (target) {
      const view = target.closest(".view");
      if (view && !view.classList.contains("active")) location.hash = view.id.replace("view-", "");
      setTimeout(() => {
        target.scrollIntoView({ block: "center", behavior: "smooth" });
        target.classList.add("tour-highlight");
        highlighted = target;
      }, 80);
    }
    let card = el("tourCard");
    if (!card) {
      card = document.createElement("div");
      card.id = "tourCard"; card.className = "tour-card";
      document.body.appendChild(card);
    }
    card.innerHTML = "<h3>" + esc(t(step.title)) + "</h3><p>" + esc(t(step.text)) + "</p>" +
      '<div class="foot"><div class="dots">' + STEPS.map((_, n) => '<i class="' + (n === tourIndex ? "on" : "") + '"></i>').join("") + "</div>" +
      '<button class="btn sm ghost" data-tour-skip>' + esc(t("Skip")) + "</button>" +
      (tourIndex ? '<button class="btn sm" data-tour-back>' + esc(t("Back")) + "</button>" : "") +
      '<button class="btn sm primary" data-tour-next>' + esc(tourIndex === STEPS.length - 1 ? t("Done") : t("Next")) + "</button></div>";
  }
  function startTour() {
    if (!document.getElementById("tourBack")) {
      const back = document.createElement("div");
      back.id = "tourBack"; back.className = "tour-back";
      document.body.appendChild(back);
    }
    showStep(0);
  }

  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-action='tour-start']")) { startTour(); return; }
    if (e.target.closest("[data-tour-next]")) { tourIndex >= STEPS.length - 1 ? endTour(true) : showStep(tourIndex + 1); return; }
    if (e.target.closest("[data-tour-back]")) { showStep(tourIndex - 1); return; }
    if (e.target.closest("[data-tour-skip]")) { endTour(false); return; }
    if (e.target.id === "tourBack") { endTour(false); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && el("tourCard")) endTour(false);
  });

  window.addEventListener("tm:lang", renderPanel);

  TM.layout = { apply, startTour, get value() { return Object.assign({}, L); } };

  function boot() {
    apply();
    let toured = null;
    try { toured = localStorage.getItem(TOUR_KEY); } catch (e) { /* ignore */ }
    if (!toured) setTimeout(startTour, 1200);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
