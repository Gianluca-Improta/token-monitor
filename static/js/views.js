/* Token Monitor views (part 1): overview dashboard + tune/optimiser */
(function () {
  "use strict";
  const TM = window.TM, esc = TM.esc, num = TM.fmt.num, fmtGb = TM.fmt.gb;
  const t = (x) => (TM.t ? TM.t(x) : x);

  const STATE_TEXT = {
    idle: ["Waiting for a request", "The model is loaded and ready. Nothing is being generated right now."],
    generating: ["Generating tokens", "The model is writing a response right now."],
    processing: ["Reading the prompt", "The prompt is being processed before the first token is written."],
    busy: ["Busy", "The worker is handling something that is not a plain generation."],
  };
  const SEV = { good: "Good", tip: "Tip", info: "Info", warn: "Warning", critical: "Critical" };
  const REC_ICONS = { vram: "vram", kv: "kv", ctx: "ctx", speed: "speed", cpu: "cpu", ram: "ram", power: "power", gpu: "gpu", model: "model" };

  function stateMeta(s) {
    const up = s.up, live = s.live || {}, w = s.worker;
    if (!up) return { key: "down", label: "Server offline", color: "#fb7185", text: "llama.cpp is not answering", hint: "Start llama-server (Launcher tab) or check the target URL." };
    if (!w) return { key: "idle", label: "No model loaded", color: "#64769b", text: "No model loaded", hint: "The router loads a model on the next request, or pick one in Models & router." };
    const st = live.state || "idle";
    const map = {
      idle: { label: "Idle", color: "#38bdf8" }, generating: { label: "Generating", color: "#34d399" },
      processing: { label: "Reading prompt", color: "#fbbf24" }, busy: { label: "Busy", color: "#fbbf24" },
    };
    const m = map[st] || map.idle;
    return { key: st, label: m.label, color: m.color, text: (STATE_TEXT[st] || STATE_TEXT.idle)[0], hint: (STATE_TEXT[st] || STATE_TEXT.idle)[1] };
  }
  TM.stateMeta = stateMeta;

  function gpu0(s) { return s.gpu && s.gpu.available && s.gpu.gpus && s.gpu.gpus.length ? s.gpu.gpus[0] : null; }
  function barClass(p) { return p >= 90 ? "red" : p >= 75 ? "amber" : p >= 50 ? "" : "green"; }
  function sevLabel(sev) { return SEV[sev] || sev; }
  function recIcon(name) { return REC_ICONS[name] || "sparkles"; }
  TM.sevLabel = sevLabel;

  /* ------------------------------ recommendations ------------------------------ */
  function recActions(r, s) {
    const a = r.action;
    if (!a) return "";
    if (a.type === "apply_router") {
      const changes = JSON.stringify(a.changes || {});
      const canApply = !!s.router_ini && s.is_router;
      return (canApply ? '<button class="btn sm primary" data-action="apply-changes" data-changes="' + esc(changes) + '" data-label="' + esc(r.title) + '">' + esc(a.label || "Apply") + "</button>" : "") +
        '<button class="btn sm" data-action="copy-flags" data-changes="' + esc(changes) + '">' + TM.icon("copy") + "Copy flags</button>" +
        (canApply ? "" : '<span class="hint">No router preset found &mdash; use these flags with the Launcher.</span>');
    }
    if (a.type === "os_power_high") {
      return '<button class="btn sm" data-action="os-power-high">' + TM.icon("power") + esc(a.label || "Switch power plan") + "</button>";
    }
    if (a.type === "tab") {
      return '<button class="btn sm" data-action="goto" data-view="' + esc(a.tab) + '">' + TM.icon("chevron") + "Open " + esc(a.tab === "setup" ? "Launcher" : a.tab) + "</button>";
    }
    return "";
  }
  TM.recHTML = function (r, s, compact) {
    return '<div class="rec ' + esc(r.severity) + '">' +
      '<div class="ric">' + TM.icon(recIcon(r.icon)) + "</div>" +
      '<div class="rb"><div class="rt"><span class="sev">' + esc(sevLabel(r.severity)) + "</span> " + esc(r.title) + "</div>" +
      (compact ? "" : '<div class="rd">' + esc(r.detail) + "</div>") +
      (compact ? "" : '<div class="ra">' + recActions(r, s) + "</div>") +
      "</div></div>";
  };

  function flagsToText(changes, s) {
    const parts = [];
    if (changes.c != null) parts.push("-c " + changes.c);
    if (changes.ctk) parts.push("--cache-type-k " + changes.ctk);
    if (changes.ctv) parts.push("--cache-type-v " + changes.ctv);
    if (changes["n-cpu-moe"] != null) parts.push("--n-cpu-moe " + changes["n-cpu-moe"]);
    if (changes.t != null) parts.push("-t " + changes.t);
    if (changes.np != null) parts.push("-np " + changes.np);
    return parts.join(" ");
  }
  TM.flagsToText = flagsToText;

  /* ================================================================
   * OVERVIEW
   * ================================================================ */
  TM.renderOverview = function (s) {
    renderLive(s);
    renderScore(s);
    renderStats(s);
    renderEfficiency(s);
    renderHealth(s);
    TM.renderThroughputChart(s);
    TM.renderGpuChart(s);
    renderSystemChart(s);
    renderModel(s);
    renderAdvice(s);
    renderProcs(s);
    renderTests(s);
    renderSys(s);
  };

  function renderLive(s) {
    const st = stateMeta(s), live = s.live || {}, w = s.worker, g = gpu0(s);
    const hist = s.history || [];
    const peak = Math.max.apply(null, [0].concat(hist.map((h) => h.tok || 0)));
    const maxScale = TM.niceMax(Math.max(40, peak * 1.15, (live.tok_s || 0) * 1.1));
    const pct = Math.min(100, ((live.tok_s || 0) / maxScale) * 100);
    const proc = live.processing > 0;
    const total = live.prompt_total || 0, done = live.prompt_processed || 0;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("bolt") + '</span><h3>Live throughput</h3><div class="r"><span class="pill ' + (st.key === "generating" ? "on" : st.key === "processing" || st.key === "busy" ? "warn" : st.key === "down" ? "off" : "info") + '"><span class="dot ' + (st.key === "idle" ? "live" : st.key === "down" ? "down" : "busy") + '"></span>' + esc(st.label) + "</span></div></div>";
    html += '<div class="hero-live">';
    html += TM.ringHTML({ value: pct, max: 100, color: st.color, size: 164, text: (live.tok_s || 0).toFixed(1), sub: "tokens / sec" });
    html += '<div class="live-side">';
    html += '<div class="live-state"><span class="dot ' + (st.key === "down" ? "down" : st.key === "generating" ? "live" : st.key === "idle" ? "live" : "busy") + '"></span>' + esc(st.text) + "</div>";
    html += '<div class="hint">' + esc(st.hint) + "</div>";
    if (proc && total > 0) {
      const pp = Math.min(100, (done / total) * 100);
      html += '<div><div class="kv-row"><span>Prompt</span><b>' + num(done) + " / " + num(total) + ' tokens</b><span class="muted" style="margin-left:auto">' + pp.toFixed(0) + '%</span></div><div class="bar amber" style="margin-top:4px"><i style="width:' + pp + '%"></i></div></div>';
    }
    const ps = live.prompt_tok_s || 0;
    html += '<div class="live-mini">' +
      '<div><div class="n">' + (ps > 0 ? num(ps, 0) : "–") + '</div><div class="l">Prompt tok/s</div></div>';
    html += '<div><div class="n">' + num(live.decoded || 0) + '</div><div class="l">Decoded now</div></div>' +
      '<div><div class="n">' + (w ? TM.fmt.tok(w.ctx) : "–") + '</div><div class="l">Context</div></div>' +
      "</div>";
    html += "</div></div>";
    html += '<div class="kv-row" style="margin-top:12px"><span>Peak seen <b>' + peak.toFixed(1) + ' tok/s</b></span><span>·</span><span>Slot usage <b>' + (live.processing || 0) + "/" + (live.total_slots || (w ? w.slots_total : 0) || 0) + '</b></span>' + (w ? '<span>·</span><span>Model <b>' + esc(w.alias || w.name) + "</b></span>" : "") + "</div>";
    if (!s.up) html += '<div class="banner" style="margin-top:12px;margin-bottom:0">' + TM.icon("alert") + 'llama.cpp at <span class="mono">' + esc(s.root_url) + "</span> is not answering. Open the Launcher tab to start a server, or check the connection there.</div>";
    TM.setHTML("liveCard", html);
  }

  function renderScore(s) {
    const a = s.advisor || {}, score = a.score == null ? 0 : a.score;
    const col = score >= 90 ? "#34d399" : score >= 75 ? "#38bdf8" : score >= 55 ? "#fbbf24" : "#fb7185";
    const recs = a.recommendations || [];
    const cur = a.current, w = s.worker;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("sparkles") + '</span><h3>Tuning score</h3><div class="r"><span class="muted">' + esc(s.app ? "v" + s.app.version : "") + '</span></div></div>';
    html += '<div class="score-wrap">' + TM.ringHTML({ value: score, max: 100, color: col, size: 132, text: score, sub: a.label || "", small: false }) +
      '<div style="flex:1;min-width:170px">';
    const counts = { critical: 0, warn: 0, tip: 0, good: 0, info: 0 };
    recs.forEach((r) => { counts[r.severity] = (counts[r.severity] || 0) + 1; });
    html += '<div style="font-size:15px;font-weight:700;margin-bottom:4px">' + esc(a.label || "–") + "</div>";
    html += '<div class="hint" style="margin-bottom:9px">' + (w ? "Loaded <b>" + esc(w.alias || w.name) + "</b>" + (cur && cur.ctx ? " at " + TM.fmt.tok(cur.ctx) + " context" : "") : "Load a model to get hardware-specific advice.") + "</div>";
    html += '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
      (counts.warn + counts.critical ? '<span class="pill warn">' + (counts.warn + counts.critical) + " to fix</span>" : '<span class="pill on">No problems found</span>') +
      (counts.tip ? '<span class="pill info">' + counts.tip + " tip" + (counts.tip > 1 ? "s" : "") + "</span>" : "") +
      "</div></div></div>";
    const top = recs.filter((r) => r.severity === "warn" || r.severity === "critical").concat(recs.filter((r) => r.severity !== "warn" && r.severity !== "critical")).slice(0, 2);
    if (top.length) html += '<div style="margin-top:12px">' + top.map((r) => TM.recHTML(r, s, true)).join("") + "</div>";
    html += '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm primary" data-action="goto" data-view="tune">' + TM.icon("tune") + 'See all advice &amp; presets</button><button class="btn sm" data-action="quick-test">' + TM.icon("bolt") + "Speed test</button></div>";
    TM.setHTML("scoreCard", html);
  }

  function statTile(icon, k, v, unit, pct, subLeft, subRight, barCls) {
    return '<div class="stat"><div class="k">' + TM.icon(icon) + "<span>" + k + '</span></div><div class="v">' + v + (unit ? "<small>" + unit + "</small>" : "") + "</div>" +
      (pct != null ? '<div class="bar ' + (barCls || barClass(pct)) + '"><i style="width:' + Math.max(0, Math.min(100, pct)).toFixed(1) + '%"></i></div>' : "") +
      (subLeft || subRight ? '<div class="s"><span>' + (subLeft || "") + "</span><span>" + (subRight || "") + "</span></div>" : "") + "</div>";
  }

  function renderHealth(s) {
    const h = s.health;
    const wrap = TM.el("healthCard");
    if (!wrap) return;
    if (!h || !h.checks) {
      TM.setHTML(wrap, '<div class="card-h"><span class="ico">' + TM.icon("check") + '</span><h3>' + esc(t("Stack health")) + '</h3></div><div class="hint">' + esc(t("Health summary is not available from this server version.")) + "</div>");
      return;
    }
    const pill = h.score >= 90 ? "on" : h.score >= 55 ? "warn" : "off";
    let html = '<div class="card-h"><span class="ico">' + TM.icon("check") + '</span><h3>' + esc(t("Stack health")) + '</h3><div class="r"><span class="pill ' + pill + '">' + esc(t(h.grade)) + " · " + h.score + '/100</span><button class="btn sm" data-action="copy-diagnostics">' + TM.icon("copy") + esc(t("Copy diagnostics")) + "</button></div></div>";
    const meta = { ok: ["green", "check"], warn: ["amber", "alert"], bad: ["red", "x"], info: ["", "info"] };
    html += '<div class="health-grid">' + h.checks.map((c) => {
      const m = meta[c.status] || meta.info;
      return '<div class="health-row"><span class="health-dot ' + esc(c.status) + '"></span><div class="health-main"><b>' + esc(t(c.label)) + "</b>" + (c.hint ? '<span class="hint">' + esc(c.hint) + "</span>" : "") + '</div><span class="tag ' + m[0] + '">' + esc(c.value) + "</span></div>";
    }).join("") + "</div>";
    TM.setHTML(wrap, html);
  }

  function renderEfficiency(s) {
    const wrap = TM.el("efficiencyCard");
    if (!wrap) return;
    const live = s.live || {}, tot = s.totals || {}, w = s.worker;
    const cur = (s.advisor || {}).current || {}, meta = (s.advisor || {}).meta || {};
    const bk = cur.breakdown || {};
    const cachePct = live.prompt_total ? Math.min(100, ((live.prompt_cached || 0) / live.prompt_total) * 100) : null;
    const gpuExp = bk.gpu_experts_mb, cpuExp = bk.cpu_experts_mb;
    const expTotal = (gpuExp || 0) + (cpuExp || 0);
    let gpuPct = null;
    if (expTotal) gpuPct = (gpuExp / expTotal) * 100;
    else if (meta.is_moe && meta.block_count && cur.n_cpu_moe != null) gpuPct = Math.max(0, 100 - (cur.n_cpu_moe / meta.block_count) * 100);
    const layers = Math.max(0, Math.min(512, Number(meta.block_count) || 0));
    const cpuLayers = cur.n_cpu_moe != null ? Math.max(0, Math.min(layers, Number(cur.n_cpu_moe) || 0)) : (gpuPct != null && layers ? Math.round(layers * (1 - gpuPct / 100)) : 0);
    let html = '<div class="card-h"><span class="ico">' + TM.icon("bolt") + '</span><h3>' + esc(t("Efficiency")) + '</h3><div class="r"><span class="pill ' + (live.state === "generating" ? "on" : live.state === "processing" ? "warn" : "info") + '">' + esc(live.state || "idle") + "</span></div></div>";
    html += '<div class="eff-hero"><div><div class="eff-big">' + num(live.tok_s || 0, 1) + '<small>tok/s</small></div><div class="l" style="font-size:10px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-weight:700">' + esc(t("Decode")) + '</div></div><div class="eff-side">' +
      '<div><div class="n">' + (live.prompt_tok_s ? num(live.prompt_tok_s, 0) : "–") + '</div><div class="l">' + esc(t("Prefill tok/s")) + '</div></div>' +
      '<div><div class="n">' + (cachePct != null ? cachePct.toFixed(0) + "%" : "–") + '</div><div class="l">' + esc(t("Cache hit")) + '</div></div>' +
      '<div><div class="n">' + (live.processing || 0) + "/" + (live.total_slots || 0) + '</div><div class="l">' + esc(t("Slots busy")) + '</div></div>' +
      '<div><div class="n">' + (bk.kv_mb != null ? TM.fmt.mb(bk.kv_mb) : "–") + '</div><div class="l">' + esc(t("KV cache")) + '</div></div>' +
      "</div></div>";
    if (!w) {
      html += '<div class="hint">' + esc(t("Load a model to see the expert split and session totals.")) + "</div>";
    } else {
      html += '<div class="expert-wrap"><div style="flex:1;min-width:170px"><div class="kv-row" style="margin-bottom:6px"><b>' + esc(t("Experts")) + '</b><span class="muted">' + esc(t("GPU vs CPU")) + '</span>' + (gpuPct != null ? '<span style="margin-left:auto">' + (100 - gpuPct).toFixed(0) + "% " + esc(t("on CPU")) + "</span>" : "") + "</div>";
      if (layers) {
        html += '<div class="expert-grid">';
        for (let i = 0; i < layers; i++) html += '<span class="expert-cell' + (i < cpuLayers ? " cpu" : "") + '" title="' + esc(t("layer")) + " " + (i + 1) + '"></span>';
        html += "</div>";
      } else html += '<div class="hint">' + esc(t("No expert layout available for this model.")) + "</div>";
      html += '<div class="expert-legend" style="margin-top:7px"><span><i style="background:#38bdf8"></i>' + esc(t("GPU")) + (layers ? " · " + (layers - cpuLayers) : "") + '</span><span><i style="background:#fbbf24"></i>' + esc(t("CPU / RAM")) + (layers ? " · " + cpuLayers : "") + "</span></div></div></div>";
      html += '<div class="eff-totals">' +
        '<div><div class="n">' + TM.fmt.exact(tot.requests || 0) + '</div><div class="l">' + esc(t("Requests")) + '</div></div>' +
        '<div><div class="n">' + TM.fmt.tok(tot.prompt || 0) + '</div><div class="l">' + esc(t("Prompt tokens")) + '</div></div>' +
        '<div><div class="n">' + (tot.prompt ? ((tot.cached || 0) / tot.prompt * 100).toFixed(0) + "%" : "–") + '</div><div class="l">' + esc(t("Reused from cache")) + '</div></div>' +
        '<div><div class="n">' + TM.fmt.tok(tot.decoded || 0) + '</div><div class="l">' + esc(t("Tokens written")) + '</div></div>' +
        '<div><div class="n">' + num(tot.avg_tok_s || 0, 1) + '</div><div class="l">' + esc(t("Average tok/s")) + '</div></div>' +
        '<div><div class="n">' + num(tot.best_tok_s || 0, 1) + '</div><div class="l">' + esc(t("Best tok/s")) + '</div></div>' +
        '<div><div class="n">' + TM.fmt.uptime(tot.uptime_s || 0) + '</div><div class="l">' + esc(t("Session uptime")) + '</div></div>' +
        '<div><div class="n">' + (live.prompt_total ? Math.min(100, ((live.prompt_processed || 0) / Math.max(1, w.ctx || live.prompt_total)) * 100).toFixed(0) + "%" : "–") + '</div><div class="l">' + esc(t("Context used")) + '</div></div>' +
        "</div>";
    }
    TM.setHTML(wrap, html);
  }

  function renderStats(s) {
    const g = gpu0(s), w = s.worker, cur = (s.advisor || {}).current, meta = (s.advisor || {}).meta, flags = s.worker_flags || {};
    const tiles = [];
    if (g) {
      const p = g.mem_total_mb ? (g.mem_used_mb / g.mem_total_mb) * 100 : 0;
      tiles.push(statTile("vram", "GPU memory", fmtGb(g.mem_used_mb), "/ " + fmtGb(g.mem_total_mb), p, num(g.mem_free_mb, 0) + " MB free", p.toFixed(0) + "% used", p >= 92 ? "red" : p >= 82 ? "amber" : ""));
      tiles.push(statTile("speed", "GPU load", g.util_pct != null ? num(g.util_pct, 0) : "–", "%", g.util_pct, g.temp_c != null ? num(g.temp_c, 0) + " °C" : "", g.power_w != null ? num(g.power_w, 0) + " W" + (g.power_limit_w ? " / " + num(g.power_limit_w, 0) + " W" : "") : "", (g.temp_c || 0) >= 83 ? "red" : (g.temp_c || 0) >= 75 ? "amber" : "green"));
    } else {
      tiles.push(statTile("vram", "GPU memory", "n/a", "", null, "No NVIDIA telemetry", "", ""));
      tiles.push(statTile("speed", "GPU load", "n/a", "", null, "nvidia-smi not found", "", ""));
    }
    const ram = s.ram || {};
    tiles.push(statTile("ram", "System RAM", num(ram.used_gb, 1), "/ " + num(ram.total_gb, 1) + " GB", ram.used_pct, num(Math.max(0, (ram.total_gb || 0) - (ram.used_gb || 0)), 1) + " GB free", (ram.used_pct || 0).toFixed(0) + "% used"));
    const sys = s.system || {};
    tiles.push(statTile("cpu", "CPU load", num(s.cpu_pct || 0, 0), "%", s.cpu_pct || 0, (sys.physical_cores || "?") + " cores / " + (sys.logical_cores || "?") + " threads", "", "violet"));
    if (w) {
      const native = (meta && meta.native_context) || 0;
      const ctxPct = native ? Math.min(100, (w.ctx / native) * 100) : null;
      tiles.push(statTile("ctx", "Context window", TM.fmt.tok(w.ctx), "tokens", ctxPct, native ? "of " + TM.fmt.tok(native) + " native" : (w.ftype || ""), ctxPct != null ? ctxPct.toFixed(0) + "% of native" : "", "violet"));
      const kvType = (flags.cache_k || cur && cur.kv_type || "–").toUpperCase();
      const kvMb = cur && cur.breakdown ? cur.breakdown.kv_mb : null;
      tiles.push(statTile("kv", "KV cache", kvType, "", null, kvMb != null ? "~" + TM.fmt.mb(kvMb) + " at this context" : "cache precision", (flags.cache_k && flags.cache_v && flags.cache_k !== flags.cache_v) ? "K/V differ" : "", ""));
      const ncm = cur ? cur.n_cpu_moe : (flags.n_cpu_moe != null ? Number(flags.n_cpu_moe) : null);
      const bc = meta && meta.block_count;
      const isMoe = meta && meta.is_moe;
      if (isMoe && bc) {
        const pct = (ncm / bc) * 100;
        const gpuExp = cur && cur.breakdown ? fmtGb(cur.breakdown.gpu_experts_mb) : "–";
        tiles.push(statTile("model", "Experts on CPU", (ncm != null ? ncm : "?") + " / " + bc, "layers", pct, gpuExp + " of experts on GPU", pct.toFixed(0) + "% on CPU", "amber"));
      } else {
        const metaInfo = meta || {};
        tiles.push(statTile("model", "Model type", isMoe === false ? "Dense" : (flags.n_gpu_layers ? flags.n_gpu_layers + " layers" : "–"), "", null, metaInfo.quant || w.ftype || "", "all layers on GPU", ""));
      }
    } else {
      tiles.push(statTile("ctx", "Context window", "–", "", null, "no model loaded", "", ""));
      tiles.push(statTile("kv", "KV cache", "–", "", null, "no model loaded", "", ""));
      tiles.push(statTile("model", "Model", "–", "", null, s.up ? "click a model to load" : "server offline", "", ""));
    }
    const d = s.disk || {};
    tiles.push(statTile("disk", "Disk", num(d.free_gb, 0), "GB free", d.used_pct, "of " + num(d.total_gb, 0) + " GB on " + (d.path || ""), (d.used_pct || 0).toFixed(0) + "% used"));
    TM.setHTML("statTiles", tiles.join(""));
  }

  TM.renderThroughputChart = function (s) {
    const wrap = TM.el("chartThroughput");
    if (!wrap) return;
    const tab = TM.state.ui.chartTab || "gen";
    const hist = s.history || [];
    let series = [];
    if (tab === "gen") series = [{ name: "Generation tok/s", color: "#38bdf8", values: hist.map((h) => h.tok) }];
    else if (tab === "prompt") series = [{ name: "Prompt tok/s", color: "#a78bfa", values: hist.map((h) => h.prompt) }];
    else series = [{ name: "Generation tok/s", color: "#38bdf8", values: hist.map((h) => h.tok) }, { name: "Prompt tok/s", color: "#a78bfa", values: hist.map((h) => h.prompt), area: false }];
    const legend = tab === "both" ? '<span class="legend"><span><i style="background:#38bdf8"></i>Generation</span><span><i style="background:#a78bfa"></i>Prompt</span></span>' : '<span class="muted" style="font-size:11.5px">' + (tab === "gen" ? "new tokens per second" : "prompt tokens per second") + "</span>";
    TM.setHTML(wrap, '<div class="card-h"><span class="ico">' + TM.icon("speed") + '</span><h3>Throughput over time</h3><div class="r"><div class="seg"><button data-chart-tab="gen" class="' + (tab === "gen" ? "active" : "") + '">tok/s</button><button data-chart-tab="prompt" class="' + (tab === "prompt" ? "active" : "") + '">Prompt</button><button data-chart-tab="both" class="' + (tab === "both" ? "active" : "") + '">Both</button></div></div></div>' +
      '<div class="chart-wrap" id="throughputPlot"></div><div style="margin-top:8px" class="legend">' + legend + '<span class="muted" style="margin-left:auto">last 5 minutes · 1s samples</span></div>');
    TM.chart(wrap.querySelector("#throughputPlot"), {
      series, labels: hist.map((h) => h.t), height: 200, unit: " tok/s",
      fmt: (v) => (Math.abs(v) >= 100 ? Math.round(v) + "" : v.toFixed(v < 10 ? 1 : 0)),
      empty: s.up ? (s.worker ? "Collecting samples…" : "Load a model to see throughput.") : "Waiting for llama.cpp…",
      aria: "Throughput over time",
    });
  };

  TM.renderGpuChart = function (s) {
    const wrap = TM.el("chartVram");
    if (!wrap) return;
    const tab = TM.state.ui.gpuTab || "vram";
    const g = gpu0(s), hist = s.history || [];
    const seg = '<div class="seg"><button data-gpu-tab="vram" class="' + (tab === "vram" ? "active" : "") + '">VRAM</button><button data-gpu-tab="util" class="' + (tab === "util" ? "active" : "") + '">GPU load</button><button data-gpu-tab="temp" class="' + (tab === "temp" ? "active" : "") + '">Temp</button></div>';
    let series = [], refs = [], yMax, fmt;
    if (tab === "vram") {
      series = [{ name: "VRAM used", color: "#818cf8", values: hist.map((h) => (h.vram_used == null ? null : h.vram_used / 1024)) }];
      yMax = g ? g.mem_total_mb / 1024 : undefined;
      fmt = (v) => v.toFixed(1) + "G";
      if (g) refs = [{ v: yMax, color: "#fb7185", label: "total " + fmtGb(g.mem_total_mb) + " GB" }];
    } else if (tab === "util") {
      series = [{ name: "GPU load", color: "#34d399", values: hist.map((h) => h.gpu_util) }];
      yMax = 100; fmt = (v) => Math.round(v) + "%"; refs = [{ v: 100, color: "#fb7185", label: "100%" }];
    } else {
      series = [{ name: "GPU temp", color: "#fbbf24", values: hist.map((h) => h.temp) }];
      yMax = 100; fmt = (v) => Math.round(v) + "°C"; refs = [{ v: 85, color: "#fb7185", label: "85 °C" }];
    }
    const summary = g ? '<span class="legend"><span><i style="background:#818cf8"></i>' + fmtGb(g.mem_used_mb) + " / " + fmtGb(g.mem_total_mb) + '</span><span><i style="background:#34d399"></i>' + num(g.util_pct, 0) + '% load</span><span><i style="background:#fbbf24"></i>' + (g.temp_c != null ? num(g.temp_c, 0) + " °C" : "–") + "</span></span>" : "";
    TM.setHTML(wrap, '<div class="card-h"><span class="ico">' + TM.icon("gpu") + '</span><h3>GPU telemetry</h3><div class="r">' + seg + '</div></div>' +
      (g ? '<div class="chart-wrap" id="gpuPlot"></div><div style="margin-top:8px">' + summary + '</div>' : '<div class="chart-empty">No NVIDIA GPU telemetry available on this machine. CPU, RAM and throughput charts still work.</div>'));
    if (g) TM.chart(wrap.querySelector("#gpuPlot"), {
      series, labels: hist.map((h) => h.t), height: 200, yMax, yMin: tab === "temp" ? 20 : 0, fmt, refs,
      unit: tab === "vram" ? " GB" : tab === "util" ? "%" : " °C", aria: "GPU telemetry over time",
      tip: (i) => { const h = hist[i] || {}; return "<b>" + TM.fmt.clock(h.t) + "</b><br>" + (h.vram_used != null ? "VRAM: <b>" + fmtGb(h.vram_used) + "</b><br>" : "") + (h.gpu_util != null ? "GPU load: <b>" + num(h.gpu_util, 0) + "%</b><br>" : "") + (h.temp != null ? "Temp: <b>" + num(h.temp, 0) + " °C</b>" : ""); },
    });
  };

  function renderSystemChart(s) {
    const hist = s.history || [];
    const wrap = TM.setHTML("chartSystem", '<div class="card-h"><span class="ico">' + TM.icon("cpu") + '</span><h3>CPU &amp; RAM over time</h3><div class="r"><span class="legend"><span><i style="background:#a78bfa"></i>CPU</span><span><i style="background:#34d399"></i>RAM</span></span></div></div>' +
      '<div class="chart-wrap" id="systemPlot"></div><div class="hint" style="margin-top:8px">Whole-computer load. High CPU while generating is expected: offloaded experts run there.</div>');
    TM.chart(wrap.querySelector("#systemPlot"), {
      series: [{ name: "CPU", color: "#a78bfa", values: hist.map((h) => h.cpu) }, { name: "RAM", color: "#34d399", values: hist.map((h) => h.ram) }],
      labels: hist.map((h) => h.t), height: 190, yMin: 0, yMax: 100, fmt: (v) => Math.round(v) + "%", unit: "%", aria: "CPU and RAM over time",
    });
  }

  function renderModel(s) {
    const w = s.worker, flags = s.worker_flags || {}, meta = (s.advisor || {}).meta, cur = (s.advisor || {}).current;
    const wrap = TM.el("modelCard");
    if (!w) {
      TM.setHTML(wrap, '<div class="card-h"><span class="ico">' + TM.icon("model") + '</span><h3>Loaded model</h3></div><div class="chart-empty">' + (s.up ? "No model is loaded right now. It will load on the next request, or pick one below." : "llama.cpp is not answering.") + '</div>' + (s.up ? '<div style="margin-top:10px"><button class="btn sm primary" data-action="goto" data-view="models">' + TM.icon("box") + "Choose a model</button></div>" : '<div style="margin-top:10px"><button class="btn sm primary" data-action="goto" data-view="run">' + TM.icon("play") + "Open Launcher</button></div>"));
      return;
    }
    const native = meta && meta.native_context;
    const kv = flags.cache_k || (cur && cur.kv_type) || "–";
    const kvv = flags.cache_v || kv;
    const ncm = flags.n_cpu_moe != null ? flags.n_cpu_moe : (cur ? cur.n_cpu_moe : null);
    const isMoe = meta && meta.is_moe;
    const mods = w.modalities || {};
    const modList = Object.keys(mods).filter((k) => mods[k]);
    const tags = [];
    if (meta && meta.quant) tags.push('<span class="tag">' + esc(meta.quant) + "</span>");
    if (meta && meta.arch) tags.push('<span class="tag">' + esc(meta.arch) + "</span>");
    if (isMoe) tags.push('<span class="tag amber">MoE ' + (meta.expert_used_count || "?") + "/" + (meta.expert_count || "?") + " experts</span>");
    else if (meta) tags.push('<span class="tag">Dense</span>');
    if (mods.vision) tags.push('<span class="tag green">Vision</span>');
    if (mods.video) tags.push('<span class="tag green">Video</span>');
    if (mods.audio) tags.push('<span class="tag green">Audio</span>');
    if (w.is_sleeping) tags.push('<span class="tag amber">Sleeping</span>');
    let html = '<div class="card-h"><span class="ico">' + TM.icon("model") + '</span><h3>Loaded model</h3><div class="r"><span class="pill on"><span class="dot live"></span>' + esc(w.alias || "active") + '</span></div></div>';
    html += '<div style="font-size:16px;font-weight:700;margin-bottom:3px;overflow-wrap:anywhere">' + esc(w.alias || w.name) + "</div>";
    html += '<div class="hint mono" style="margin-bottom:8px;font-size:11px">' + esc(w.name) + "</div>";
    html += '<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:12px">' + tags.join("") + "</div>";
    const kvs = [
      ["Context", TM.fmt.tok(w.ctx) + (native ? ' <span class="muted">/ ' + TM.fmt.tok(native) + " native</span>" : "")],
      ["KV cache", esc(String(kv).toUpperCase()) + (kvv !== kv ? " / " + esc(String(kvv).toUpperCase()) : "") + (cur && cur.breakdown ? ' <span class="muted">~' + TM.fmt.mb(cur.breakdown.kv_mb) + "</span>" : "")],
      [isMoe ? "Experts on CPU" : "Threads", isMoe ? (ncm != null ? esc(String(ncm)) + " / " + (meta.block_count || "?") + " layers" : "–") : esc(String(flags.threads || "auto")) + " threads"],
      ["Port", '<span class="mono">' + esc(String(w.port)) + "</span>"],
      ["Parallel slots", esc(String(flags.parallel || w.slots_total || 1))],
      ["Build", '<span class="mono">' + esc(w.build || "–") + "</span>"],
    ];
    html += '<div class="kv">' + kvs.map((p) => '<div><div class="l">' + p[0] + '</div><div class="v">' + p[1] + "</div></div>").join("") + "</div>";
    html += '<div style="margin-top:12px"><div class="l" style="font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-weight:700;margin-bottom:4px">Model file</div><div class="code" style="font-size:10.5px">' + esc(w.path) + "</div></div>";
    html += '<div style="margin-top:10px;display:flex;gap:7px;flex-wrap:wrap"><button class="btn sm" data-action="open-folder" data-which="model">' + TM.icon("folder") + 'Show in folder</button><button class="btn sm" data-action="copy-text" data-text="' + esc(w.path) + '">' + TM.icon("copy") + 'Copy path</button><button class="btn sm" data-action="unload">' + TM.icon("eject") + "Unload</button></div>";
    TM.setHTML(wrap, html);
  }

  function renderAdvice(s) {
    const a = s.advisor || {}, recs = a.recommendations || [];
    let html = '<div class="card-h"><span class="ico">' + TM.icon("sparkles") + '</span><h3>Advisor</h3><div class="r"><span class="pill ' + (a.score >= 90 ? "on" : a.score >= 55 ? "warn" : "off") + '">' + esc(a.label || "–") + ' · ' + (a.score == null ? 0 : a.score) + '/100</span></div></div>';
    if (!recs.length) html += '<div class="hint">Nothing to report yet.</div>';
    else html += recs.slice(0, 3).map((r) => TM.recHTML(r, s, true)).join("");
    html += '<div style="margin-top:10px"><button class="btn sm" data-action="goto" data-view="tune">' + TM.icon("tune") + "Open Tune &amp; optimise</button></div>";
    TM.setHTML("adviceCard", html);
  }

  function renderProcs(s) {
    const procs = s.llama_processes || [], tops = s.top_processes || [];
    const w = s.worker;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("cpu") + '</span><h3>Processes</h3><div class="r"><span class="muted">llama.cpp &amp; top memory users</span></div></div>';
    if (procs.length) {
      html += procs.map((p) => {
        let role = "llama-server";
        if ((p.cmdline_str || "").includes("--models-preset")) role = "router";
        else if (w && (p.ports || []).includes(w.port)) role = "worker · " + esc(w.alias || "");
        else if (p.pid === ((s.launcher || {}).launched || {}).pid) role = "launched";
        return '<div class="proc-row"><span class="nm mono">PID ' + esc(p.pid) + (p.ports && p.ports.length ? " · :" + esc(p.ports.join(", :")) : "") + '</span><span><span class="tag' + (role === "router" ? " amber" : role.startsWith("worker") ? " green" : "") + '">' + role + '</span></span><span class="mem">' + (p.mem_mb ? TM.fmt.mb(p.mem_mb) : "–") + "</span></div>";
      }).join("");
    } else html += '<div class="hint" style="margin-bottom:8px">No llama-server processes are visible.</div>';
    if (tops.length) {
      const max = Math.max.apply(null, tops.map((t) => t.ram_mb || 0)) || 1;
      html += '<div style="height:1px;background:var(--line);margin:10px 0"></div><div class="l" style="font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-weight:700;margin-bottom:6px">Top memory users (other apps)</div>';
      html += tops.slice(0, 6).map((t) => '<div class="proc-row"><span class="nm" title="' + esc(t.name) + '">' + esc(t.name) + '</span><span class="bar"><i style="width:' + Math.max(2, ((t.ram_mb || 0) / max) * 100).toFixed(0) + '%"></i></span><span class="mem">' + TM.fmt.mb(t.ram_mb) + "</span></div>").join("");
      html += '<div class="hint" style="margin-top:6px">Closing heavy background apps frees RAM for offloaded experts.</div>';
    }
    TM.setHTML("procsCard", html);
  }

  function renderTests(s) {
    const tests = (s.last_tests || []).slice().reverse();
    const busy = TM.state.busy === "speedtest";
    let html = '<div class="card-h"><span class="ico">' + TM.icon("bolt") + '</span><h3>' + esc(t("Speed tests")) + '</h3><div class="r"><span class="muted">' + (tests.length ? esc(t("latest first")) : "") + '</span>' +
      (tests.length ? '<button class="btn sm" data-action="receipt-copy" title="' + esc(t("Copy the latest result as a Markdown receipt")) + '">' + TM.icon("copy") + esc(t("Receipt")) + '</button><button class="btn sm" data-action="receipt-save" title="' + esc(t("Download the latest result as an SVG card")) + '">' + TM.icon("download") + esc(t("Card")) + "</button>" : "") +
      '<button class="btn sm primary' + (busy ? " busy" : "") + '" data-action="quick-test">' + (busy ? "" : TM.icon("bolt")) + (busy ? esc(t("Running…")) : esc(t("Run speed test"))) + "</button></div></div>";
    if (!tests.length) {
      html += '<div class="hint">No speed test yet. The test sends one short prompt (160 output tokens by default) and reports output tokens per second. The first run after loading a model includes load time and is tagged <span class="tag amber">cold</span>.</div>';
      TM.setHTML("testsCard", html);
      return;
    }
    const max = Math.max.apply(null, tests.map((t) => t.tok_s || 0)) || 1;
    html += '<div class="table-wrap"><table class="table"><thead><tr><th>Time</th><th>Model</th><th class="num">Speed</th><th class="num">Tokens</th><th class="num">Seconds</th><th class="num">Prompt tok/s</th></tr></thead><tbody>';
    tests.slice(0, 10).forEach((t) => {
      html += "<tr><td class=\"nowrap\">" + esc(t.time || TM.fmt.clock(t.ts)) + (t.cold ? ' <span class="tag amber">cold</span>' : "") + "</td><td>" + esc(t.model || "–") + '</td><td class="num"><b>' + num(t.tok_s, 1) + ' tok/s</b><div class="bar" style="margin-top:4px;width:90px;margin-left:auto"><i style="width:' + ((t.tok_s / max) * 100).toFixed(0) + '%"></i></div></td><td class="num">' + esc(t.completion) + '</td><td class="num">' + num(t.seconds, 1) + '</td><td class="num">' + (t.prompt_tok_s != null ? num(t.prompt_tok_s, 1) : "–") + "</td></tr>";
    });
    html += "</tbody></table></div>";
    TM.setHTML("testsCard", html);
  }

  function renderSys(s) {
    const sys = s.system || {}, g = gpu0(s), pp = s.power_plan;
    const isWin = /Windows/i.test(sys.os || "");
    const high = pp && /high performance|ultimate/i.test(pp);
    let html = '<div class="card-h"><span class="ico">' + TM.icon("cpu") + '</span><h3>System &amp; app</h3><div class="r"><span class="muted">' + esc(s.app ? s.app.name + " v" + s.app.version : "") + " · up " + TM.fmt.uptime(s.uptime_s) + "</span></div></div>";
    html += '<div class="kv wide">' +
      '<div><div class="l">CPU</div><div class="v">' + esc(sys.cpu_name || "–") + '</div><div class="hint">' + (sys.physical_cores || "?") + " cores · " + (sys.logical_cores || "?") + " threads</div></div>" +
      '<div><div class="l">GPU</div><div class="v">' + (g ? esc(g.name) : "No NVIDIA telemetry") + "</div>" + (g ? '<div class="hint">' + fmtGb(g.mem_total_mb) + " VRAM · " + (g.power_limit_w ? num(g.power_limit_w, 0) + " W limit" : "") + "</div>" : '<div class="hint">AMD / Intel / Apple still run the rest</div>') + "</div>" +
      '<div><div class="l">Operating system</div><div class="v">' + esc(sys.os || "–") + '</div><div class="hint">' + esc(sys.arch || "") + " · Python " + esc(sys.python || "–") + "</div></div>" +
      '<div><div class="l">Power plan</div><div class="v">' + (pp ? esc(pp) + (high ? ' <span class="tag green">fast</span>' : "") : isWin ? "–" : "n/a on this OS") + "</div>" + (isWin && pp && !high ? '<div style="margin-top:5px"><button class="btn sm" data-action="os-power-high">' + TM.icon("power") + "High performance</button></div>" : "") + "</div>" +
      '<div><div class="l">Host</div><div class="v">' + esc(sys.hostname || "–") + '</div><div class="hint">dashboard at ' + esc(s.root_url || "") + "</div></div>" +
      '<div><div class="l">Disk</div><div class="v">' + num((s.disk || {}).free_gb, 0) + " GB free</div><div class=\"hint\">of " + num((s.disk || {}).total_gb, 0) + " GB</div></div>" +
      '<div><div class="l">Router preset file</div><div class="v mono" style="font-size:11px">' + (s.router_ini ? esc(s.router_ini) : "not in router mode") + "</div>" + (s.router_ini ? '<div style="margin-top:5px"><button class="btn sm" data-action="open-folder" data-which="router_ini">' + TM.icon("folder") + "Open folder</button></div>" : "") + "</div>" +
      '<div><div class="l">Snapshot</div><div class="v">' + TM.fmt.clock(s.ts) + '</div><div class="hint">live from llama.cpp · 1s sampling</div></div>' +
      "</div>";
    TM.setHTML("sysCard", html);
  }

  /* ================================================================
   * TUNE
   * ================================================================ */
  TM.renderTune = function (s) {
    renderTuneTop(s);
    renderTuneRecs(s);
    renderTunePresets(s);
    TM.renderTuneCustom(s);
    renderTuneFacts(s);
  };

  function renderTuneTop(s) {
    const a = s.advisor || {}, cur = a.current, g = gpu0(s), w = s.worker, meta = a.meta;
    const wrap = TM.el("tuneTop");
    if (!s.up) {
      TM.setHTML(wrap, '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("alert") + '</span><h3>Not connected</h3></div><div class="hint" style="margin-bottom:10px">The tuning advisor needs a running llama.cpp server. Start one from the Launcher tab, then come back.</div><button class="btn sm primary" data-action="goto" data-view="run">' + TM.icon("play") + "Open Launcher</button></div>");
      return;
    }
    if (!w || !cur || !g || !meta) {
      const why = !w ? "No model is loaded right now." : !g ? "No NVIDIA GPU telemetry on this machine, so VRAM-based tuning is unavailable. RAM, KV and context advice still appears below once a model is loaded." : "The GGUF metadata could not be read for this model.";
      TM.setHTML(wrap, '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("tune") + '</span><h3>Current configuration</h3></div><div class="hint">' + esc(why) + '</div><div style="margin-top:10px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-action="goto" data-view="models">' + TM.icon("box") + "Load a model</button><button class=\"btn sm\" data-action=\"goto\" data-view=\"run\">" + TM.icon("play") + "Launcher</button></div></div>");
      return;
    }
    const score = a.score || 0;
    const col = score >= 90 ? "#34d399" : score >= 75 ? "#38bdf8" : score >= 55 ? "#fbbf24" : "#fb7185";
    const b = cur.breakdown || {};
    const totalEst = (b.nonexpert_mb || 0) + (b.gpu_experts_mb || 0) + (b.kv_mb || 0) + (b.mmproj_mb || 0) || 1;
    const segs = [
      ["Non-expert weights", b.nonexpert_mb || 0, "#38bdf8"],
      ["GPU experts", b.gpu_experts_mb || 0, "#818cf8"],
      ["KV cache", b.kv_mb || 0, "#34d399"],
      ["Vision projector", b.mmproj_mb || 0, "#f472b6"],
    ];
    const free = g.mem_free_mb || 0, usedPct = g.mem_total_mb ? (g.mem_used_mb / g.mem_total_mb) * 100 : 0;
    let html = '<div class="card"><div class="score-wrap">' +
      TM.ringHTML({ value: score, max: 100, color: col, text: score, sub: a.label || "" }) +
      '<div style="flex:1;min-width:230px">' +
      '<div style="font-size:17px;font-weight:700;margin-bottom:4px">' + esc(w.alias || w.name) + ' <span class="tag ' + (score >= 90 ? "green" : score >= 55 ? "amber" : "red") + '">' + esc(a.label || "") + "</span></div>" +
      '<div class="hint" style="margin-bottom:10px">' + esc(meta.name || w.name) + " · " + esc(meta.quant || w.ftype || "") + " · " + esc(meta.arch || "") + (meta.native_context ? " · native " + TM.fmt.tok(meta.native_context) + " context" : "") + "</div>" +
      '<div style="display:flex;gap:7px;flex-wrap:wrap">' +
      '<span class="chip"><b>Context</b> ' + TM.fmt.tok(cur.ctx) + "</span>" +
      '<span class="chip"><b>KV</b> ' + esc(String(cur.kv_type).toUpperCase()) + "</span>" +
      (meta.is_moe ? '<span class="chip"><b>n-cpu-moe</b> ' + esc(String(cur.n_cpu_moe)) + " / " + meta.block_count + "</span>" : '<span class="chip"><b>Dense model</b> all layers on GPU</span>') +
      (cur.threads ? '<span class="chip"><b>Threads</b> ' + esc(String(cur.threads)) + "</span>" : "") +
      '<span class="chip"><b>Free VRAM</b> ' + num(free, 0) + " MB</span>" +
      "</div></div></div>";
    html += '<div style="height:1px;background:var(--line);margin:15px 0"></div>';
    html += '<div class="kv-row" style="margin-bottom:7px"><b>Where VRAM goes (estimate)</b><span class="muted" style="margin-left:auto">model ≈ ' + fmtGb(b.total_mb || cur.est_mb || 0) + ' · measured ' + fmtGb(g.mem_used_mb) + ' / ' + fmtGb(g.mem_total_mb) + "</span></div>";
    html += '<div class="stack">' + segs.filter((x) => x[1] > 0).map((x) => '<i style="width:' + ((x[1] / totalEst) * 100).toFixed(1) + "%;background:" + x[2] + '" title="' + esc(x[0]) + '"></i>').join("") + "</div>";
    html += '<div class="legend" style="margin-top:8px">' + segs.map((x) => '<span><i style="background:' + x[2] + '"></i>' + esc(x[0]) + ' <b style="color:var(--fg)">' + TM.fmt.mb(x[1]) + "</b></span>").join("") + "</div>";
    html += '<div style="margin-top:12px"><div class="kv-row"><span>GPU memory in use (all apps)</span><b style="margin-left:auto">' + fmtGb(g.mem_used_mb) + " / " + fmtGb(g.mem_total_mb) + ' (' + usedPct.toFixed(0) + "%)</b></div><div class=\"bar " + barClass(usedPct) + '" style="margin-top:4px"><i style="width:' + usedPct.toFixed(1) + '%"></i></div><div class="hint" style="margin-top:5px">Estimate from GGUF tensor sizes; weights + KV + projector. The gap to measured usage is CUDA context and compute buffers (~1–2 GB), which is why predictions are anchored to the free VRAM measured right now. Keep around 0.9 GB free for desktop apps.</div></div>';
    html += "</div>";
    TM.setHTML(wrap, html);
  }

  function renderTuneRecs(s) {
    const a = s.advisor || {}, recs = a.recommendations || [];
    let html = '<div class="card-h"><span class="ico">' + TM.icon("sparkles") + '</span><h3>Recommendations</h3><div class="r"><span class="muted">' + recs.length + " finding" + (recs.length === 1 ? "" : "s") + "</span></div></div>";
    if (!recs.length) html += '<div class="hint">No recommendations: this setup looks healthy.</div>';
    else html += recs.map((r) => TM.recHTML(r, s, false)).join("");
    if (!s.is_router) html += '<div class="banner" style="margin:12px 0 0">' + TM.icon("info") + 'Editing presets automatically needs llama.cpp in router mode (started with <span class="mono">--models-preset</span>). For a single server, copy the flags into the Launcher.</div>';
    TM.setHTML("tuneRecs", html);
  }

  function renderTunePresets(s) {
    const a = s.advisor || {}, presets = a.presets || [], cur = a.current;
    const wrap = TM.el("tunePresets");
    if (!presets.length) { TM.setHTML(wrap, ""); return; }
    const rec = presets.find((p) => p.id === "balanced" && p.feasible && !p.is_current) || presets.find((p) => p.feasible && !p.is_current);
    let html = '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("rocket") + '</span><h3>One-click presets</h3><div class="r"><span class="muted">applies to the ' + esc(s.alias || "active") + " preset in " + esc(TM.fmt.base(s.router_ini || "router.ini")) + "</span></div></div>";
    html += '<div class="presets">';
    presets.forEach((p) => {
      const tags = (p.is_current ? '<span class="tag green">Current</span>' : "") + (p.id === (rec && rec.id) ? '<span class="tag">Recommended</span>' : "") + (!p.feasible ? '<span class="tag red">Tight</span>' : "");
      html += '<div class="preset ' + (p.is_current ? "cur " : "") + (p.id === (rec && rec.id) ? "reco" : "") + '">' +
        "<h4>" + esc(p.label) + " " + tags + "</h4>" +
        '<div class="desc">' + esc(p.desc) + "</div>" +
        '<div class="specs">' +
        "<div><span>Context</span><b>" + TM.fmt.exact(p.ctx) + "</b></div>" +
        "<div><span>KV cache</span><b>" + esc(String(p.kv_type).toUpperCase()) + " · " + TM.fmt.mb(p.kv_mb) + "</b></div>" +
        "<div><span>" + (p.n_cpu_moe != null ? "n-cpu-moe" : "Expert offload") + "</span><b>" + (p.feasible ? esc(String(p.n_cpu_moe)) + " layers to CPU" : "needs too much VRAM") + "</b></div>" +
        "<div><span>Predicted free</span><b style=\"color:" + (p.predicted_free_mb >= 900 ? "var(--green)" : p.predicted_free_mb >= 500 ? "var(--amber)" : "var(--red)") + '">' + Math.round(p.predicted_free_mb) + " MB</b></div>" +
        "</div>" +
        '<div class="go">' + (p.feasible && !p.is_current
          ? '<button class="btn sm primary" data-action="apply-preset" data-preset="' + esc(p.id) + '">' + TM.icon("check") + "Apply</button>"
          : p.is_current ? '<button class="btn sm" disabled>' + TM.icon("check") + "In use</button>" : '<button class="btn sm" disabled>Not enough VRAM</button>') +
        '<button class="btn sm ghost" data-action="copy-flags" data-changes="' + esc(JSON.stringify(p.changes)) + '" title="Copy llama-server flags">' + TM.icon("copy") + "</button></div>" +
        "</div>";
    });
    html += "</div>";
    html += '<div class="hint" style="margin-top:11px">Applying writes <span class="mono">c</span>, <span class="mono">ctk</span>, <span class="mono">ctv</span> and <span class="mono">n-cpu-moe</span> into the router preset after making a timestamped backup, then restarts the router. The model reloads automatically (may take a moment for big files). "Predicted free" is the VRAM expected to remain free for other apps after loading.</div></div>';
    TM.setHTML(wrap, html);
  }

  TM.renderTuneCustom = function (s) {
    const wrap = TM.el("tuneCustom");
    const a = s.advisor || {}, meta = a.meta, cur = a.current, w = s.worker;
    if (!w || !cur || !meta || !gpu0(s)) { TM.setHTML(wrap, ""); return; }
    const key = [w.alias, meta.block_count, meta.native_context, cur.ctx, cur.kv_type, cur.n_cpu_moe, s.router_ini || ""].join("|");
    if (wrap.dataset.key === key) { if (TM.updateCustomEstimate) TM.updateCustomEstimate(); return; }
    wrap.dataset.key = key;
    const native = Math.min(meta.native_context || 1048576, 4194304);
    const ctxOpts = [8192, 16384, 32768, 65536, 131072, 196608, 262144, 393216, 524288, 786432, 1048576, 2097152, 4194304].filter((v) => v <= native);
    if (!ctxOpts.includes(cur.ctx) && cur.ctx <= native) ctxOpts.push(cur.ctx);
    ctxOpts.sort((x, y) => x - y);
    const kvOpts = ["q8_0", "q4_0", "f16", "q5_0", "q5_1", "q4_1", "iq4_nl"];
    const bc = meta.block_count || 0;
    let html = '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("tune") + '</span><h3>Custom tuning</h3><div class="r"><span class="muted">see the estimate before you apply anything</span></div></div>';
    html += '<div class="form-grid" style="grid-template-columns:repeat(3,minmax(0,1fr))">';
    html += '<label class="field">Context length<select id="tuneCtx">' + ctxOpts.map((v) => '<option value="' + v + '"' + (v === cur.ctx ? " selected" : "") + ">" + TM.fmt.exact(v) + " (" + TM.fmt.tok(v) + ")</option>").join("") + "</select><small>How much conversation the model can remember. Native max: " + TM.fmt.exact(native) + ".</small></label>";
    html += '<label class="field">KV cache precision<select id="tuneKv">' + kvOpts.map((v) => '<option value="' + v + '"' + (v === cur.kv_type ? " selected" : "") + ">" + v.toUpperCase() + (v === "q4_0" ? " · smallest, ~half of q8" : v === "q8_0" ? " · near-lossless default" : v === "f16" ? " · full precision" : "") + "</option>").join("") + "</select><small>Lower precision = less VRAM per token.</small></label>";
    if (meta.is_moe) {
      html += '<label class="field">Experts on CPU (n-cpu-moe): <b id="tuneNcmVal" style="color:var(--fg)">' + cur.n_cpu_moe + "</b><input type=\"range\" id=\"tuneNcm\" min=\"0\" max=\"" + bc + '" step="1" value="' + cur.n_cpu_moe + '"><small>0 = every expert on the GPU (fastest, most VRAM). ' + bc + " = all experts in system RAM (slowest, least VRAM).</small></label>";
    } else {
      html += '<div class="field">Model type<small style="margin-top:6px">Dense model: all layers sit on the GPU; only context and KV precision change the memory use.</small></div>';
    }
    html += "</div>";
    html += '<div id="estBox" style="margin-top:12px"></div>';
    html += '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn primary" id="tuneApply" data-action="apply-custom">' + TM.icon("check") + "Apply to router preset</button><button class=\"btn\" data-action=\"copy-custom\">" + TM.icon("copy") + 'Copy flags</button><span class="hint" id="tuneApplyNote"></span></div></div>';
    TM.setHTML(wrap, html);
    TM.updateCustomEstimate && TM.updateCustomEstimate();
  };

  TM.getCustomValues = function () {
    const ctx = Number((TM.el("tuneCtx") || {}).value), kv = (TM.el("tuneKv") || {}).value, ncmEl = TM.el("tuneNcm");
    return { ctx, kv, ncm: ncmEl ? Number(ncmEl.value) : null };
  };

  function renderTuneFacts(s) {
    const meta = (s.advisor || {}).meta, w = s.worker;
    const wrap = TM.el("tuneFacts");
    if (!w || !meta) { TM.setHTML(wrap, ""); return; }
    const rows = [
      ["Architecture", esc(meta.arch || "–")], ["Quantisation", esc(meta.quant || "–")], ["File size", num(meta.file_size_gb, 2) + " GB"],
      ["Transformer layers", esc(String(meta.block_count || "–"))], ["Attention layers (KV)", esc(String(meta.kv_layer_count != null ? meta.kv_layer_count : "–"))], ["Recurrent / SSM layers", esc(String(meta.ssm_layer_count || 0))],
      ["Experts per layer", meta.expert_count ? esc(String(meta.expert_count)) : "–"], ["Experts used per token", meta.expert_used_count ? esc(String(meta.expert_used_count)) : "–"], ["Max native context", meta.native_context ? TM.fmt.exact(meta.native_context) : "–"],
      ["Embedding size", esc(String(meta.embedding_length || "–"))], ["Attention heads / KV heads", esc(String(meta.head_count || "–")) + " / " + esc(String(meta.head_count_kv || "–"))], ["Key / value length", esc(String(meta.key_length || "–")) + " / " + esc(String(meta.value_length || "–"))],
      ["Expert weights total", meta.expert_gb != null ? meta.expert_gb + " GB" : "–"], ["GPU non-expert weights", meta.gpu_nonexpert_gb != null ? meta.gpu_nonexpert_gb + " GB" : "–"], ["Per-layer embeddings (CPU)", meta.ple_gb != null ? meta.ple_gb + " GB" : "–"],
      ["Tensors", esc(String(meta.tensor_count || "–"))], ["Slots", esc(String(w.slots_total || 1))], ["Endpoints", (w.endpoints && w.endpoints.slots ? "/slots " : "") + (w.endpoints && w.endpoints.metrics ? "/metrics" : "") || "–"],
    ];
    let html = '<div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>Model anatomy <span class="muted" style="font-weight:400">· read from the GGUF header</span></h3></div>';
    html += '<div class="kv wide" style="grid-template-columns:repeat(3,minmax(0,1fr))">' + rows.map((r) => '<div><div class="l">' + r[0] + '</div><div class="v">' + r[1] + "</div></div>").join("") + "</div>";
    html += '<div class="hint" style="margin-top:12px">Why some numbers look odd: modern hybrid models (like Qwen4) keep a KV cache only on their full-attention layers, while most layers are recurrent/SSM and need no growing cache. Large per-layer embedding tables (PLE) stay in system RAM even when the model runs on the GPU, so they are excluded from the GPU estimate. ' + (meta.is_moe ? "Mixture-of-Experts models only compute a few experts per token, which is what makes expert offloading (n-cpu-moe) so effective." : "This is a dense model: every weight is used for every token, so it needs all weights in VRAM to be fast.") + "</div>";
    TM.setHTML(wrap, html);
  }
})();
