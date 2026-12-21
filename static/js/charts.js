/* Token Monitor charts: dependency-free SVG line/area charts with hover readout + ring gauge */
(function () {
  "use strict";
  const TM = window.TM;
  let uid = 0;

  function niceMax(v) {
    if (!isFinite(v) || v <= 0) return 1;
    const exp = Math.pow(10, Math.floor(Math.log10(v)));
    const f = v / exp;
    const nf = f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10;
    return nf * exp;
  }
  TM.niceMax = niceMax;

  /**
   * Draw a time-series chart.
   * opts: { series:[{name,color,values,area,dash}], labels:[unixSeconds], height, yMax, yMin,
   *         unit, fmt, refs:[{v,color,label}], empty, tip(i) }
   */
  TM.chart = function (container, opts) {
    if (!container) return;
    // Never rebuild under an active hover or touch readout: the 1 s poll would
    // destroy the tooltip and the pointer-captured area mid-gesture.
    const tipNow = container.querySelector(".chart-tip");
    if (tipNow && tipNow.style.opacity === "1") return;
    opts = opts || {};
    const series = (opts.series || []).filter((s) => s && s.values && s.values.length);
    const labels = opts.labels || (series[0] && series[0].labels) || [];
    const n = series.length ? Math.max.apply(null, series.map((s) => s.values.length)) : 0;
    const W = 640, H = opts.height || 190, L = 44, R = 12, T = 12, B = 22;
    const pw = W - L - R, ph = H - T - B;
    const fmt = opts.fmt || ((v) => (Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : (Math.round(v * 10) / 10).toString()));

    if (n < 2) {
      container.innerHTML = '<div class="chart-empty">' + TM.esc(opts.empty || "Collecting data… the chart appears after a couple of seconds.") + "</div>";
      return;
    }

    // align series to the same length by padding the front with the first value
    const vals = series.map((s) => {
      const v = s.values.slice();
      if (v.length < n) { while (v.length < n) v.unshift(v[0]); }
      else if (v.length > n) v.splice(0, v.length - n);
      return v;
    });

    let maxV = -Infinity, minV = Infinity;
    vals.forEach((v) => v.forEach((x) => {
      if (x == null || isNaN(x) || !isFinite(x)) return;
      if (x > maxV) maxV = x;
      if (x < minV) minV = x;
    }));
    if (opts.refs) opts.refs.forEach((r) => { if (r.v > maxV) maxV = r.v; });
    let yMin = opts.yMin != null ? opts.yMin : 0;
    let yMax = opts.yMax != null ? opts.yMax : niceMax(maxV * 1.12 || 1);
    if (opts.autoMin && minV < yMin) yMin = 0;
    if (yMax <= yMin) yMax = yMin + 1;
    const xAt = (i) => L + (n === 1 ? 0 : (i / (n - 1)) * pw);
    const yAt = (v) => T + ph - ((Math.max(yMin, Math.min(yMax, v)) - yMin) / (yMax - yMin)) * ph;

    let svg = '<svg viewBox="0 0 ' + W + " " + H + '" role="img" aria-label="' + TM.esc(opts.aria || "time series chart") + '">';
    // defs gradients
    svg += "<defs>";
    series.forEach((s, si) => {
      if (s.area === false) return;
      const id = "g" + (++uid);
      s._gid = id;
      svg += '<linearGradient id="' + id + '" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="' + s.color + '" stop-opacity=".32"/><stop offset="100%" stop-color="' + s.color + '" stop-opacity="0"/></linearGradient>';
    });
    svg += "</defs>";
    // horizontal grid + y labels
    const ticks = 4;
    for (let k = 0; k <= ticks; k++) {
      const v = yMin + ((yMax - yMin) * k) / ticks;
      const y = yAt(v);
      svg += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '" stroke="#1d2b47" stroke-width="1" stroke-dasharray="' + (k === 0 ? "0" : "3 4") + '" opacity="' + (k === 0 ? ".9" : ".6") + '"/>';
      svg += '<text x="' + (L - 7) + '" y="' + (y + 3.5).toFixed(1) + '" text-anchor="end" font-size="10" fill="#64769b" font-family="ui-monospace,Consolas,monospace">' + TM.esc(fmt(v)) + "</text>";
    }
    // x labels
    if (labels.length) {
      const lx = Math.max(1, Math.min(n, labels.length));
      const off = labels.length - n > 0 ? labels.length - n : 0;
      const idxs = [0, Math.round((n - 1) / 3), Math.round(((n - 1) * 2) / 3), n - 1];
      const seen = {};
      idxs.forEach((i, k) => {
        if (seen[i]) return; seen[i] = 1;
        const ts = labels[Math.min(labels.length - 1, i + off)];
        const anchor = k === 0 ? "start" : (k === idxs.length - 1 ? "end" : "middle");
        svg += '<text x="' + xAt(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="' + anchor + '" font-size="10" fill="#64769b">' + TM.esc(TM.fmt.shortClock(ts)) + "</text>";
      });
    }
    // reference lines
    (opts.refs || []).forEach((r) => {
      if (r.v < yMin || r.v > yMax) return;
      const y = yAt(r.v);
      svg += '<line x1="' + L + '" y1="' + y.toFixed(1) + '" x2="' + (W - R) + '" y2="' + y.toFixed(1) + '" stroke="' + (r.color || "#fbbf24") + '" stroke-width="1" stroke-dasharray="4 4" opacity=".7"/>';
      if (r.label) {
        svg += '<text x="' + (W - R - 2) + '" y="' + (y - 4).toFixed(1) + '" text-anchor="end" font-size="9.5" fill="' + (r.color || "#fbbf24") + '" opacity=".9">' + TM.esc(r.label) + "</text>";
      }
    });
    // series paths
    vals.forEach((v, si) => {
      const s = series[si];
      let d = "", started = false;
      const pts = [];
      v.forEach((value, i) => {
        if (value == null || isNaN(value)) return;
        const x = xAt(i), y = yAt(value);
        pts.push([x, y]);
        d += (started ? "L" : "M") + x.toFixed(1) + " " + y.toFixed(1) + " ";
        started = true;
      });
      if (!pts.length) return;
      if (s.area !== false) {
        svg += '<path d="' + d + "L" + pts[pts.length - 1][0].toFixed(1) + " " + (T + ph) + " L" + pts[0][0].toFixed(1) + " " + (T + ph) + ' Z" fill="url(#' + s._gid + ')"/>';
      }
      svg += '<path d="' + d.trim() + '" fill="none" stroke="' + s.color + '" stroke-width="' + (s.width || 2.2) + '" stroke-linejoin="round" stroke-linecap="round" ' + (s.dash ? 'stroke-dasharray="' + s.dash + '" ' : "") + 'vector-effect="non-scaling-stroke"/>';
      // last point marker
      const lp = pts[pts.length - 1];
      svg += '<circle cx="' + lp[0].toFixed(1) + '" cy="' + lp[1].toFixed(1) + '" r="3" fill="' + s.color + '" stroke="#0a1120" stroke-width="1.5"/>';
    });
    // hover elements (hidden initially)
    svg += '<line class="h-line" x1="0" y1="' + T + '" x2="0" y2="' + (T + ph) + '" stroke="#94a6c9" stroke-width="1" stroke-dasharray="3 3" opacity="0"/>';
    vals.forEach((v, si) => {
      svg += '<circle class="h-dot" data-si="' + si + '" r="4" fill="' + series[si].color + '" stroke="#0a1120" stroke-width="2" opacity="0"/>';
    });
    svg += '<rect class="h-area" x="' + L + '" y="' + T + '" width="' + pw + '" height="' + ph + '" fill="transparent" style="cursor:crosshair"/></svg>';
    svg += '<div class="chart-tip"></div>';
    container.innerHTML = svg;

    const svgEl = container.querySelector("svg");
    const tip = container.querySelector(".chart-tip");
    const line = svgEl.querySelector(".h-line");
    const dots = Array.from(svgEl.querySelectorAll(".h-dot"));
    const off = labels.length > n ? labels.length - n : 0;

    let hideTimer = null;
    function clearHide() {
      if (hideTimer) { clearTimeout(hideTimer); hideTimer = null; }
    }
    function hide() {
      clearHide();
      line.setAttribute("opacity", "0");
      dots.forEach((d) => d.setAttribute("opacity", "0"));
      tip.style.opacity = "0";
    }
    // Touch users get a few seconds to read the readout after lifting a finger.
    function hideSoon(ms) {
      clearHide();
      hideTimer = setTimeout(hide, ms == null ? 2600 : ms);
    }
    function show(ev) {
      clearHide();
      const rect = container.getBoundingClientRect();
      const cx = ev.clientX != null ? ev.clientX - rect.left : ev.x - rect.left;
      const ratio = Math.max(0, Math.min(1, (cx - (L / W) * rect.width) / ((pw / W) * rect.width)));
      const i = Math.round(ratio * (n - 1));
      const xv = xAt(i);
      line.setAttribute("x1", xv); line.setAttribute("x2", xv);
      line.setAttribute("opacity", ".8");
      vals.forEach((v, si) => {
        const d = dots[si];
        const value = v[i];
        if (value == null || isNaN(value)) { d.setAttribute("opacity", "0"); return; }
        d.setAttribute("cx", xv); d.setAttribute("cy", yAt(value)); d.setAttribute("opacity", "1");
      });
      let html;
      if (opts.tip) html = opts.tip(i);
      else {
        const ts = labels.length ? labels[Math.min(labels.length - 1, i + off)] : null;
        html = (ts ? '<span style="color:#94a6c9">' + TM.esc(TM.fmt.clock(ts)) + "</span><br>" : "") +
          series.map((s, si) => '<span style="color:' + s.color + '">●</span> ' + TM.esc(s.name) + ": <b>" + TM.esc(fmt(vals[si][i])) + (opts.unit || "") + "</b>").join("<br>");
      }
      tip.innerHTML = html;
      tip.style.opacity = "1";
      const tw = tip.offsetWidth || 140;
      const left = Math.max(tw / 2 + 4, Math.min(rect.width - tw / 2 - 4, (xv / W) * rect.width));
      const top = Math.max(46, ev.clientY != null ? ev.clientY - rect.top : rect.height * 0.35);
      tip.style.left = left + "px";
      tip.style.top = top + "px";
    }
    const area = svgEl.querySelector(".h-area");
    area.addEventListener("pointermove", show);
    area.addEventListener("pointerdown", (ev) => {
      show(ev);
      try { area.setPointerCapture(ev.pointerId); } catch (err) { /* ignore */ }
    });
    area.addEventListener("pointerup", (ev) => { if (ev.pointerType !== "mouse") hideSoon(); });
    area.addEventListener("pointercancel", () => hideSoon(0));
    area.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse" || ev.pointerType == null) hide(); });
    container.addEventListener("pointerleave", (ev) => { if (ev.pointerType === "mouse" || ev.pointerType == null) hide(); });
  };

  /** Ring gauge HTML. opts: {value, max, color, size, text, sub, track, glow} */
  TM.ringHTML = function (opts) {
    const size = opts.size || 164, sw = opts.stroke || Math.max(8, size * 0.075);
    const r = (size - sw) / 2, c = 2 * Math.PI * r;
    const frac = Math.max(0, Math.min(1, (opts.value || 0) / (opts.max || 1)));
    const col = opts.color || "#38bdf8";
    return '<div class="gauge' + (opts.small ? " sm" : "") + '" style="width:' + size + "px;height:" + size + "px;flex-basis:" + size + 'px">' +
      '<svg viewBox="0 0 ' + size + " " + size + '">' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + (opts.track || "rgba(255,255,255,.07)") + '" stroke-width="' + sw + '"/>' +
      '<circle cx="' + size / 2 + '" cy="' + size / 2 + '" r="' + r + '" fill="none" stroke="' + col + '" stroke-width="' + sw + '" stroke-linecap="round" stroke-dasharray="' + (c * frac).toFixed(1) + " " + c.toFixed(1) + '" style="filter:drop-shadow(0 0 6px ' + col + '88);transition:stroke-dasharray .6s ease"/>' +
      "</svg>" +
      '<div class="center"><b style="color:' + (opts.textColor || "#fff") + '">' + opts.text + "</b>" + (opts.sub ? "<span>" + opts.sub + "</span>" : "") + "</div></div>";
  };
})();
