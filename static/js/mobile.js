/* Token Monitor mobile & touch helpers: swipe between tabs, keyboard-aware
   viewport height and keeping the Chat input visible above the keyboard.
   Pinch-zoom is left to the browser; controls use touch-action: manipulation. */
(function () {
  "use strict";
  const TM = window.TM;
  const VIEWS = ["overview", "chat", "tune", "run", "models", "help"];
  const SWIPE_MIN = 64;
  const NO_SWIPE = "input, textarea, select, button, a, summary, .chart-wrap, .table-wrap, .cards-scroll, .prompt-shelf, pre, .code, .layout-pop, .modal-back, .tour-card, .tour-back, .bottom-nav, [data-no-swipe]";
  let t0 = 0, sx = 0, sy = 0, tracking = false;

  function onStart(e) {
    tracking = false;
    if (!e.touches || e.touches.length !== 1) return;
    const target = e.target;
    if (!target || !target.closest || target.closest(NO_SWIPE)) return;
    if (window.innerWidth > 960) return;
    const touch = e.touches[0];
    t0 = Date.now(); sx = touch.clientX; sy = touch.clientY; tracking = true;
  }
  function onMove(e) {
    if (!tracking) return;
    if (!e.touches || e.touches.length !== 1) { tracking = false; return; }
    const touch = e.touches[0];
    const dx = Math.abs(touch.clientX - sx), dy = Math.abs(touch.clientY - sy);
    // A vertical scroll or a pinch cancels the tab swipe.
    if (dy > 18 && dy > dx) tracking = false;
  }
  function onEnd(e) {
    if (!tracking) return;
    tracking = false;
    const touch = e.changedTouches && e.changedTouches[0];
    if (!touch) return;
    const dx = touch.clientX - sx, dy = touch.clientY - sy;
    if (Date.now() - t0 > 700 || Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.7) return;
    const current = (TM.state && TM.state.view) || "overview";
    const index = VIEWS.indexOf(current);
    const next = VIEWS[index + (dx < 0 ? 1 : -1)];
    if (index === -1 || next == null) return;
    try { if (navigator.vibrate) navigator.vibrate(6); } catch (err) { /* unsupported */ }
    location.hash = next;
  }
  document.addEventListener("touchstart", onStart, { passive: true });
  document.addEventListener("touchmove", onMove, { passive: true });
  document.addEventListener("touchend", onEnd, { passive: true });
  document.addEventListener("touchcancel", () => { tracking = false; }, { passive: true });

  /* On-screen keyboard: expose the visible viewport height so the chat card shrinks. */
  function syncViewport() {
    const vv = window.visualViewport;
    const root = document.documentElement;
    if (!vv) return;
    const zoomed = (vv.scale || 1) > 1.01;
    const keyboardOpen = !zoomed && vv.height < window.innerHeight - 90;
    if (keyboardOpen) root.style.setProperty("--vvh", Math.round(vv.height) + "px");
    else root.style.removeProperty("--vvh");
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("resize", syncViewport);
    window.visualViewport.addEventListener("scroll", syncViewport);
    syncViewport();
  }

  document.addEventListener("focusin", (e) => {
    const target = e.target;
    if (!target || target.tagName !== "TEXTAREA") return;
    if (window.innerWidth > 960) return;
    setTimeout(() => {
      try { target.scrollIntoView({ block: "center", behavior: "smooth" }); } catch (err) { /* ignore */ }
    }, 280);
  });
})();
