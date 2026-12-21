/* Token Monitor i18n: language picker plus exact-text translation of the UI shell.
   English is the source language: a dictionary maps an English string to its translation.
   Only long-lived UI text is translated (navigation, headings, buttons, labels); model
   output and the technical guide body stay as the model wrote them. */
(function () {
  "use strict";
  const TM = (window.TM = window.TM || {});
  const STORE = "tm.lang";

  const LANGUAGES = [
    { code: "en", name: "English" },
    { code: "zh-Hans", name: "简体中文" },
    { code: "es", name: "Español" },
    { code: "ja", name: "日本語" },
  ];

  const DICTS = {
    "zh-Hans": {
      /* navigation and titles */
      "Dashboard": "仪表盘", "Playground": "试玩场", "Tune & optimise": "调优与优化",
      "Launcher": "启动器", "Models & router": "模型与路由", "Help & guide": "帮助与指南",
      "Home": "首页", "Chat": "聊天", "Tune": "调优", "Run": "运行", "Models": "模型", "Help": "帮助",
      "live telemetry & charts": "实时遥测与图表", "stream replies from your local model": "流式输出本地模型的回复",
      "hardware-aware settings": "硬件感知设置", "start a llama.cpp server": "启动 llama.cpp 服务器",
      "advertised models and presets": "可用模型与预设", "everything explained": "全部说明",
      "live telemetry": "实时遥测",
      /* shell */
      "llama.cpp control centre": "llama.cpp 控制中心",
      "llama.cpp target": "llama.cpp 目标",
      "Install app": "安装应用",
      "Refresh now": "立即刷新",
      "Connecting": "连接中",
      "no model": "未加载模型",
      "Language": "语言",
      /* dashboard */
      "Everything happening inside llama.cpp right now: live tokens per second, GPU, memory and the model that is loaded.":
        "llama.cpp 此刻发生的一切：实时每秒令牌数、GPU、内存和已加载的模型。",
      "Quick speed test": "快速速度测试",
      "Export report": "导出报告",
      /* playground */
      "Chat with the loaded model through the dashboard. Tokens stream straight from llama.cpp, so you can watch the real speed as it writes.":
        "通过仪表盘与已加载的模型聊天。令牌直接从 llama.cpp 流式输出，因此可以边写边看真实速度。",
      "New chat": "新对话",
      "Send": "发送",
      "Stop": "停止",
      "+ Save prompt": "+ 保存提示词",
      "Ask the model something…  (Enter to send, Shift+Enter for a new line)":
        "向模型提问…（Enter 发送，Shift+Enter 换行）",
      /* tune */
      "Hardware-aware advice for your loaded model. Estimates come from the real GGUF layout and the VRAM that is actually free right now.":
        "针对已加载模型的硬件建议。估算来自真实的 GGUF 结构和当前实际可用的显存。",
      "Re-analyse": "重新分析",
      /* launcher */
      "Start a llama.cpp server without touching a terminal: pick a model, let Token Monitor suggest safe settings, press start. Works for a single server next to a router too.":
        "无需终端即可启动 llama.cpp 服务器：选择模型，让 Token Monitor 建议安全设置，然后点击启动。单服务器和路由器并存时同样适用。",
      "Rescan models": "重新扫描模型",
      /* models */
      "Models advertised by llama.cpp and the presets of your router INI file. Load or unload them and see every llama-server process at a glance.":
        "llama.cpp 公布的模型以及路由器 INI 文件的预设。加载或卸载模型，并一览所有 llama-server 进程。",
      "Unload model": "卸载模型",
      "Rescan": "重新扫描",
      /* help */
      "Help & guide": "帮助与指南",
      "Plain-language explanations of everything on this dashboard, plus step-by-step guides for running local models on any computer.":
        "用通俗语言解释仪表盘上的每一项，并提供在任何电脑上运行本地模型的分步指南。",
      "Run a model in 3 steps": "三步运行模型",
      "Understanding the numbers": "理解这些数字",
      "Hardware advice that works anywhere": "适用于任何硬件的建议",
      "Keyboard shortcuts": "键盘快捷键",
      "Tokens per second (tok/s)": "每秒令牌数（tok/s）",
      "Why two memories: VRAM and RAM": "为什么有两种内存：显存与内存",
      "Reading the charts": "读懂图表",
      "Speed tests & the scoring": "速度测试与评分",
      "NVIDIA, AMD, Intel, Apple": "NVIDIA、AMD、Intel、Apple",
      "What the Tune tab can change": "调优页可以改变什么",
      "Choosing settings by hand": "手动选择设置",
      "Using it from your phone (PWA)": "在手机上使用（PWA）",
      "Troubleshooting": "故障排除",
      "Privacy & safety": "隐私与安全",
      "Jump between tabs": "在标签页之间跳转",
      "Run a quick speed test (Dashboard)": "运行快速速度测试（仪表盘）",
      "Send message / new line in Playground": "在试玩场发送消息 / 换行",
      "Close dialog or stop the stream": "关闭对话框或停止输出",
    },
    "es": {
      "Dashboard": "Panel", "Tune & optimise": "Ajustar y optimizar", "Launcher": "Lanzador",
      "Models & router": "Modelos y router", "Help & guide": "Ayuda y guía",
      "Home": "Inicio", "Chat": "Chat", "Tune": "Ajustar", "Run": "Ejecutar", "Models": "Modelos", "Help": "Ayuda",
      "llama.cpp control centre": "centro de control de llama.cpp",
      "llama.cpp target": "destino de llama.cpp",
      "Install app": "Instalar app", "Refresh now": "Actualizar ahora", "Connecting": "Conectando",
      "no model": "sin modelo", "Quick speed test": "Prueba rápida de velocidad",
      "Export report": "Exportar informe", "New chat": "Nuevo chat", "Send": "Enviar", "Stop": "Detener",
      "+ Save prompt": "+ Guardar prompt", "Rescan": "Reescanear", "Unload model": "Descargar modelo",
      "Troubleshooting": "Solución de problemas", "Privacy & safety": "Privacidad y seguridad",
      "Keyboard shortcuts": "Atajos de teclado", "Language": "Idioma",
    },
    "ja": {
      "Dashboard": "ダッシュボード", "Playground": "プレイグラウンド", "Tune & optimise": "チューニングと最適化",
      "Launcher": "ランチャー", "Models & router": "モデルとルーター", "Help & guide": "ヘルプとガイド",
      "Home": "ホーム", "Chat": "チャット", "Tune": "チューニング", "Run": "実行", "Models": "モデル", "Help": "ヘルプ",
      "llama.cpp control centre": "llama.cpp コントロールセンター",
      "llama.cpp target": "llama.cpp の接続先",
      "Install app": "アプリをインストール", "Refresh now": "今すぐ更新", "Connecting": "接続中",
      "no model": "モデルなし", "Quick speed test": "クイック速度テスト",
      "Export report": "レポートを書き出す", "New chat": "新しいチャット", "Send": "送信", "Stop": "停止",
      "+ Save prompt": "+ プロンプトを保存", "Rescan": "再スキャン", "Unload model": "モデルを解放",
      "Troubleshooting": "トラブルシューティング", "Privacy & safety": "プライバシーと安全性",
      "Keyboard shortcuts": "キーボードショートカット", "Language": "言語",
    },
  };

  function normalize(code) {
    const c = String(code || "").toLowerCase();
    if (c.startsWith("zh")) return "zh-Hans";
    if (c.startsWith("es")) return "es";
    if (c.startsWith("ja")) return "ja";
    return "en";
  }

  let lang = "en";
  try {
    const saved = localStorage.getItem(STORE);
    lang = saved ? normalize(saved) : normalize(navigator.language);
  } catch (e) { /* storage blocked */ }

  function t(text) {
    const d = DICTS[lang];
    return (d && Object.prototype.hasOwnProperty.call(d, text)) ? d[text] : text;
  }

  const SKIP = /^(SCRIPT|STYLE|TEXTAREA|CODE|PRE|KBD|SAMP)$/;
  /* Remember the English source so switching language (or back to English) is lossless. */
  const ORIG_TEXT = new WeakMap();
  const ORIG_ATTR = new WeakMap();

  function translateText(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || SKIP.test(p.tagName)) return NodeFilter.FILTER_REJECT;
        if (p.closest("[data-i18n-skip]")) return NodeFilter.FILTER_REJECT;
        return n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((n) => {
      if (!ORIG_TEXT.has(n)) ORIG_TEXT.set(n, n.nodeValue);
      const raw = ORIG_TEXT.get(n), trimmed = raw.trim();
      const lead = raw.match(/^\s*/)[0], trail = raw.match(/\s*$/)[0];
      const tr = t(trimmed);
      n.nodeValue = tr === trimmed ? raw : lead + tr + trail;
    });
  }

  function translateAttrs(root) {
    root.querySelectorAll("[placeholder],[title],[aria-label]").forEach((el) => {
      if (el.closest("[data-i18n-skip]")) return;
      let orig = ORIG_ATTR.get(el);
      if (!orig) { orig = {}; ORIG_ATTR.set(el, orig); }
      ["placeholder", "title", "aria-label"].forEach((a) => {
        if (!(a in orig)) {
          const v = el.getAttribute(a);
          if (v == null) return;
          orig[a] = v;
        }
        const v = orig[a], tr = t(v);
        el.setAttribute(a, tr);
      });
    });
  }

  function apply(root) {
    root = root || document;
    translateText(root);
    translateAttrs(root);
  }

  function renderPicker() {
    document.querySelectorAll("#langSelect").forEach((sel) => {
      sel.innerHTML = LANGUAGES.map((l) =>
        '<option value="' + l.code + '"' + (l.code === lang ? " selected" : "") + ">" + l.name + "</option>").join("");
      sel.setAttribute("aria-label", t("Language"));
    });
  }

  function setLang(code) {
    lang = normalize(code);
    try { localStorage.setItem(STORE, lang); } catch (e) { /* ignore */ }
    document.documentElement.lang = lang;
    renderPicker();
    apply(document);
    window.dispatchEvent(new CustomEvent("tm:lang", { detail: { lang } }));
  }

  document.addEventListener("change", (e) => {
    if (e.target && e.target.id === "langSelect") setLang(e.target.value);
  });

  TM.i18n = { t, apply, setLang, get lang() { return lang; }, languages: LANGUAGES };
  TM.t = t;

  function init() {
    document.documentElement.lang = lang;
    renderPicker();
    apply(document);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
