/* Token Monitor core: namespace, icons, formatting, API helpers, toasts, dialogs */
(function () {
  "use strict";
  const TM = (window.TM = window.TM || {});
  TM.state = {
    snap: null,
    view: "overview",
    online: false,
    lastOk: 0,
    chat: { messages: [], streaming: false, controller: null, model: "", abort: false },
    launcher: {
      scan: null, scanAt: 0, scanLoading: false, selectedModel: null, suggest: null, suggestBusy: false, threadsAuto: true,
      form: { binary: "", model: "", mmproj: "", port: 8080, ctx: 32768, kv: "q8_0", ncm: null, threads: null, alias: "", extra: "" },
    },
    ui: { chartTab: "gen", gpuTab: "vram", lastSnapKey: "", tuneDirty: false },
    deferredInstall: null,
    reportCache: null,
  };

  /* ------------------------------ icons ------------------------------ */
  const P = {
    dash: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
    chat: '<path d="M21 12a8.5 8.5 0 0 1-12.3 7.6L3.5 21l1.4-5A8.5 8.5 0 1 1 21 12z"/>',
    tune: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1.5 14h5M9.5 8h5M17.5 16h5"/>',
    play: '<path d="M6 3.5l14 8.5-14 8.5z"/>',
    box: '<path d="M21 8l-9-5-9 5v8l9 5 9-5z"/><path d="M3.3 8.3L12 13l8.7-4.7M12 13v8.5"/>',
    help: '<circle cx="12" cy="12" r="9.5"/><path d="M9.2 9.3a2.9 2.9 0 1 1 4.1 2.6c-.9.5-1.3 1-1.3 2.1M12 17.3h.01"/>',
    download: '<path d="M12 3v12M7.5 10.5L12 15l4.5-4.5M4 20h16"/>',
    refresh: '<path d="M20 11a8 8 0 0 0-14.6-4L3 10M3 5v5h5M4 13a8 8 0 0 0 14.6 4L21 14M21 19v-5h-5"/>',
    bolt: '<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>',
    cpu: '<rect x="6" y="6" width="12" height="12" rx="2"/><path d="M9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 14h10l1-14M10 11v6M14 11v6"/>',
    send: '<path d="M21 3L10 14M21 3l-7 19-4-8-8-4z"/>',
    stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
    eject: '<path d="M5 17h14M12 5L5 14h14z"/>',
    globe: '<circle cx="12" cy="12" r="9.5"/><path d="M2.5 12h19M12 2.5c3 3 4.5 6.2 4.5 9.5s-1.5 6.5-4.5 9.5c-3-3-4.5-6.2-4.5-9.5S9 5.5 12 2.5z"/>',
    gpu: '<rect x="2" y="6" width="19" height="12" rx="2"/><circle cx="9" cy="12" r="2.6"/><path d="M14 10h4M14 14h4M5 18v3M18 18v3"/>',
    vram: '<path d="M3 8h18v9H3zM7 8V5M12 8V5M17 8V5M7 17v2M17 17v2"/>',
    ram: '<rect x="2.5" y="7" width="19" height="10" rx="1.5"/><path d="M6 10v4M10 10v4M14 10v4M18 10v4"/>',
    disk: '<ellipse cx="12" cy="6" rx="8" ry="3"/><path d="M4 6v6c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12v6c0 1.7 3.6 3 8 3s8-1.3 8-3v-6"/>',
    kv: '<path d="M4 7h16M4 12h16M4 17h10"/><circle cx="18" cy="17" r="2"/>',
    ctx: '<path d="M4 6h16M4 12h16M4 18h16"/><path d="M8 4v4M16 10v4M11 16v4"/>',
    speed: '<path d="M4.5 18a9 9 0 1 1 15 0"/><path d="M12 13l4-4"/><circle cx="12" cy="14" r="1.5"/>',
    power: '<path d="M12 2v10M6 6.5a8 8 0 1 0 12 0"/>',
    model: '<path d="M12 2.5l8.5 4.8v9.4L12 21.5l-8.5-4.8V7.3z"/><circle cx="12" cy="12" r="3"/>',
    check: '<path d="M4.5 12.5l5 5L20 6.5"/>',
    alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18h.01"/>',
    info: '<circle cx="12" cy="12" r="9.5"/><path d="M12 11v6M12 7.5h.01"/>',
    x: '<path d="M5 5l14 14M19 5L5 19"/>',
    external: '<path d="M14 3h7v7M21 3l-11 11M10 5H4v15h15v-6"/>',
    clock: '<circle cx="12" cy="12" r="9.5"/><path d="M12 6.5V12l3.8 2.3"/>',
    temp: '<path d="M10 13.5V5a2 2 0 1 1 4 0v8.5a4 4 0 1 1-4 0z"/>',
    link: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1.2 1.2M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1.2-1.2"/>',
    folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 2.5h8a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
    sparkles: '<path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8zM19 15l.9 2.1 2.1.9-2.1.9L19 21l-.9-2.1-2.1-.9 2.1-.9z"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>',
    rocket: '<path d="M5 15c-1.5 1.5-2 5-2 5s3.5-.5 5-2M9 12l3 3c4-3 7-7 8-12-5 1-9 4-12 8z"/><circle cx="15" cy="9" r="1.4"/><path d="M7 12L4 11c1-2 2.5-3.5 4.5-4L11 9M12 17l1 3c2-1 3.5-2.5 4-4.5L15 13"/>',
    copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/>',
    phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18.5h2"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
  };
  TM.icon = function (name, cls) {
    const body = P[name] || P.info;
    return '<svg class="' + (cls || "") + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + body + "</svg>";
  };
  TM.hydrateIcons = function (root) {
    (root || document).querySelectorAll("[data-ico]").forEach((el) => {
      el.innerHTML = TM.icon(el.getAttribute("data-ico"));
    });
  };

  /* ------------------------------ format ------------------------------ */
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  TM.esc = esc;
  TM.fmt = {
    num(v, d) {
      if (v == null || isNaN(v)) return "–";
      return Number(v).toLocaleString("en-US", { minimumFractionDigits: d || 0, maximumFractionDigits: d == null ? 1 : d });
    },
    tok(n) {
      n = Number(n) || 0;
      if (n >= 1048576) return (n / 1048576).toFixed(n % 1048576 === 0 ? 0 : 2).replace(/\.?0+$/, "") + "M";
      if (n >= 1000) return (n / 1000).toFixed(n % 1000 === 0 ? 0 : 1).replace(/\.0$/, "") + "k";
      return String(Math.round(n));
    },
    exact(n) { return (Number(n) || 0).toLocaleString("en-US"); },
    gb(mb, d) {
      if (mb == null || isNaN(mb)) return "–";
      return (mb / 1024).toFixed(d == null ? 1 : d) + " GB";
    },
    mb(mb) {
      if (mb == null || isNaN(mb)) return "–";
      return mb >= 1024 ? (mb / 1024).toFixed(1) + " GB" : Math.round(mb) + " MB";
    },
    clock(ts) {
      const d = ts ? new Date(ts * 1000) : new Date();
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });
    },
    shortClock(ts) {
      const d = ts ? new Date(ts * 1000) : new Date();
      return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    },
    ago(ts) {
      if (!ts) return "never";
      const s = Math.max(0, Math.round(Date.now() / 1000 - ts));
      if (s < 5) return "just now";
      if (s < 60) return s + "s ago";
      if (s < 3600) return Math.round(s / 60) + "m ago";
      return Math.round(s / 3600) + "h ago";
    },
    uptime(s) {
      s = Number(s) || 0;
      const d = Math.floor(s / 86400), h = Math.floor((s % 86400) / 3600), m = Math.floor((s % 3600) / 60);
      return (d ? d + "d " : "") + (h ? h + "h " : "") + m + "m";
    },
    bytes(b) {
      b = Number(b) || 0;
      if (b >= 1073741824) return (b / 1073741824).toFixed(2) + " GB";
      if (b >= 1048576) return (b / 1048576).toFixed(1) + " MB";
      if (b >= 1024) return (b / 1024).toFixed(0) + " KB";
      return b + " B";
    },
    base(p) {
      const parts = String(p || "").replace(/[\\/]+$/, "").split(/[\\/]/);
      return parts[parts.length - 1] || p || "";
    },
  };

  /* ------------------------------ API ------------------------------ */
  TM.api = async function (path, opts) {
    opts = opts || {};
    const init = { method: opts.method || (opts.body !== undefined ? "POST" : "GET"), headers: {} };
    if (opts.body !== undefined) {
      init.headers["Content-Type"] = "application/json";
      init.body = JSON.stringify(opts.body);
    }
    if (opts.signal) init.signal = opts.signal;
    let res;
    try {
      res = await fetch(path, init);
    } catch (e) {
      const err = new Error("Cannot reach Token Monitor (is the Python server running?)");
      err.network = true;
      throw err;
    }
    let data = null;
    const text = await res.text();
    try { data = text ? JSON.parse(text) : {}; } catch (e) { data = { error: text.slice(0, 300) }; }
    if (!res.ok) {
      const msg = (data && data.error) || ("Request failed (" + res.status + ")");
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  };
  TM.get = (p, opts) => TM.api(p, Object.assign({ method: "GET" }, opts || {}));
  TM.post = (p, body, opts) => TM.api(p, Object.assign({ method: "POST", body: body || {} }, opts || {}));

  /* ------------------------------ toast ------------------------------ */
  TM.toast = function (msg, kind, ms) {
    const root = document.getElementById("toastRoot");
    const el = document.createElement("div");
    el.className = "toast " + (kind || "");
    el.innerHTML = msg;
    root.appendChild(el);
    setTimeout(() => {
      el.style.opacity = "0";
      el.style.transition = "opacity .25s";
      setTimeout(() => el.remove(), 300);
    }, ms || (kind === "err" ? 6500 : 3800));
  };

  /* ------------------------------ modal ------------------------------ */
  let modalCb = null;
  TM.modal = function (opts) {
    const root = document.getElementById("modalRoot");
    modalCb = opts.onOk || null;
    root.innerHTML = '<div class="modal-back" data-modal-back>' +
      '<div class="modal" role="dialog" aria-modal="true">' +
      "<h3>" + esc(opts.title || "Confirm") + "</h3>" +
      '<div class="modal-body">' + (opts.html || "") + "</div>" +
      '<div class="foot">' +
      '<button class="btn ghost" data-modal-close>' + esc(opts.cancelText || "Cancel") + "</button>" +
      '<button class="btn ' + (opts.danger ? "danger" : "primary") + '" data-modal-ok>' + esc(opts.okText || "Confirm") + "</button>" +
      "</div></div></div>";
    root.querySelector("[data-modal-ok]").focus();
  };
  TM.closeModal = function () {
    document.getElementById("modalRoot").innerHTML = "";
    modalCb = null;
  };
  TM.modalOk = async function () {
    const btn = document.querySelector("[data-modal-ok]");
    if (!btn) return;
    if (!modalCb) { TM.closeModal(); return; }
    btn.classList.add("busy");
    try {
      const res = await modalCb();
      if (res !== false) TM.closeModal();
    } catch (e) {
      TM.toast(esc(e.message || e), "err");
    } finally {
      btn.classList.remove("busy");
    }
  };
  document.addEventListener("click", (e) => {
    if (e.target.closest("[data-modal-close]")) { TM.closeModal(); return; }
    if (e.target.closest("[data-modal-ok]")) { TM.modalOk(); return; }
    if (e.target.matches && e.target.matches("[data-modal-back]")) TM.closeModal();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (document.querySelector("[data-modal-ok]")) { TM.closeModal(); }
      if (TM.state.chat.streaming) TM.stopChat && TM.stopChat();
    }
  });

  /* ------------------------------ small DOM helpers ------------------------------ */
  TM.el = function (id) { return document.getElementById(id); };
  TM.setHTML = function (id, html) {
    const el = typeof id === "string" ? document.getElementById(id) : id;
    if (el && el._html !== html) { el.innerHTML = html; el._html = html; }
    return el;
  };
  TM.spark = function (pts, color, w, h) {
    if (!pts || pts.length < 2) return "";
    const min = Math.min.apply(null, pts), max = Math.max.apply(null, pts);
    const rng = max - min || 1;
    const d = pts.map((v, i) => (i ? "L" : "M") + ((i / (pts.length - 1)) * w).toFixed(1) + " " + (h - ((v - min) / rng) * h).toFixed(1)).join(" ");
    return '<svg viewBox="0 0 ' + w + " " + h + '" style="width:' + w + "px;height:" + h + 'px" preserveAspectRatio="none"><path d="' + d + '" fill="none" stroke="' + color + '" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  };
})();
