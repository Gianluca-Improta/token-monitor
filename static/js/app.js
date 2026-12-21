/* Token Monitor controller: routing, polling, API actions, chat streaming, launcher */
(function () {
  "use strict";
  const TM = window.TM, esc = TM.esc, el = TM.el;
  const state = TM.state;
  const VIEWS = ["overview", "chat", "tune", "run", "models", "help"];
  const TITLES = {
    overview: ["Dashboard", "live telemetry & charts"],
    chat: ["Playground", "stream replies from your local model"],
    tune: ["Tune & optimise", "hardware-aware settings"],
    run: ["Launcher", "start a llama.cpp server"],
    models: ["Models & router", "advertised models and presets"],
    help: ["Help & guide", "everything explained"],
  };
  const busy = {};
  let pollTimer = null, pollInFlight = false, logTimer = null, routerTimer = null, estTimer = null;
  let lastSnapKey = "";

  /* ------------------------------------------------------------------ nav */
  function viewFromHash() {
    const h = (location.hash || "").replace(/^#\/?/, "");
    return VIEWS.indexOf(h) !== -1 ? h : "overview";
  }
  function setView(view, skipHash) {
    if (VIEWS.indexOf(view) === -1) view = "overview";
    if (state.view === view && skipHash === "same") return;
    state.view = view;
    document.querySelectorAll(".view").forEach((v) => v.classList.toggle("active", v.id === "view-" + view));
    document.querySelectorAll("[data-view]").forEach((a) => a.classList.toggle("active", a.getAttribute("data-view") === view));
    const tt = TM.t || ((s) => s);
    document.getElementById("topTitle").textContent = tt(TITLES[view][0]);
    document.getElementById("topSub").textContent = tt(TITLES[view][1]);
    if (!skipHash && location.hash !== "#" + view) history.replaceState(null, "", "#" + view);
    window.scrollTo({ top: 0, behavior: "instant" in window ? "instant" : "auto" });
    if (view === "run") { ensureScan(false); pollRunLog(); }
    if (view === "models") refreshRouter();
    if (view === "chat") { setTimeout(() => { const l = el("chatLog"); if (l) l.scrollTop = l.scrollHeight; }, 30); }
    if (state.snap) renderActive();
  }
  window.addEventListener("hashchange", () => setView(viewFromHash()));
  window.addEventListener("tm:lang", () => {
    const tt = TM.t || ((s) => s);
    const titles = TITLES[state.view] || TITLES.overview;
    document.getElementById("topTitle").textContent = tt(titles[0]);
    document.getElementById("topSub").textContent = tt(titles[1]);
    renderPromptShelf();
    const notes = el("modelNotes"); if (notes) delete notes.dataset.key;
    const side = el("chatSide"); if (side) delete side.dataset.key;
    if (state.snap) renderActive();
    TM.renderChatLog();
  });

  /* ------------------------------------------------------------------ polling */
  async function poll(force) {
    if (pollInFlight) return;
    pollInFlight = true;
    clearTimeout(pollTimer);
    let snap = null, fetchErr = null;
    try {
      snap = await TM.get("/api/status");
    } catch (e) {
      fetchErr = e;
    }
    if (snap) {
      state.online = true;
      try {
        onSnapshot(snap);
      } catch (e) {
        console.error("render error", e);
        const b = el("offlineBanner");
        b.classList.remove("hidden");
        b.innerHTML = TM.icon("alert") + "<span><b>The dashboard hit a rendering error.</b> " + esc(e.message || e) + '</span><button class="btn sm" data-action="refresh">' + TM.icon("refresh") + "Retry</button>";
      }
    } else {
      state.online = false;
      const b = el("offlineBanner");
      b.classList.remove("hidden");
      b.innerHTML = TM.icon("alert") + "<span><b>Dashboard backend unreachable.</b> " + esc((fetchErr && fetchErr.message) || "Is python token_monitor.py still running?") + '</span><button class="btn sm" data-action="refresh">' + TM.icon("refresh") + "Retry</button>";
      const ps = el("pillServer");
      ps.className = "pill off"; ps.innerHTML = '<span class="dot down"></span><span>Dashboard offline</span>';
    }
    pollInFlight = false;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(() => poll(), document.hidden ? 5000 : 1000);
  }
  document.addEventListener("visibilitychange", () => { if (!document.hidden) poll(); });

  function onSnapshot(s) {
    state.snap = s;
    state.lastOk = Date.now();
    ensureLauncherDefaults();
    const b = el("offlineBanner");
    if (!b.classList.contains("hidden")) b.classList.add("hidden");
    // header pills / sidebar
    const ps = el("pillServer");
    if (s.up) { ps.className = "pill on"; ps.innerHTML = '<span class="dot live"></span><span>Server online</span>'; }
    else { ps.className = "pill off"; ps.innerHTML = '<span class="dot down"></span><span>Server offline</span>'; }
    const pm = el("pillModel");
    pm.className = "pill " + (s.worker ? "info" : "");
    pm.innerHTML = TM.icon("cpu") + "<span>" + esc(s.worker ? (s.worker.alias || s.worker.name) : "no model") + "</span>";
    el("sideTarget").textContent = s.root_url || "–";
    el("sideVersion").textContent = (s.app ? s.app.name + " v" + s.app.version : "Token Monitor") + (s.is_router ? " · router" : " · single server");
    // restart banner
    const rb = el("restartBanner");
    const note = s.restart_note;
    if (note && state.dismissedRestart !== JSON.stringify(note)) {
      const ch = Object.keys(note.changes || {}).map((k) => k + "=" + note.changes[k]).join(" · ");
      rb.classList.remove("hidden");
      rb.innerHTML = TM.icon("check") + "<span><b>Preset applied</b> to [" + esc(note.section) + "] at " + esc(note.at) + ": " + esc(ch) + " · backup <span class=\"mono\">" + esc(TM.fmt.base(note.backup || "")) + '</span>. The router restarts and reloads the model.</span><button class="btn sm ghost" data-action="dismiss-restart" style="margin-left:auto">' + TM.icon("x") + "</button>";
    } else if (!note) rb.classList.add("hidden");
    // document title reflects activity
    const live = s.live || {};
    document.title = (live.state === "generating" && live.tok_s > 0 ? live.tok_s.toFixed(1) + " tok/s · " : "") + "Token Monitor";
    renderActive();
  }

  function renderActive() {
    const s = state.snap;
    if (!s) return;
    switch (state.view) {
      case "overview": TM.renderOverview(s); break;
      case "chat": TM.renderChatSide(s); break;
      case "tune": TM.renderTune(s); break;
      case "run": TM.renderRun(s); break;
      case "models": TM.renderModels(s); break;
      default: break;
    }
  }

  /* ------------------------------------------------------------------ helpers */
  function copyText(text) {
    if (!text) return;
    const done = () => TM.toast("Copied to clipboard", "ok", 1800);
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(done).catch(() => fallbackCopy(text, done));
    } else fallbackCopy(text, done);
  }
  function fallbackCopy(text, done) {
    // Works on plain HTTP LAN addresses where the Clipboard API is unavailable.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.cssText = "position:fixed;top:0;left:0;width:1px;height:1px;opacity:0;font-size:16px";
    document.body.appendChild(ta);
    ta.focus(); ta.select();
    try { ta.setSelectionRange(0, text.length); } catch (e) { /* ignore */ }
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    if (ok) { done(); return; }
    // Last resort: show the text selected in a modal so the user can press Ctrl+C.
    TM.modal({
      title: "Copy manually",
      html: '<p class="hint" style="margin:0 0 8px">This browser blocked automatic copying. The text is selected below: press Ctrl+C (or Cmd+C).</p>' +
        '<textarea id="manualCopyBox" rows="6" readonly style="width:100%;box-sizing:border-box;font-size:16px;padding:8px;border-radius:8px;border:1px solid var(--line2);background:var(--panel-solid);color:var(--fg)"></textarea>',
      cancelText: "Close", okText: "Done",
      onOk: () => true,
    });
    const box = document.getElementById("manualCopyBox");
    if (box) {
      box.value = text;
      box.focus(); box.select();
      try { box.setSelectionRange(0, text.length); } catch (e) { /* ignore */ }
    }
  }
  function withBusy(key, fn) {
    if (busy[key]) return Promise.resolve();
    busy[key] = true; state.busy = key;
    return Promise.resolve().then(fn).catch((e) => {
      TM.toast(esc(e.message || e), "err");
    }).finally(() => { busy[key] = false; state.busy = null; });
  }

  function downloadReport() {
    const s = state.snap;
    if (!s) return;
    const a = s.advisor || {};
    const report = {
      generated: new Date().toISOString(), app: s.app, target: s.root_url, server_up: s.up, is_router: s.is_router,
      worker: s.worker, worker_flags: s.worker_flags, preset: s.preset, router_ini: s.router_ini, alias: s.alias,
      advisor: { score: a.score, label: a.label, current: a.current, recommendations: a.recommendations, presets: a.presets, meta: a.meta },
      system: s.system, gpu: s.gpu, ram: s.ram, disk: s.disk, power_plan: s.power_plan,
      live: s.live, last_tests: s.last_tests, history: s.history,
    };
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const aEl = document.createElement("a");
    aEl.href = url; aEl.download = "token-monitor-report-" + new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-") + ".json";
    document.body.appendChild(aEl); aEl.click(); aEl.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
    TM.toast("Report downloaded (JSON)", "ok");
  }

  function downloadText(filename, text, mime) {
    const blob = new Blob([text], { type: mime || "text/plain" });
    const url = URL.createObjectURL(blob);
    const aEl = document.createElement("a");
    aEl.href = url; aEl.download = filename;
    document.body.appendChild(aEl); aEl.click(); aEl.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function stamp() {
    return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
  }

  async function fetchText(path) {
    const res = await fetch(path);
    const text = await res.text();
    if (!res.ok) {
      let msg = text;
      try { msg = (JSON.parse(text) || {}).error || text; } catch (e) { /* plain text */ }
      throw new Error(msg || ("Request failed (" + res.status + ")"));
    }
    return text;
  }

  function exportChat(kind) {
    const chat = state.chat;
    if (!chat.messages.length) { TM.toast("Nothing to export yet: send a message first.", "warn"); return; }
    if (kind === "json") {
      const data = {
        exported: new Date().toISOString(), model: chat.model || null,
        messages: chat.messages.map((m) => ({ role: m.role, content: m.content, stats: m.stats || null, error: !!m.error })),
      };
      downloadText("token-monitor-chat-" + stamp() + ".json", JSON.stringify(data, null, 2), "application/json");
    } else {
      const lines = ["# Token Monitor chat", "", "Model: `" + (chat.model || "default") + "` · exported " + new Date().toLocaleString(), ""];
      chat.messages.forEach((m) => {
        lines.push(m.role === "user" ? "## You" : "## Assistant", "", m.content || "*(empty)*", "");
        const st = m.stats || {};
        const bits = [];
        if (st.tokens) bits.push(st.tokens + " tokens");
        if (st.tok_s) bits.push(st.tok_s.toFixed(1) + " tok/s");
        if (st.ttft != null) bits.push("first token " + st.ttft.toFixed(2) + " s");
        if (st.elapsed) bits.push(st.elapsed.toFixed(1) + " s total");
        if (bits.length) lines.push("`" + bits.join(" · ") + "`", "");
      });
      downloadText("token-monitor-chat-" + stamp() + ".md", lines.join("\n"), "text/markdown");
    }
    TM.toast("Chat exported (" + (kind === "json" ? "JSON" : "Markdown") + ")", "ok");
  }

  function diagnosticsText() {
    const s = state.snap || {};
    const h = s.health;
    const lines = ["Token Monitor " + ((s.app || {}).version || "") + " diagnostics", "Time: " + new Date().toISOString()];
    lines.push("Target: " + (s.root_url || "–") + (s.up ? " (online)" : " (offline)") + (s.is_router ? " · router" : ""));
    if (s.worker) lines.push("Model: " + (s.worker.alias || s.worker.name) + " · ctx " + s.worker.ctx + " · port " + s.worker.port + " · " + (s.worker.ftype || ""));
    const g = s.gpu && s.gpu.available && s.gpu.gpus && s.gpu.gpus[0];
    if (g) lines.push("GPU: " + g.name + " · VRAM " + Math.round(g.mem_used_mb || 0) + "/" + Math.round(g.mem_total_mb || 0) + " MB · " + Math.round(g.temp_c || 0) + " C · " + Math.round(g.util_pct || 0) + "% load");
    if (s.ram) lines.push("RAM: " + s.ram.used_gb + "/" + s.ram.total_gb + " GB");
    if (s.disk) lines.push("Disk: " + s.disk.free_gb + " GB free on " + s.disk.path);
    if (s.system) lines.push("System: " + (s.system.os || "") + " · " + (s.system.cpu_name || "") + " · " + (s.system.physical_cores || "?") + " cores");
    if (h) {
      lines.push("Health: " + h.score + "/100 (" + h.grade + ")");
      (h.checks || []).forEach((c) => lines.push("  [" + String(c.status).toUpperCase() + "] " + c.label + ": " + c.value + (c.hint ? " - " + c.hint : "")));
    }
    return lines.join("\n");
  }

  /* ------------------------------------------------------------------ approve / apply */
  const KEY_LABEL = { c: "Context", ctk: "KV cache K", ctv: "KV cache V", "n-cpu-moe": "Experts on CPU", t: "Threads", np: "Parallel slots" };
  function showVal(k, v) {
    if (k === "c") return TM.fmt.exact(v) + " tokens (" + TM.fmt.tok(v) + ")";
    if (k === "ctk" || k === "ctv") return String(v).toUpperCase();
    return String(v);
  }
  function changesToText(changes) {
    const parts = [];
    if (changes.c != null) parts.push("context " + TM.fmt.exact(changes.c));
    if (changes.ctk || changes.ctv) parts.push("KV " + String(changes.ctk || changes.ctv).toUpperCase());
    if (changes["n-cpu-moe"] != null) parts.push("n-cpu-moe " + changes["n-cpu-moe"]);
    if (changes.t != null) parts.push("threads " + changes.t);
    if (changes.np != null) parts.push("slots " + changes.np);
    return parts.join(" · ");
  }
  TM.changesToText = changesToText;

  function confirmApply(changes, title) {
    const s = state.snap;
    if (!s || !s.router_ini) { TM.toast("No router preset file was found. Copy the flags into the Launcher instead.", "warn"); return; }
    const cur = ((s.advisor || {}).current) || {};
    const map = { c: cur.ctx, ctk: cur.kv_type, ctv: cur.kv_type, "n-cpu-moe": cur.n_cpu_moe };
    let rows = "";
    Object.keys(changes).forEach((k) => {
      const oldV = map[k], newV = changes[k];
      if (oldV != null && String(oldV) === String(newV)) return;
      rows += '<div class="row"><b>' + esc(KEY_LABEL[k] || k) + "</b>" + (oldV != null ? '<span class="old">' + esc(showVal(k, oldV)) + '</span><span>→</span>' : "") + '<span class="new">' + esc(showVal(k, newV)) + "</span></div>";
    });
    if (!rows) rows = '<div class="hint">These settings are already active.</div>';
    const section = s.alias || "(active preset)";
    TM.modal({
      title: title || "Apply changes?",
      okText: "Apply & restart router",
      html: '<p>Token Monitor will update section <b>[' + esc(section) + ']</b> of<br><span class="mono">' + esc(s.router_ini) + "</span></p>" +
        '<div class="diff">' + rows + "</div>" +
        '<p>A timestamped <b>.bak</b> copy is saved first, then the router and its worker are restarted with the same command line. The model reloads automatically — big models can take a little while. Other presets are untouched.</p>',
      onOk: async () => {
        const res = await TM.post("/api/apply", { changes, section: s.alias || null });
        TM.toast("<b>Preset saved.</b> " + esc(res.message || "Router restarting…") + ' <span class="muted">(' + esc(TM.fmt.base(res.backup || "")) + ")</span>", "ok", 6000);
        setTimeout(() => poll(), 1200);
        setTimeout(() => poll(), 3500);
        return true;
      },
    });
  }

  async function applyCustom() {
    const v = TM.getCustomValues ? TM.getCustomValues() : null;
    if (!v || !v.ctx) return;
    const changes = { c: v.ctx, ctk: v.kv, ctv: v.kv };
    if (v.ncm != null && !isNaN(v.ncm)) changes["n-cpu-moe"] = v.ncm;
    confirmApply(changes, "Apply custom configuration?");
  }

  /* ------------------------------------------------------------------ chat */
  const PROMPTS_KEY = "tm.prompts.v1";
  function loadPrompts() {
    try { return JSON.parse(localStorage.getItem(PROMPTS_KEY) || "[]").filter((p) => p && p.text); } catch (e) { return []; }
  }
  function savePrompts(list) {
    try { localStorage.setItem(PROMPTS_KEY, JSON.stringify(list.slice(0, 24))); } catch (e) { /* storage full or blocked */ }
  }
  function renderPromptShelf() {
    const shelf = el("promptShelf");
    if (!shelf) return;
    const list = loadPrompts();
    shelf.innerHTML = list.map((p, i) =>
      '<span class="chip prompt-chip" data-action="prompt-load" data-index="' + i + '" title="' + esc(p.text) + '">' + esc(p.label) +
      '<span class="x" data-action="prompt-del" data-index="' + i + '" title="Remove">×</span></span>').join("") +
      '<span class="chip ghost" data-action="prompt-save" title="Save what is in the box">' + (TM.t ? TM.t("+ Save prompt") : "+ Save prompt") + "</span>";
  }
  function setChatButtons() {
    const send = el("chatSend"), stop = el("chatStop"), inp = el("chatInput");
    if (!send || !stop) return;
    send.classList.toggle("hidden", state.chat.streaming);
    stop.classList.toggle("hidden", !state.chat.streaming);
    if (inp) inp.disabled = false;
  }
  function autoGrow() {
    const ta = el("chatInput");
    if (!ta) return;
    ta.style.height = "auto";
    ta.style.height = Math.min(160, Math.max(44, ta.scrollHeight)) + "px";
  }
  function chatStatsLine(chat, t0, tFirst, tokens, done) {
    const elapsed = (performance.now() - t0) / 1000;
    const gen = tFirst != null ? Math.max(0.001, (performance.now() - tFirst) / 1000) : 0;
    const speed = gen > 0 ? tokens / gen : 0;
    if (done) {
      return "<span>" + (done.usage ? "<b>" + TM.fmt.num(done.usage) + "</b> tokens (server count)" : "<b>" + tokens + "</b> chunks") +
        "</span><span>·</span><span><b>" + speed.toFixed(1) + "</b> tok/s</span>" +
        (tFirst != null ? "<span>·</span><span>first token <b>" + ((tFirst - t0) / 1000).toFixed(2) + " s</b></span>" : "") +
        "<span>·</span><span><b>" + elapsed.toFixed(1) + " s</b> total</span>" + (done.stopped ? '<span class="pill warn" style="padding:1px 8px">stopped</span>' : "") + (done.error ? '<span class="pill off" style="padding:1px 8px">error</span>' : "");
    }
    let busy = "";
    const liveNow = state.snap && state.snap.live;
    if (liveNow && liveNow.state === "processing") busy = "<span>· reading prompt</span>";
    else if (liveNow && liveNow.state === "generating") busy = "<span>· the model is busy with another request — yours runs next</span>";
    else if (liveNow && liveNow.state === "busy") busy = "<span>· server busy</span>";
    return (tFirst == null ? '<span class="dot busy"></span><span>Waiting for the first token…</span>' + busy : '<span class="dot live"></span><span>Streaming</span><span>·</span><span><b>' + tokens + "</b> tokens</span><span>·</span><span><b>" + speed.toFixed(1) + "</b> tok/s</span>") + "<span>·</span><span>" + elapsed.toFixed(1) + " s</span>";
  }

  async function sendChat(prefill) {
    const chat = state.chat;
    if (chat.streaming) return;
    const inp = el("chatInput");
    let text = (prefill != null ? prefill : (inp ? inp.value : "")).trim();
    if (!text) return;
    const s = state.snap;
    if (!s || !s.up) { TM.toast("llama.cpp is offline. Start a server from the Launcher first.", "warn"); return; }
    const model = (el("chatModel") || {}).value || chat.model || undefined;
    chat.model = model || "";
    const maxTokens = Math.max(16, Math.min(8192, Number((el("chatMax") || {}).value || chat.maxTokens || 512)));
    chat.maxTokens = maxTokens;
    const temperature = Number((el("chatTemp") || {}).value || chat.temperature || 0.7);
    chat.temperature = temperature;
    if (inp && prefill == null) { inp.value = ""; autoGrow(); }
    chat.messages.push({ role: "user", content: text });
    const msg = { role: "assistant", content: "", streaming: true, stats: {} };
    chat.messages.push(msg);
    chat.streaming = true; chat.abort = false;
    chat.controller = new AbortController();
    setChatButtons();
    TM.renderChatLog();
    const t0 = performance.now(); let tFirst = null; let chunks = 0; let finished = false;
    TM.renderChatStatsBar(chatStatsLine(chat, t0, tFirst, chunks, null));
    const paint = () => { TM.updateStreamingBubble(msg, chatStatsLine(chat, t0, tFirst, chunks, null)); };
    paint();
    try {
      const res = await fetch("/api/chat", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt: text, model, max_tokens: maxTokens, temperature }),
        signal: chat.controller.signal,
      });
      if (!res.ok) {
        let m = "Request failed (" + res.status + ")";
        try { const j = await res.json(); if (j && j.error) m = j.error; } catch (e) { /* ignore */ }
        throw new Error(m);
      }
      if (!res.body || !res.body.getReader) throw new Error("Streaming is not supported by this browser");
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      let usage = null;
      while (true) {
        const r = await reader.read();
        if (r.done) break;
        buf += decoder.decode(r.value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line.startsWith("data:")) continue;
          const payload = line.slice(5).trim();
          if (!payload || payload === "[DONE]") continue;
          let j;
          try { j = JSON.parse(payload); } catch (e) { continue; }
          if (j.error) throw new Error(j.error.message || (typeof j.error === "string" ? j.error : JSON.stringify(j.error)));
          const ch = j.choices && j.choices[0];
          const piece = ch && ch.delta && ch.delta.content;
          if (piece) {
            if (tFirst == null) { tFirst = performance.now(); msg.stats.ttft = (tFirst - t0) / 1000; }
            msg.content += piece; chunks++;
            paint();
          }
          if (j.usage && j.usage.completion_tokens) usage = j.usage.completion_tokens;
          if (j.timings && j.timings.predicted_per_second) msg.stats.server_tok_s = j.timings.predicted_per_second;
        }
      }
      finished = true;
      const elapsed = (performance.now() - t0) / 1000;
      const gen = tFirst != null ? Math.max(0.001, (performance.now() - tFirst) / 1000) : 0;
      msg.stats.tokens = usage || chunks;
      msg.stats.tok_s = msg.stats.server_tok_s || (gen > 0 ? chunks / gen : 0);
      msg.stats.elapsed = elapsed;
      if (!msg.content && !msg.stats.tokens) msg.content = "(empty reply — the model may still be loading or stopped early)";
    } catch (e) {
      if (e.name === "AbortError" || chat.abort) {
        msg.stats.stopped = true;
        if (!msg.content) msg.content = "*(stopped before any token)*";
      } else {
        msg.error = true;
        msg.content = (msg.content ? msg.content + "\n\n" : "") + "⚠ " + (e.message || String(e));
        TM.toast(esc(e.message || "Chat failed"), "err");
      }
    } finally {
      chat.streaming = false; chat.controller = null;
      msg.streaming = false;
      msg.stats.stopped = msg.stats.stopped || (!finished && tFirst == null ? false : msg.stats.stopped);
      chat.messages[chat.messages.length - 1] = msg;
      setChatButtons();
      TM.renderChatLog();
      const done = { usage: msg.stats.tokens || null, stopped: msg.stats.stopped, error: msg.error };
      TM.renderChatStatsBar(msg.content || msg.error ? chatStatsLine(chat, t0, tFirst, chunks, done) : "Ready.");
    }
  }
  function stopChat() {
    const chat = state.chat;
    if (!chat.streaming) return;
    chat.abort = true;
    try { chat.controller && chat.controller.abort(); } catch (e) { /* ignore */ }
  }
  TM.stopChat = stopChat;

  /* ------------------------------------------------------------------ launcher */
  function ensureLauncherDefaults() {
    const L = state.launcher;
    const s = state.snap;
    const phys = s && s.system && s.system.physical_cores;
    if (!phys) { if (!L.form.threads) L.form.threads = 4; return; }
    if (L.threadsAuto === false) return;
    const target = Math.max(1, Math.min(8, Number(phys) || 4));
    if (L.form.threads !== target) {
      L.form.threads = target;
      const inp = el("runThreads");
      if (inp && document.activeElement !== inp) inp.value = target;
      if (s && state.view === "run") TM.updateRunCmdPreview();
    }
  }
  async function ensureScan(force) {
    const L = state.launcher;
    if (L.scanLoading) return;
    if (!force && L.scan && Date.now() - L.scanAt < 25000) return;
    L.scanLoading = true;
    try {
      const data = await TM.get("/api/launcher/scan" + (force ? "?refresh=1" : ""));
      L.scan = data; L.scanAt = Date.now();
      if (!L.form.binary && data.binary) { L.form.binary = data.binary; setFormInput("runBinary", data.binary); }
      if (state.view === "run" && state.snap) { TM.renderRun(state.snap); TM.updateRunCmdPreview(); }
    } catch (e) {
      TM.toast("Model scan failed: " + esc(e.message || e), "err");
    } finally { L.scanLoading = false; }
  }
  function setFormInput(id, value) {
    const i = el(id);
    if (i) i.value = value == null ? "" : value;
  }
  async function suggestForModel(path) {
    const L = state.launcher;
    if (!path) return;
    L.suggestBusy = true;
    const note = el("runSuggest");
    if (note) note.innerHTML = TM.icon("sparkles") + " Reading GGUF metadata and free VRAM…";
    try {
      const sug = await TM.get("/api/launcher/suggest?model=" + encodeURIComponent(path));
      L.suggest = sug;
      const f = L.form;
      f.model = path; f.ctx = sug.ctx || 32768; f.kv = (sug.kv || "q8_0").toLowerCase(); f.ncm = sug.n_cpu_moe == null ? null : sug.n_cpu_moe;
      f.threads = sug.threads || f.threads;
      L.threadsAuto = true;
      f.mmproj = sug.mmproj || "";
      if (sug.binary && !f.binary) f.binary = sug.binary;
      const meta = sug.meta || {};
      let alias = String(sug.model_name || TM.fmt.base(path).replace(/\.gguf$/i, "")).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
      f.alias = alias.slice(0, 24);
      setFormInput("runModel", f.model); setFormInput("runCtx", f.ctx); setFormInput("runKv", f.kv);
      const ncmEl = el("runNcm"); if (ncmEl) ncmEl.value = f.ncm == null ? "" : f.ncm;
      setFormInput("runThreads", f.threads); setFormInput("runMmproj", f.mmproj); setFormInput("runAlias", f.alias);
      if (f.binary) setFormInput("runBinary", f.binary);
      TM.updateRunCmdPreview();
      const bits = ["ctx " + TM.fmt.exact(f.ctx), "KV " + f.kv.toUpperCase()];
      if (f.ncm != null) bits.push("n-cpu-moe " + f.ncm + (meta.block_count ? " / " + meta.block_count : ""));
      bits.push("threads " + f.threads);
      if (f.mmproj) bits.push("mmproj " + TM.fmt.base(f.mmproj));
      const g = gpuInfo();
      if (note) note.innerHTML = TM.icon("sparkles") + " <b>Suggested for " + esc(sug.model_name || TM.fmt.base(path)) + ":</b> " + esc(bits.join(" · ")) + (g ? " &nbsp;·&nbsp; free VRAM right now " + TM.fmt.mb(g.mem_free_mb) : "") + ". Safe starting values from the real GGUF layout; tweak anything below before starting.";
    } catch (e) {
      if (note) note.innerHTML = '<span style="color:var(--amber)">' + TM.icon("alert") + " Could not build suggestions for this file: " + esc(e.message || e) + " — defaults are still usable.</span>";
    } finally { L.suggestBusy = false; }
  }
  function gpuInfo() {
    const s = state.snap;
    return s && s.gpu && s.gpu.available && s.gpu.gpus && s.gpu.gpus.length ? s.gpu.gpus[0] : null;
  }
  async function pollRunLog() {
    clearTimeout(logTimer);
    if (state.view !== "run") return;
    try {
      const data = await TM.get("/api/launcher/log?lines=120");
      TM.setRunLog(data);
    } catch (e) { /* ignore log errors */ }
    logTimer = setTimeout(pollRunLog, 2500);
  }
  async function refreshRouter() {
    clearTimeout(routerTimer);
    try {
      state.routerData = await TM.get("/api/router");
      if (state.view === "models" && state.snap) TM.renderModels(state.snap);
    } catch (e) { /* ignore */ }
    routerTimer = setTimeout(() => { if (state.view === "models") refreshRouter(); }, 5000);
  }
  async function startServer() {
    const f = TM.readRunForm();
    if (!f.model) { TM.toast("Pick a model file first (or paste its path).", "warn"); return; }
    if (!/\.gguf$/i.test(f.model)) { TM.toast("The model path should point to a .gguf file.", "warn"); return; }
    if (!f.binary) { TM.toast("llama-server binary not found. Paste its path or install llama.cpp.", "warn"); return; }
    const btn = el("runStartBtn");
    if (btn) btn.classList.add("busy");
    try {
      const res = await TM.post("/api/launcher/start", {
        binary: f.binary, model: f.model, mmproj: f.mmproj || undefined, port: f.port || 8080,
        ctx: f.ctx || 32768, kv: f.kv || "q8_0", n_cpu_moe: f.ncm, threads: f.threads, alias: f.alias || undefined,
        extra_args: f.extra || undefined,
      });
      state.launcher.form.binary = f.binary;
      TM.toast("<b>llama-server started</b> on " + esc(res.url) + " · PID " + esc(res.pid) + (res.warnings && res.warnings.length ? "<br>" + res.warnings.map(esc).join("<br>") : ""), "ok", 6000);
      setTimeout(() => poll(), 1200); setTimeout(() => poll(), 3000); setTimeout(() => poll(), 6000);
      pollRunLog();
    } catch (e) {
      TM.toast("Launch failed: " + esc(e.message || e), "err", 7000);
    } finally { if (btn) btn.classList.remove("busy"); }
  }

  /* ------------------------------------------------------------------ tune custom estimate */
  TM.updateCustomEstimate = function () {
    const ctxEl = el("tuneCtx"), kvEl = el("tuneKv"), ncmEl = el("tuneNcm");
    const box = el("estBox");
    if (!box || !ctxEl || !kvEl) return;
    if (ncmEl) { const nv = el("tuneNcmVal"); if (nv) nv.textContent = ncmEl.value; }
    const s = state.snap;
    const applyBtn = el("tuneApply"), note = el("tuneApplyNote");
    if (applyBtn && s && !(s.router_ini && s.is_router)) { applyBtn.classList.add("hidden"); if (note) note.textContent = "No router preset detected: use “Copy flags” with the Launcher instead."; }
    else if (applyBtn) { applyBtn.classList.remove("hidden"); if (note) note.textContent = "Applies to [" + (s.alias || "") + "] with a backup and router restart."; }
    clearTimeout(estTimer);
    estTimer = setTimeout(async () => {
      const ctx = Number(ctxEl.value), kv = kvEl.value;
      const ncm = ncmEl ? ncmEl.value : "";
      const cur = ((s && s.advisor) || {}).current || {};
      const dirty = ctx !== cur.ctx || kv !== cur.kv_type || (ncmEl && Number(ncm) !== cur.n_cpu_moe);
      try {
        const q = "/api/estimate?ctx=" + ctx + "&kv=" + encodeURIComponent(kv) + (ncmEl ? "&ncm=" + encodeURIComponent(ncm) : "");
        const est = await TM.get(q);
        const e = est.est || {};
        const freeCol = est.predicted_free_mb >= 900 ? "var(--green)" : est.predicted_free_mb >= 500 ? "var(--amber)" : "var(--red)";
        const verdict = est.predicted_free_mb >= 900 ? "Comfortable" : est.predicted_free_mb >= 500 ? "Tight but usable" : "Likely out of VRAM";
        box.innerHTML = '<div class="banner" style="margin:0;background:rgba(56,189,248,.07);border-color:rgba(56,189,248,.25);color:var(--dim);justify-content:space-between">' +
          '<span>' + TM.icon("vram") + " <b style=\"color:#fff\">Estimated model VRAM " + TM.fmt.gb(e.total_mb) + "</b> · KV cache " + TM.fmt.mb(e.kv_mb) + " · GPU experts " + TM.fmt.gb(e.gpu_experts_mb) + " · CPU experts " + TM.fmt.gb(e.cpu_experts_mb) +
          " · predicted free after apply <b style=\"color:" + freeCol + '">' + Math.round(est.predicted_free_mb) + " MB</b> (" + verdict + ")</span>" +
          (dirty ? '<span class="tag amber">modified</span>' : '<span class="tag green">current</span>') + "</div>";
      } catch (e) {
        box.innerHTML = '<div class="hint" style="color:var(--amber)">Live estimate unavailable: ' + esc(e.message || e) + "</div>";
      }
    }, 130);
  };

  /* ------------------------------------------------------------------ global click actions */
  document.addEventListener("click", (e) => {
    const tabBtn = e.target.closest("[data-chart-tab]");
    if (tabBtn) { state.ui.chartTab = tabBtn.getAttribute("data-chart-tab"); if (state.snap) { TM.renderThroughputChart(state.snap); } return; }
    const gpuBtn = e.target.closest("[data-gpu-tab]");
    if (gpuBtn) { state.ui.gpuTab = gpuBtn.getAttribute("data-gpu-tab"); if (state.snap) { TM.renderGpuChart(state.snap); } return; }
    const navA = e.target.closest("a[data-view]");
    const actEl = e.target.closest("[data-action]");
    if (navA && !actEl) {
      e.preventDefault();
      const v = navA.getAttribute("data-view");
      if (location.hash === "#" + v) setView(v, "same"); else location.hash = v;
      return;
    }
    if (!actEl) return;
    const action = actEl.getAttribute("data-action");
    handleAction(action, actEl, e);
  });

  function handleAction(action, elx, e) {
    const s = state.snap;
    switch (action) {
      case "goto": {
        const v = elx.getAttribute("data-view") || "overview";
        if (location.hash === "#" + v) setView(v, "same"); else location.hash = v;
        break;
      }
      case "refresh":
      case "rescan":
        if (action === "rescan") { ensureScan(true); if (s && state.view === "models") refreshRouter(); }
        cRefresh();
        break;
      case "quick-test":
        withBusy("speedtest", async () => {
          if (state.snap) TM.renderOverview(state.snap);
          TM.toast("Speed test running against the loaded model…", "", 2500);
          const r = await TM.post("/api/speedtest", { tokens: 160 });
          TM.toast("<b>" + TM.fmt.num(r.tok_s, 1) + " tok/s</b> · " + r.completion + " tokens in " + r.seconds + " s" + (r.cold ? " · cold (includes model load)" : "") + (r.prompt_tok_s ? " · prompt " + TM.fmt.num(r.prompt_tok_s, 1) + " tok/s" : ""), "ok", 5000);
          poll();
        });
        break;
      case "report": downloadReport(); break;
      case "setup-refresh": TM.state.setup = null; if (s) TM.renderSetup(s); break;
      case "copy-diagnostics": copyText(diagnosticsText()); break;
      case "receipt-copy":
        withBusy("receipt", async () => {
          const text = await fetchText("/api/receipt?format=md");
          copyText(text);
        });
        break;
      case "receipt-save":
        withBusy("receipt", async () => {
          const svg = await fetchText("/api/receipt?format=svg");
          downloadText("token-monitor-receipt-" + stamp() + ".svg", svg, "image/svg+xml");
          TM.toast("Receipt card downloaded (SVG)", "ok");
        });
        break;
      case "chat-export":
        if (!state.chat.messages.length) { TM.toast("Nothing to export yet: send a message first.", "warn"); break; }
        TM.modal({
          title: "Export chat",
          okText: "Download Markdown",
          html: "<p>Save this conversation before a reload clears it. Markdown keeps the replies readable; JSON keeps every number.</p>" +
            '<button class="btn" data-action="chat-export-json">' + TM.icon("download") + "Download JSON instead</button>",
          onOk: async () => { exportChat("md"); return true; },
        });
        break;
      case "chat-export-md": exportChat("md"); TM.closeModal(); break;
      case "chat-export-json": exportChat("json"); TM.closeModal(); break;
      case "note-clear": {
        const key = elx.getAttribute("data-key") || "";
        TM.saveModelNote(key, "");
        document.querySelectorAll(".note-input").forEach((i) => { if (i.getAttribute("data-note-key") === key) i.value = ""; });
        break;
      }
      case "run-profile": {
        const ctx = elx.getAttribute("data-ctx"), kv = elx.getAttribute("data-kv");
        const cSel = el("runCtx"), kSel = el("runKv");
        if (cSel) cSel.value = ctx;
        if (kSel) kSel.value = kv;
        if (TM.updateRunCmdPreview) TM.updateRunCmdPreview();
        TM.toast("Profile applied: <b>" + TM.fmt.tok(Number(ctx)) + "</b> context · KV " + esc(String(kv).toUpperCase()), "ok", 2200);
        break;
      }
      case "dismiss-restart": state.dismissedRestart = JSON.stringify(s && s.restart_note); el("restartBanner").classList.add("hidden"); break;
      case "copy-text": copyText(elx.getAttribute("data-text") || ""); break;
      case "copy-flags": {
        const ch = JSON.parse(elx.getAttribute("data-changes") || "{}");
        copyText(TM.flagsToText(ch, s));
        break;
      }
      case "copy-custom": {
        const v = TM.getCustomValues();
        if (!v) break;
        const ch = { c: v.ctx, ctk: v.kv, ctv: v.kv };
        if (v.ncm != null) ch["n-cpu-moe"] = v.ncm;
        copyText(TM.flagsToText(ch, s));
        break;
      }
      case "apply-preset": {
        const p = ((s && s.advisor && s.advisor.presets) || []).find((x) => x.id === elx.getAttribute("data-preset"));
        if (!p) break;
        confirmApply(p.changes, "Apply “" + p.label + "” preset?");
        break;
      }
      case "apply-changes": {
        const ch = JSON.parse(elx.getAttribute("data-changes") || "{}");
        confirmApply(ch, elx.getAttribute("data-label") || "Apply recommended change?");
        break;
      }
      case "apply-custom": applyCustom(); break;
      case "os-power-high":
        withBusy("power", async () => {
          const r = await TM.post("/api/os/power-high", {});
          TM.toast("Power plan: <b>" + esc(r.power_plan || "High performance") + "</b>", "ok");
          poll();
        });
        break;
      case "open-folder":
        withBusy("folder", async () => {
          const r = await TM.post("/api/open-folder", { which: elx.getAttribute("data-which") || "model" });
          TM.toast("Opened " + esc(r.path || "folder"), "ok", 2500);
        });
        break;
      case "unload":
        if (!s || !s.worker) { TM.toast("No model is loaded.", "", 2200); break; }
        TM.modal({
          title: "Unload model?",
          okText: "Unload & free memory", danger: true,
          html: "<p>This stops the worker running <b>" + esc(s.worker.alias || s.worker.name) + "</b> and frees its VRAM and RAM. " + (s.is_router ? "The router stays up and reloads it automatically on the next request." : "The server process is not stopped.") + "</p>",
          onOk: async () => { const r = await TM.post("/api/unload", {}); TM.toast(esc(r.message || "Unloaded"), "ok"); setTimeout(() => poll(), 900); return true; },
        });
        break;
      case "load-model": {
        const model = elx.getAttribute("data-model");
        if (!model || busy.loading) break;
        busy.loading = true;
        const old = elx.innerHTML; elx.classList.add("busy");
        TM.toast("Loading <b>" + esc(model) + "</b>… (first load reads the file from disk)", "", 3000);
        TM.post("/api/load", { model }).then((r) => {
          TM.toast("<b>" + esc(model) + "</b> is loaded (" + r.seconds + " s).", "ok", 4500);
          setTimeout(() => poll(), 800);
        }).catch((err) => TM.toast("Load failed: " + esc(err.message || err), "err", 7000)).finally(() => { busy.loading = false; elx.classList.remove("busy"); if (old) elx.innerHTML = old; });
        break;
      }
      /* ---- chat ---- */
      case "chat-send": sendChat(); break;
      case "chat-stop": stopChat(); break;
      case "chat-clear":
        if (state.chat.streaming) stopChat();
        state.chat.messages = []; TM.renderChatLog(); TM.renderChatStatsBar("<span>Ready when you are.</span>"); break;
      case "chat-starter": sendChat(elx.getAttribute("data-text") || ""); break;
      case "prompt-save": {
        const inp = el("chatInput");
        const text = inp ? inp.value.trim() : "";
        if (!text) { TM.toast("Type the prompt first, then save it.", "warn"); break; }
        const list = loadPrompts();
        const label = text.replace(/\s+/g, " ").slice(0, 38) + (text.length > 38 ? "…" : "");
        list.unshift({ label, text });
        savePrompts(list); renderPromptShelf();
        TM.toast("Prompt saved on this device.", "ok", 1800);
        break;
      }
      case "prompt-load": {
        const p = loadPrompts()[Number(elx.getAttribute("data-index"))];
        const inp = el("chatInput");
        if (p && inp) { inp.value = p.text; autoGrow(); inp.focus(); }
        break;
      }
      case "prompt-del": {
        const i = Number(elx.getAttribute("data-index"));
        const p = loadPrompts()[i];
        if (!p) break;
        TM.modal({
          title: "Remove this prompt?", okText: "Remove", danger: true,
          html: "<p>" + esc(p.label) + "</p>",
          onOk: async () => { const l = loadPrompts(); l.splice(i, 1); savePrompts(l); renderPromptShelf(); return true; },
        });
        break;
      }
      /* ---- launcher ---- */
      case "run-pick": {
        const path = elx.getAttribute("data-path");
        state.launcher.selectedModel = path;
        const inp = el("runModel"); if (inp) inp.value = path;
        document.querySelectorAll("#runScanList .scan-item").forEach((b) => b.classList.toggle("sel", b === elx));
        suggestForModel(path);
        break;
      }
      case "run-apply-suggest": {
        const p = (el("runModel") || {}).value.trim();
        if (!p) { TM.toast("Pick a model first.", "warn"); break; }
        suggestForModel(p);
        break;
      }
      case "run-start": startServer(); break;
      case "run-stop": {
        const launchedPid = (((s || {}).launcher || {}).launched || {}).pid || "?";
        TM.modal({
          title: "Stop the server?",
          okText: "Stop llama-server", danger: true,
          html: "<p>This stops the llama-server process launched by this dashboard (PID " + esc(String(launchedPid)) + ") and frees all VRAM/RAM it uses.</p>",
          onOk: async () => { const r = await TM.post("/api/launcher/stop", {}); TM.toast("Server stopped (PID " + esc(String(r.pid)) + ")", "ok"); setTimeout(() => poll(), 800); return true; },
        });
        break;
      }
      case "run-connect": {
        const url = (el("targetUrl") || {}).value.trim();
        withBusy("connect", async () => {
          const r = await TM.post("/api/target", { url });
          const w = el("runTarget"); if (w) delete w.dataset.dirty;
          const ti = el("targetUrl"); if (ti) ti.value = r.url;
          TM.toast("Now watching <b>" + esc(r.url) + "</b>", "ok");
          poll();
        });
        break;
      }
      case "run-log-refresh": pollRunLog(); break;
      default: break;
    }
  }

  function cRefresh() {
    withBusy("refresh", async () => {
      const s = await TM.get("/api/status");
      state.online = true; onSnapshot(s);
      TM.toast("Refreshed", "ok", 1400);
    });
  }

  /* ------------------------------------------------------------------ input events */
  document.addEventListener("input", (e) => {
    if (e.target && e.target.classList && e.target.classList.contains("note-input")) {
      TM.saveModelNote(e.target.getAttribute("data-note-key") || "", e.target.value);
      return;
    }
    const id = e.target.id;
    if (id && id.indexOf("run") === 0 && ["runBinary", "runModel", "runMmproj", "runPort", "runCtx", "runKv", "runNcm", "runThreads", "runAlias", "runExtra"].indexOf(id) !== -1) {
      if (id === "runThreads") state.launcher.threadsAuto = false;
      TM.updateRunCmdPreview();
    }
    if (id === "runSearch") {
      const q = e.target.value.trim().toLowerCase();
      document.querySelectorAll("#runScanList .scan-item").forEach((b) => { b.style.display = !q || (b.getAttribute("data-name") || "").indexOf(q) !== -1 ? "" : "none"; });
    }
    if (id === "tuneCtx" || id === "tuneKv" || id === "tuneNcm") TM.updateCustomEstimate();
    if (id === "chatTemp") { state.chat.temperature = Number(e.target.value); const v = el("chatTempVal"); if (v) v.textContent = Number(e.target.value).toFixed(2); }
    if (id === "chatMax") state.chat.maxTokens = Number(e.target.value) || 512;
    if (id === "chatInput") autoGrow();
    if (id === "targetUrl") { const w = el("runTarget"); if (w) w.dataset.dirty = "1"; }
  });
  document.addEventListener("change", (e) => {
    const id = e.target.id;
    if (id === "chatModel") state.chat.model = e.target.value;
    if (id === "runModel") { const p = e.target.value.trim(); if (/\.gguf$/i.test(p)) { state.launcher.form.model = p; if (p !== state.launcher.selectedModel) { state.launcher.selectedModel = p; suggestForModel(p); } } }
    if (id === "runBinary") { state.launcher.form.binary = e.target.value.trim(); }
  });
  document.addEventListener("keydown", (e) => {
    if (e.target && e.target.id === "chatInput") {
      if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendChat(); }
      return;
    }
    const tag = (e.target && e.target.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || tag === "select" || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "r") { cRefresh(); }
    else if (e.key === "s" && state.view === "overview") { handleAction("quick-test", el("quickTestBtn") || document.body, e); }
    else if (e.key === "g") { state.gPending = true; setTimeout(() => { state.gPending = false; }, 1200); return; }
    else if (state.gPending && /^[1-6]$/.test(e.key)) { state.gPending = false; const v = VIEWS[Number(e.key) - 1]; if (location.hash === "#" + v) setView(v, "same"); else location.hash = v; }
  });
  /* ------------------------------------------------------------------ PWA install + SW */
  const installBtn = el("installBtn");
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    state.deferredInstall = e;
    if (installBtn) installBtn.classList.remove("hidden");
  });
  window.addEventListener("appinstalled", () => {
    state.deferredInstall = null;
    if (installBtn) installBtn.classList.add("hidden");
    TM.toast("Token Monitor installed as an app.", "ok");
  });
  if (installBtn) installBtn.addEventListener("click", async () => {
    if (!state.deferredInstall) { TM.toast("Use your browser menu → “Install app” / “Add to Home screen”.", "", 4000); return; }
    state.deferredInstall.prompt();
    try { await state.deferredInstall.userChoice; } catch (e) { /* ignore */ }
    state.deferredInstall = null;
    installBtn.classList.add("hidden");
  });
  if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches && installBtn) installBtn.classList.add("hidden");
  if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost" || location.hostname === "127.0.0.1")) {
    navigator.serviceWorker.register("/sw.js").catch(() => { /* SW is an enhancement */ });
  }

  /* ------------------------------------------------------------------ boot */
  function boot() {
    TM.hydrateIcons(document);
    ensureLauncherDefaults();
    setView(viewFromHash(), "same");
    TM.renderChatLog();
    renderPromptShelf();
    // Ask for notification permission for SW update? no; keep quiet.
    poll(true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
  else boot();
})();
