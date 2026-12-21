/* Token Monitor views (part 2): playground, launcher, models & router */
(function () {
  "use strict";
  const TM = window.TM, esc = TM.esc, num = TM.fmt.num;
  const t = (x) => (TM.t ? TM.t(x) : x);
  const NOTES_KEY = "tm.modelNotes.v1";
  function loadNotes() {
    try { const v = JSON.parse(localStorage.getItem(NOTES_KEY) || "{}"); return v && typeof v === "object" ? v : {}; } catch (e) { return {}; }
  }
  TM.saveModelNote = function (key, text) {
    const notes = loadNotes();
    if (text && text.trim()) notes[key] = text.trim(); else delete notes[key];
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(notes)); } catch (e) { /* storage full or blocked */ }
  };

  function mdLite(text) {
    const parts = String(text || "").split(/```/);
    return parts.map((part, i) => {
      if (i % 2 === 1) {
        const code = part.replace(/^[a-zA-Z0-9_+-]*\r?\n/, "");
        return "<pre><code>" + esc(code) + "</code></pre>";
      }
      let t = esc(part);
      t = t.replace(/`([^`\n]+)`/g, "<code>$1</code>");
      t = t.replace(/\*\*([^*\n]+)\*\*/g, "<b>$1</b>");
      t = t.replace(/\n/g, "<br>");
      return t;
    }).join("");
  }
  TM.mdLite = mdLite;

  function gpu0(s) { return s.gpu && s.gpu.available && s.gpu.gpus && s.gpu.gpus.length ? s.gpu.gpus[0] : null; }

  /* ================================================================
   * CHAT
   * ================================================================ */
  TM.renderChatSide = function (s) {
    const wrap = TM.el("chatSide");
    if (!wrap) return;
    const models = [];
    const seen = {};
    if (s.alias) { models.push(s.alias); seen[s.alias] = 1; }
    (s.models || []).forEach((m) => { if (!seen[m]) { seen[m] = 1; models.push(m); } });
    const key = models.join("|") + "#" + (s.up ? "1" : "0") + "#" + (s.worker ? s.worker.alias : "");
    if (wrap.dataset.key !== key) {
      wrap.dataset.key = key;
      const chat = TM.state.chat;
      if (!chat.model || models.indexOf(chat.model) === -1) chat.model = (s.alias && models.indexOf(s.alias) !== -1) ? s.alias : (models[0] || "");
      let html = '<div class="card-h"><span class="ico">' + TM.icon("sparkles") + '</span><h3>Chat settings</h3></div>';
      html += '<label class="field" style="margin-bottom:10px">Model<select id="chatModel">' + (models.length ? models.map((m) => '<option value="' + esc(m) + '"' + (m === chat.model ? " selected" : "") + ">" + esc(m) + (s.worker && m === s.worker.alias ? " · loaded" : "") + "</option>").join("") : '<option value="">no models advertised</option>') + "</select><small>" + (s.is_router ? "Router picks the model per request; switching unloads the previous one." : "Served by the connected llama-server.") + "</small></label>";
      html += '<label class="field" style="margin-bottom:10px">Max new tokens<input type="number" id="chatMax" min="16" max="8192" step="16" value="' + (chat.maxTokens || 512) + '"><small>Upper limit for the reply length.</small></label>';
      html += '<label class="field" style="margin-bottom:12px">Temperature <b id="chatTempVal" style="color:var(--fg);margin-left:auto">' + (chat.temperature != null ? chat.temperature : 0.7) + '</b><input type="range" id="chatTemp" min="0" max="1.5" step="0.05" value="' + (chat.temperature != null ? chat.temperature : 0.7) + '"><small>0 = focused and repeatable · higher = more creative.</small></label>';
      html += '<div id="chatLiveMini"></div>';
      html += '<div class="hint" style="margin-top:11px">Replies stream straight from llama.cpp through this dashboard, so the token counter and live speed are measured on the real stream.</div>';
      wrap.innerHTML = html;
    }
    updateChatSide(s);
  };

  function updateChatSide(s) {
    const mini = TM.el("chatLiveMini");
    if (!mini) return;
    const live = s.live || {}, w = s.worker, cur = (s.advisor || {}).current;
    let html = '<div class="kv-row" style="margin-bottom:7px"><b>Live server</b><span style="margin-left:auto" class="pill ' + (s.up ? (live.state === "generating" ? "on" : "info") : "off") + '">' + (s.up ? esc(live.state || "idle") : "offline") + "</span></div>";
    html += '<div class="live-mini"><div><div class="n">' + num(live.tok_s || 0, 1) + '</div><div class="l">tok/s now</div></div><div><div class="n">' + num(live.prompt_tok_s || 0, 0) + '</div><div class="l">prompt tok/s</div></div><div><div class="n">' + (w ? TM.fmt.tok(w.ctx) : "–") + '</div><div class="l">context</div></div></div>';
    if (cur && cur.breakdown) html += '<div class="hint" style="margin-top:8px">KV cache at this context: ~' + TM.fmt.mb(cur.breakdown.kv_mb) + " (" + esc(String(cur.kv_type).toUpperCase()) + ")</div>";
    if (!s.up) html += '<div class="hint" style="margin-top:8px;color:var(--amber)">The server is offline: start llama.cpp from the Launcher, then come back to chat.</div>';
    mini.innerHTML = html;
  }

  TM.renderChatLog = function () {
    const log = TM.el("chatLog");
    if (!log) return;
    const chat = TM.state.chat;
    if (!chat.messages.length) {
      log.innerHTML = '<div class="chat-empty"><h3>Talk to your local model</h3><p>Nothing leaves this computer. Messages are sent to the loaded llama.cpp model; the reply streams in token by token with a live speed readout.</p><div class="starters">' +
        ["Explain what a KV cache is in two sentences.", "Write a haiku about local AI.", "Give me a 3-item checklist for faster LLM inference."].map((t) => '<button class="starter" data-action="chat-starter" data-text="' + esc(t) + '">' + esc(t) + "</button>").join("") + "</div></div>";
      return;
    }
    log.innerHTML = chat.messages.map((m, i) => {
      if (m.role === "user") return '<div class="msg user"><div class="av">You</div><div class="bubble">' + mdLite(m.content) + "</div></div>";
      const st = m.stats || {};
      const metaBits = [];
      if (st.tokens) metaBits.push(st.tokens + " tokens");
      if (st.tok_s) metaBits.push(num(st.tok_s, 1) + " tok/s");
      if (st.ttft != null) metaBits.push("first token " + num(st.ttft, 2) + " s");
      if (st.elapsed) metaBits.push(num(st.elapsed, 1) + " s total");
      if (m.error) metaBits.push('<span style="color:var(--red)">error</span>');
      return '<div class="msg assistant"><div class="av">' + TM.icon("sparkles") + '</div><div class="bubble' + (m.streaming ? " typing" : "") + '" data-mi="' + i + '">' + (m.content ? mdLite(m.content) : (m.streaming ? '<span class="muted">thinking…</span>' : '<span class="muted">(empty reply)</span>')) + "</div>" + (metaBits.length && !m.streaming ? '<div class="meta">' + metaBits.join(" · ") + "</div>" : "") + "</div>";
    }).join("");
    scrollChat();
  };

  function scrollChat() {
    const log = TM.el("chatLog");
    if (log) log.scrollTop = log.scrollHeight;
  }
  TM.updateStreamingBubble = function (msg, stats) {
    const log = TM.el("chatLog");
    if (!log) return;
    const bubble = log.querySelector("#streamBubble");
    if (bubble) {
      bubble.innerHTML = msg.content ? mdLite(msg.content) : '<span class="muted">thinking…</span>';
      const meta = log.querySelector("#streamMeta");
      if (meta && stats) meta.innerHTML = stats;
      scrollChat();
    } else {
      TM.renderChatLog();
      const last = log.querySelectorAll(".msg.assistant .bubble");
      if (last.length) { last[last.length - 1].id = "streamBubble"; last[last.length - 1].classList.add("typing"); }
    }
  };

  TM.renderChatStatsBar = function (html) {
    const el = TM.el("chatStats");
    if (el) el.innerHTML = html;
  };

  /* ================================================================
   * LAUNCHER (RUN)
   * ================================================================ */
  TM.renderRun = function (s) {
    TM.renderSetup(s);
    renderRunStatus(s);
    renderRunModels(s);
    TM.ensureRunForm(s);
    TM.updateRunCmdPreview();
    renderRunLog(s);
    renderRunTarget(s);
  };

  TM.renderSetup = function (s) {
    const wrap = TM.el("setupCard");
    if (!wrap) return;
    const st = TM.state.setup || (TM.state.setup = { data: null, at: 0, loading: false, error: null });
    if (!st.data && !st.loading) {
      st.loading = true; st.error = null;
      TM.get("/api/setup").then((d) => { st.data = d; st.at = Date.now(); })
        .catch((e) => { st.error = e.message || String(e); })
        .finally(() => { st.loading = false; if (TM.state.snap) TM.renderSetup(TM.state.snap); });
    }
    let html = '<div class="card-h"><span class="ico">' + TM.icon("rocket") + '</span><h3>' + esc(t("First-run setup")) + '</h3><div class="r"><button class="btn sm" data-action="setup-refresh">' + TM.icon("refresh") + esc(t("Check again")) + "</button></div></div>";
    if (!st.data) {
      html += '<div class="hint">' + (st.error ? esc(t("Setup check failed") + ": " + st.error) : esc(t("Checking this machine…"))) + "</div>";
      TM.setHTML(wrap, html); return;
    }
    const d = st.data;
    html += '<div class="hint" style="margin-bottom:7px">' + esc(t("A checklist for this machine. Nothing is installed or changed automatically: copy a command, or start a server below when llama.cpp is ready.")) + "</div>";
    const meta = { done: ["green", "check"], todo: ["amber", "alert"], info: ["", "info"] };
    html += (d.steps || []).map((step) => {
      const m = meta[step.status] || meta.info;
      return '<div class="setup-step"><span class="dot ' + (step.status === "done" ? "live" : step.status === "todo" ? "busy" : "") + '"></span><div class="t"><b>' + esc(t(step.label)) + '</b><span class="tag ' + m[0] + '" style="margin-left:7px">' + esc(t(step.status)) + '</span><div class="hint">' + esc(step.detail) + "</div></div></div>";
    }).join("");
    const llama = d.llama || {};
    if (!llama.found) {
      html += '<div style="margin-top:10px"><b style="font-size:12.5px">' + esc(t("Install llama.cpp")) + '</b><div class="setup-cmds">' +
        (llama.install || []).map((c) => '<div style="display:flex;gap:6px;align-items:center"><span class="tag">' + esc(c.label) + '</span><span class="mono" style="flex:1;font-size:11px;word-break:break-all">' + esc(c.command) + '</span>' + (c.command.indexOf("http") === 0 ? "" : '<button class="btn sm icon" data-action="copy-text" data-text="' + esc(c.command) + '" title="' + esc(t("Copy")) + '">' + TM.icon("copy") + "</button>") + "</div>").join("") +
        "</div></div>";
    }
    const rec = (d.models || {}).recommended || {};
    html += '<div style="margin-top:11px;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline"><b style="font-size:12.5px">' + esc(t("Model for your hardware")) + '</b><span class="tag green">' + esc(rec.size_hint || "–") + '</span><span class="hint">' + esc(rec.why || "") + '</span><a href="' + esc(rec.search_url || "https://huggingface.co/models?library=gguf") + '" target="_blank" rel="noopener" style="font-size:12px">' + esc(t("Browse GGUF models")) + '</a></div>';
    if ((d.models || {}).download_hint) html += '<div class="hint mono" style="margin-top:4px;font-size:11px">' + esc(d.models.download_hint) + '</div>';
    const apps = d.apps || [];
    if (apps.length) {
      html += '<div style="margin-top:11px"><b style="font-size:12.5px">' + esc(t("Your AI apps")) + '</b><div style="display:flex;gap:7px;flex-wrap:wrap;margin-top:5px">' +
        apps.map((a) => '<span class="chip">' + esc(a.name) + (a.found ? ' <span class="tag ' + (a.configured ? "green" : "amber") + '">' + esc(a.configured ? t("configured") : t("found")) + "</span>" : ' <span class="tag">' + esc(t("not found")) + "</span>") + "</span>").join("") +
        "</div>" + (apps.some((a) => a.found && !a.configured) ? '<div class="hint" style="margin-top:5px">' + esc(t("To connect an app, add a local OpenAI-compatible provider with base URL http://127.0.0.1:8080/v1 and pick a model from /v1/models.")) + "</div>" : "") + "</div>";
    }
    TM.setHTML(wrap, html);
  };

  function renderRunStatus(s) {
    const bin = (s.launcher || {}).binary;
    const launched = (s.launcher || {}).launched;
    const running = launched && launched.running;
    const g = gpu0(s);
    let html = '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("play") + '</span><h3>Server status</h3><div class="r"><span class="pill ' + (s.up ? "on" : "off") + '"><span class="dot ' + (s.up ? "live" : "down") + '"></span>' + (s.up ? "llama.cpp online" : "offline") + "</span></div></div>";
    html += '<div class="kv wide" style="grid-template-columns:repeat(4,minmax(0,1fr))">';
    html += '<div><div class="l">llama-server binary</div><div class="v mono" style="font-size:11px;word-break:break-all">' + (bin ? esc(bin) : "not found yet") + '</div>' + (bin ? "" : '<div class="hint">Install llama.cpp or type the path in the form →</div>') + "</div>";
    html += '<div><div class="l">Watching</div><div class="v mono">' + esc(s.root_url || "") + "</div>" + (s.is_router ? '<div class="hint">router mode · ' + esc(TM.fmt.base(s.router_ini || "")) + "</div>" : '<div class="hint">single server</div>') + "</div>";
    html += '<div><div class="l">Loaded worker</div><div class="v">' + (s.worker ? esc(s.worker.alias || s.worker.name) + ' <span class="muted">· :' + s.worker.port + " · " + TM.fmt.tok(s.worker.ctx) + " ctx</span>" : "none") + "</div>" + (s.worker ? '<div class="hint">' + esc(String(s.worker.ftype || "")) + "</div>" : '<div class="hint">' + (s.is_router ? "loads on first request" : "start a server") + "</div>") + "</div>";
    html += '<div><div class="l">Launched by dashboard</div><div class="v">' + (launched ? (running ? 'PID ' + esc(String(launched.pid)) + ' <span class="tag green">running</span>' : 'PID ' + esc(String(launched.pid)) + ' <span class="tag red">stopped</span>') : "–") + "</div>" + (launched ? '<div class="hint mono" style="font-size:10.5px">' + esc(TM.fmt.base(launched.model || "")) + "</div>" : '<div class="hint">works next to an existing router</div>') + "</div>";
    html += "</div>";
    if (launched && launched.command) html += '<div style="margin-top:11px"><div class="l" style="font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-weight:700;margin-bottom:4px">Last launch command</div><div class="code" style="font-size:10.5px">' + esc(launched.command) + '</div><div style="margin-top:7px;display:flex;gap:6px;flex-wrap:wrap"><button class="btn sm" data-action="copy-text" data-text="' + esc(launched.command) + '">' + TM.icon("copy") + 'Copy command</button>' + (running ? '<button class="btn sm danger" data-action="run-stop">' + TM.icon("stop") + "Stop server</button>" : "") + "</div></div>";
    if (!s.up && g) html += '<div class="hint" style="margin-top:10px">GPU right now: ' + esc(g.name) + " · " + TM.fmt.mb(g.mem_free_mb) + " free of " + TM.fmt.gb(g.mem_total_mb) + ". The Launcher suggests settings that fit.</div>";
    TM.setHTML("runStatus", html);
  }

  function renderRunModels(s) {
    const scan = TM.state.launcher.scan;
    const wrap = TM.el("runModels");
    if (!scan) { TM.setHTML(wrap, '<div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>1 · Pick a model</h3></div><div class="hint">Scanning for .gguf files…</div>'); return; }
    const models = (scan.models || []).filter((m) => m.kind === "model");
    const mmproj = (scan.models || []).filter((m) => m.kind === "mmproj");
    const sel = TM.state.launcher.selectedModel;
    const key = [models.length, sel || "", mmproj.length, scan.dirs ? scan.dirs.join(";") : "", TM.state.launcher.scanAt || 0].join("|");
    if (wrap.dataset.listKey === key) return;
    wrap.dataset.listKey = key;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>1 · Pick a model</h3><div class="r"><span class="muted">' + models.length + " found</span></div></div>";
    html += '<div style="display:flex;gap:7px;margin-bottom:9px"><input type="search" id="runSearch" placeholder="Filter models by name or folder…" autocomplete="off"><button class="btn sm" data-action="rescan" title="Rescan folders">' + TM.icon("refresh") + "</button></div>";
    if (!models.length) {
      html += '<div class="hint">No <b>.gguf</b> model files found in the usual folders (C:\\llama\\models, ~/models, ~/.lmstudio/models, the Hugging Face cache and this folder). Paste a full path in the form instead, or launch Token Monitor with <span class="mono">--models-dir D:\\models</span>.</div>';
    } else {
      html += '<div class="scan-list" id="runScanList">' + models.map((m) => '<button type="button" class="scan-item' + (sel === m.path ? " sel" : "") + '" data-action="run-pick" data-path="' + esc(m.path) + '" data-name="' + esc((m.name + " " + m.dir).toLowerCase()) + '"><span class="nm">' + esc(m.name) + '<span class="path">' + esc(m.dir) + '</span></span><span class="sz">' + num(m.size_gb, 1) + " GB</span></button>").join("") + "</div>";
      if (scan.truncated) html += '<div class="hint" style="margin-top:7px">List limited to the first results within the scan time budget; use the path field for anything missing.</div>';
    }
    if (mmproj.length) html += '<div class="hint" style="margin-top:9px">Vision projectors found: ' + mmproj.slice(0, 4).map((m) => "<span class=\"mono\">" + esc(m.name) + "</span>").join(", ") + (mmproj.length > 4 ? "…" : "") + "</div>";
    html += '<div class="hint" style="margin-top:9px">Scan folders: ' + esc((scan.dirs || []).slice(0, 5).join(" · ")) + "</div>";
    TM.setHTML(wrap, html);
  }

  TM.ensureRunForm = function (s) {
    const wrap = TM.el("runForm");
    if (!wrap) return;
    if (wrap.dataset.built === "1") return;
    wrap.dataset.built = "1";
    const f = TM.state.launcher.form;
    const kvOpts = ["q8_0", "q4_0", "f16", "q5_0", "q5_1", "q4_1", "iq4_nl"];
    const ctxOpts = [4096, 8192, 16384, 32768, 65536, 131072, 262144, 524288, 1048576];
    const html = '<div class="card-h"><span class="ico">' + TM.icon("tune") + '</span><h3>2 · Settings &amp; start</h3><div class="r"><span class="muted">suggested values fill in when you pick a model</span></div></div>' +
      '<div class="form-grid">' +
      '<label class="field full">llama-server binary<input type="text" id="runBinary" placeholder="C:\\path\\to\\llama-server.exe" value="' + esc(f.binary || "") + '"><small>Auto-detected from PATH, common folders and your running server. Override with the TOKEN_MONITOR_LLAMA_BIN environment variable.</small></label>' +
      '<label class="field full">Model file (.gguf)<input type="text" id="runModel" placeholder="Pick a model on the left or paste a full .gguf path" value="' + esc(f.model || "") + '"></label>' +
      '<label class="field full">Vision projector (mmproj, optional)<input type="text" id="runMmproj" placeholder="needed only for vision models" value="' + esc(f.mmproj || "") + '"></label>' +
      '<label class="field">Port<input type="number" id="runPort" min="1024" max="65535" value="' + esc(f.port || 8080) + '"><small>The dashboard switches to this port on start.</small></label>' +
      '<label class="field">Context length<select id="runCtx">' + ctxOpts.map((v) => '<option value="' + v + '"' + (Number(f.ctx) === v ? " selected" : "") + ">" + TM.fmt.exact(v) + " (" + TM.fmt.tok(v) + ")</option>").join("") + (ctxOpts.indexOf(Number(f.ctx)) === -1 ? '<option value="' + esc(f.ctx) + '" selected>' + esc(f.ctx) + "</option>" : "") + "</select><small>Tokens the model can remember at once.</small></label>" +
      '<label class="field">KV cache precision<select id="runKv">' + kvOpts.map((v) => '<option value="' + v + '"' + (v === f.kv ? " selected" : "") + ">" + v.toUpperCase() + "</option>").join("") + "</select><small>q8_0 default; q4_0 halves cache memory.</small></label>" +
      '<label class="field">Expert layers on CPU (n-cpu-moe)<input type="number" id="runNcm" min="0" max="512" placeholder="blank for dense models" value="' + esc(f.ncm == null ? "" : f.ncm) + '"><small>MoE only. Higher = less VRAM, slower.</small></label>' +
      '<label class="field">Threads<input type="number" id="runThreads" min="1" max="512" value="' + esc(f.threads || 8) + '"><small>One per physical core, capped at 8, is usually fastest.</small></label>' +
      '<label class="field">Model alias (optional)<input type="text" id="runAlias" placeholder="e.g. qwen4" value="' + esc(f.alias || "") + '"><small>Name shown to OpenAI-compatible clients.</small></label>' +
      '<label class="field full">Extra llama-server arguments (optional)<input type="text" id="runExtra" placeholder="e.g. --reasoning-budget 0 --no-warmup" value="' + esc(f.extra || "") + '"></label>' +
      "</div>" +
      '<div class="chip-row" style="margin-top:11px"><span class="muted" style="font-size:11px;align-self:center">' + esc(t("Quick profile")) + '</span>' +
      [["Chat · 32k", 32768, "q8_0"], ["Code · 64k", 65536, "q8_0"], ["Long docs · 128k", 131072, "q4_0"], ["Maximum · 256k", 262144, "q4_0"]].map((p) =>
        '<button type="button" class="chip profile" data-action="run-profile" data-ctx="' + p[1] + '" data-kv="' + p[2] + '">' + esc(t(p[0])) + "</button>").join("") +
      "</div>" +
      '<div id="runSuggest" class="hint" style="margin-top:11px"></div>' +
      '<div style="margin-top:11px"><div class="l" style="font-size:10.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.5px;font-weight:700;margin-bottom:4px">Command preview</div><div class="code" id="runCmd" style="font-size:10.5px"></div></div>' +
      '<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap;align-items:center"><button class="btn primary" data-action="run-start" id="runStartBtn">' + TM.icon("play") + 'Start llama-server</button><button class="btn" data-action="run-apply-suggest" id="runSuggestBtn">' + TM.icon("sparkles") + 'Use suggested settings</button><span class="hint">Binds to 127.0.0.1 only · logs are saved next to the dashboard data.</span></div>';
    wrap.innerHTML = html;
    TM.updateRunCmdPreview();
  };

  TM.readRunForm = function () {
    const g = (id) => (TM.el(id) || {}).value;
    const f = TM.state.launcher.form;
    f.binary = (g("runBinary") || "").trim();
    f.model = (g("runModel") || "").trim();
    f.mmproj = (g("runMmproj") || "").trim();
    f.port = Number(g("runPort") || 8080);
    f.ctx = Number(g("runCtx") || 32768);
    f.kv = g("runKv") || "q8_0";
    const ncm = (g("runNcm") || "").trim();
    f.ncm = ncm === "" ? null : Number(ncm);
    f.threads = Number(g("runThreads") || 8);
    f.alias = (g("runAlias") || "").trim();
    f.extra = (g("runExtra") || "").trim();
    return f;
  };

  TM.updateRunCmdPreview = function () {
    const el = TM.el("runCmd");
    if (!el) return;
    const f = TM.readRunForm();
    const parts = [f.binary || "llama-server", "-m", f.model || "<model.gguf>", "--host", "127.0.0.1", "--port", String(f.port || 8080), "--ctx-size", String(f.ctx || 32768), "--jinja", "--flash-attn", "on", "--cache-type-k", f.kv || "q8_0", "--cache-type-v", f.kv || "q8_0", "--metrics"];
    if (f.ncm != null && f.ncm !== "" && !isNaN(f.ncm)) parts.push("--n-cpu-moe", String(f.ncm));
    if (f.threads) parts.push("--threads", String(f.threads));
    if (f.mmproj) parts.push("--mmproj", f.mmproj);
    if (f.alias) parts.push("--alias", f.alias);
    if (f.extra) parts.push(f.extra);
    el.textContent = parts.map((p) => (/\s/.test(p) ? '"' + p + '"' : p)).join(" ");
  };

  function renderRunLog(s) {
    const wrap = TM.el("runLog");
    if (!wrap.dataset.built) {
      wrap.dataset.built = "1";
      wrap.innerHTML = '<div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>Server log</h3><div class="r"><span class="muted" id="runLogPath"></span><button class="btn sm" data-action="run-log-refresh">' + TM.icon("refresh") + "Refresh</button></div></div><div class=\"code scroll\" id=\"runLogBox\">No log yet. Start a server with the Launcher and its output appears here.</div>";
    }
  }

  TM.setRunLog = function (data) {
    const box = TM.el("runLogBox"), p = TM.el("runLogPath");
    if (!box) return;
    if (p) p.textContent = data && data.path ? TM.fmt.base(data.path) : "";
    if (!data || !data.lines || !data.lines.length) { box.textContent = "No log yet. Start a server with the Launcher and its output appears here."; return; }
    box.textContent = data.lines.join("\n");
    box.scrollTop = box.scrollHeight;
  };

  function renderRunTarget(s) {
    const wrap = TM.el("runTarget");
    if (!wrap.dataset.built) {
      wrap.dataset.built = "1";
      wrap.innerHTML = '<div class="card-h"><span class="ico">' + TM.icon("link") + '</span><h3>Connection</h3><div class="r"><span class="muted">watch any local llama.cpp-compatible server</span></div></div>' +
        '<div style="display:flex;gap:8px;flex-wrap:wrap;align-items:flex-end"><label class="field" style="flex:1;min-width:220px">Server URL<input type="text" id="targetUrl" placeholder="http://127.0.0.1:8080"></label><button class="btn primary" data-action="run-connect">' + TM.icon("link") + 'Connect</button></div>' +
        '<div class="hint" style="margin-top:8px">Only localhost URLs are allowed (127.0.0.1 or localhost, with an optional port). Works with llama.cpp router mode, a plain llama-server, or any OpenAI-compatible local server that exposes <span class="mono">/v1/models</span> and <span class="mono">/props</span> (for example LM Studio on port 1234).</div>';
    }
    const input = TM.el("targetUrl");
    if (input && document.activeElement !== input && !wrap.dataset.dirty) input.value = s.root_url || "";
  }

  /* ================================================================
   * MODELS & ROUTER
   * ================================================================ */
  TM.renderModels = function (s) {
    renderModelsAdvertised(s);
    renderModelsRouter(s);
    renderModelNotes(s);
    renderModelsProcs(s);
  };

  function renderModelNotes(s) {
    const wrap = TM.el("modelNotes");
    if (!wrap) return;
    const names = [];
    const push = (n) => { if (n && names.indexOf(n) === -1) names.push(n); };
    (s.models || []).forEach(push);
    (((TM.state || {}).routerData || {}).sections || []).forEach((sec) => push(sec.name));
    if (s.worker) push(s.worker.alias || s.worker.name);
    if (s.alias) push(s.alias);
    const notes = loadNotes();
    const key = names.join("|") + "#" + (s.worker ? (s.worker.alias || s.worker.name) : "");
    if (wrap.dataset.key === key) return;
    wrap.dataset.key = key;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("sparkles") + "</span><h3>" + esc(t("Model notebook")) + '</h3><div class="r"><span class="muted">' + esc(t("saved on this device")) + "</span></div></div>";
    html += '<div class="hint" style="margin-bottom:10px">' + esc(t("What each model is good for, its best preset or anything you keep forgetting. Notes stay in this browser.")) + "</div>";
    if (!names.length) {
      html += '<div class="hint">' + esc(t("No models seen yet. Start a server or load a preset and they appear here.")) + "</div>";
    } else {
      const loaded = s.worker ? (s.worker.alias || s.worker.name) : "";
      html += '<div class="note-list">' + names.map((name) => {
        const tags = [];
        if (name === loaded) tags.push('<span class="tag green">' + esc(t("loaded")) + "</span>");
        if ((s.models || []).indexOf(name) !== -1) tags.push('<span class="tag">' + esc(t("served")) + "</span>");
        if ((((TM.state || {}).routerData || {}).sections || []).some((x) => x.name === name)) tags.push('<span class="tag amber">' + esc(t("preset")) + "</span>");
        return '<div class="note-row"><div class="note-name"><b>' + esc(name) + "</b><span>" + tags.join(" ") + '</span></div><input class="note-input" type="text" maxlength="240" data-note-key="' + esc(name) + '" placeholder="' + esc(t("Add a note…")) + '" value="' + esc(notes[name] || "") + '"><button class="btn sm icon" data-action="note-clear" data-key="' + esc(name) + '" title="' + esc(t("Clear this note")) + '">' + TM.icon("trash") + "</button></div>";
      }).join("") + "</div>";
    }
    TM.setHTML(wrap, html);
  }

  function renderModelsAdvertised(s) {
    const models = s.models || [], alias = s.alias, w = s.worker;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>Models advertised by llama.cpp</h3><div class="r"><span class="muted">' + models.length + ' model' + (models.length === 1 ? "" : "s") + " · click to load</span></div></div>";
    if (!s.up) html += '<div class="hint">The server is offline. Start it from the Launcher tab to list models.</div>';
    else if (!models.length) html += '<div class="hint">No models reported by /v1/models.</div>';
    else {
      html += '<div class="model-chip-list">' + models.map((m) => {
        const cur = w && (m === alias || m === w.alias);
        return '<button class="model-chip' + (cur ? " cur" : "") + '" data-action="load-model" data-model="' + esc(m) + '" title="Load ' + esc(m) + '">' + TM.icon(cur ? "check" : "play") + "<span>" + esc(m) + "</span>" + (cur ? '<span class="tag green">loaded</span>' : "") + "</button>";
      }).join("") + "</div>";
      html += '<div class="hint" style="margin-top:10px">Clicking a model sends a one-token request so the router loads it. Loading a different model unloads the current one (one model at a time). Use <b>Unload</b> to free VRAM without stopping the router.</div>';
    }
    TM.setHTML("modelsAdvertised", html);
  }

  function renderModelsRouter(s) {
    const wrap = TM.el("modelsRouter");
    if (!s.router_ini) {
      TM.setHTML(wrap, '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>Router presets</h3></div><div class="hint">No router preset file was detected: this llama-server runs as a single-model server (no <span class="mono">--models-preset</span> argument). Use the Launcher to start servers, or restart llama-server with <span class="mono">--models-preset your-router.ini</span> to get multi-model presets and one-click tuning here.</div></div>');
      return;
    }
    const data = TM.state.routerData;
    const active = s.alias;
    let html = '<div class="card"><div class="card-h"><span class="ico">' + TM.icon("box") + '</span><h3>Router presets</h3><div class="r"><button class="btn sm" data-action="open-folder" data-which="router_ini">' + TM.icon("folder") + 'Open folder</button></div></div>';
    html += '<div class="hint" style="margin-bottom:10px">Preset file: <span class="mono">' + esc(s.router_ini) + "</span>. Edit context, KV and offload on the Tune tab; everything else stays untouched and every change makes a backup first.</div>";
    if (!data || !data.sections) html += '<div class="hint">Loading preset sections…</div>';
    else {
      html += '<div class="table-wrap"><table class="table"><thead><tr><th>Alias</th><th>Model</th><th class="num">Context</th><th>KV</th><th class="num">n-cpu-moe</th><th class="num">Threads</th><th>File</th><th></th></tr></thead><tbody>';
      data.sections.forEach((sec) => {
        const v = sec.values || {};
        const modelPath = v.model || "";
        const isCur = sec.name === active;
        html += '<tr><td><b>' + esc(sec.name) + "</b>" + (isCur ? ' <span class="tag green">active</span>' : sec.load_on_startup ? ' <span class="tag">startup</span>' : "") + "</td>" +
          '<td title="' + esc(modelPath) + '">' + esc(TM.fmt.base(modelPath) || "–") + "</td>" +
          '<td class="num">' + (v.c ? TM.fmt.exact(v.c) : "–") + "</td><td>" + esc(String(v.ctk || v.ctv || "default").toUpperCase()) + "</td>" +
          '<td class="num">' + esc(String(v["n-cpu-moe"] != null ? v["n-cpu-moe"] : "–")) + "</td><td class=\"num\">" + esc(String(v.t != null ? v.t : "–")) + "</td>" +
          "<td>" + (sec.exists ? '<span class="tag green">found</span>' : '<span class="tag red">missing</span>') + "</td>" +
          '<td class="right"><button class="btn sm" data-action="load-model" data-model="' + esc(sec.name) + '"' + (isCur ? " disabled" : "") + ">" + TM.icon("play") + (isCur ? "Loaded" : "Load") + "</button></td></tr>";
      });
      html += "</tbody></table></div>";
      html += '<div class="hint" style="margin-top:9px">Loading a preset makes the router swap the worker automatically. Changes to the INI take effect after restart, which Tune does for you.</div>';
    }
    html += "</div>";
    TM.setHTML(wrap, html);
  }

  function renderModelsProcs(s) {
    const procs = s.llama_processes || [], w = s.worker;
    let html = '<div class="card-h"><span class="ico">' + TM.icon("cpu") + '</span><h3>llama.cpp processes</h3><div class="r"><span class="muted">' + procs.length + ' running</span></div></div>';
    if (!procs.length) html += '<div class="hint">No llama-server processes found on this machine.</div>';
    else {
      html += '<div class="table-wrap"><table class="table"><thead><tr><th>PID</th><th>Role</th><th>Ports</th><th class="num">RAM</th><th>Command line</th><th></th></tr></thead><tbody>';
      procs.forEach((p) => {
        let role = '<span class="tag">server</span>';
        if ((p.cmdline_str || "").includes("--models-preset")) role = '<span class="tag amber">router</span>';
        else if (w && (p.ports || []).includes(w.port)) role = '<span class="tag green">worker · ' + esc(w.alias || w.name) + "</span>";
        else if (p.pid === (((s.launcher || {}).launched) || {}).pid) role = '<span class="tag green">dashboard</span>';
        html += '<tr><td class="mono">' + esc(p.pid) + "</td><td>" + role + '</td><td class="mono">' + esc((p.ports || []).join(", ") || "–") + '</td><td class="num">' + (p.mem_mb ? TM.fmt.mb(p.mem_mb) : "–") + '</td><td class="mono" style="font-size:11px;max-width:420px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="' + esc(p.cmdline_str || "") + '">' + esc(p.cmdline_str || "–") + '</td><td class="right"><button class="btn sm icon" data-action="copy-text" data-text="' + esc(p.cmdline_str || "") + '" title="Copy command line">' + TM.icon("copy") + "</button></td></tr>";
      });
      html += "</tbody></table></div>";
    }
    TM.setHTML("modelsProcs", html);
  }
})();
