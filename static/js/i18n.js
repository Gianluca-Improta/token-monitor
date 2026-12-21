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
    { code: "de", name: "Deutsch" },
    { code: "fr", name: "Français" },
    { code: "pt-BR", name: "Português (Brasil)" },
    { code: "ko", name: "한국어" },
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
      "Stack health": "系统状态", "Copy diagnostics": "复制诊断信息",
      "Excellent": "极佳", "Good": "良好", "Needs attention": "需要关注", "Critical": "严重",
      "Speed tests": "速度测试", "latest first": "最新在前", "Receipt": "回执", "Card": "卡片",
      "Run speed test": "运行速度测试", "Running…": "运行中…",
      "Model notebook": "模型笔记", "saved on this device": "保存在本设备", "Add a note…": "添加笔记…",
      "Clear this note": "清除笔记", "loaded": "已加载", "served": "已提供", "preset": "预设",
      "Quick profile": "快速配置", "Export chat": "导出对话",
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
      "Stack health": "Estado del sistema", "Copy diagnostics": "Copiar diagnóstico",
      "Excellent": "Excelente", "Good": "Bueno", "Needs attention": "Requiere atención", "Critical": "Crítico",
      "Speed tests": "Pruebas de velocidad", "latest first": "más reciente primero", "Receipt": "Comprobante", "Card": "Tarjeta",
      "Run speed test": "Ejecutar prueba de velocidad", "Running…": "Ejecutando…",
      "Model notebook": "Cuaderno de modelos", "saved on this device": "guardado en este dispositivo",
      "Add a note…": "Añadir una nota…", "Clear this note": "Borrar esta nota",
      "loaded": "cargado", "served": "servido", "preset": "preajuste", "Quick profile": "Perfil rápido",
      "Export chat": "Exportar chat",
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
      "Stack health": "システム状態", "Copy diagnostics": "診断をコピー",
      "Excellent": "最高", "Good": "良好", "Needs attention": "要注意", "Critical": "重大",
      "Speed tests": "速度テスト", "latest first": "新しい順", "Receipt": "記録", "Card": "カード",
      "Run speed test": "速度テストを実行", "Running…": "実行中…",
      "Model notebook": "モデルノート", "saved on this device": "この端末に保存",
      "Add a note…": "メモを追加…", "Clear this note": "メモを消去",
      "loaded": "読み込み済み", "served": "提供中", "preset": "プリセット", "Quick profile": "クイックプロファイル",
      "Export chat": "チャットを書き出す",
    },
    "de": {
      "Dashboard": "Übersicht", "Playground": "Spielwiese", "Tune & optimise": "Optimieren",
      "Launcher": "Starter", "Models & router": "Modelle & Router", "Help & guide": "Hilfe & Anleitung",
      "Home": "Start", "Chat": "Chat", "Tune": "Optimieren", "Run": "Starten", "Models": "Modelle", "Help": "Hilfe",
      "live telemetry & charts": "Live-Telemetrie & Diagramme", "stream replies from your local model": "Antworten deines lokalen Modells streamen",
      "hardware-aware settings": "hardwaregerechte Einstellungen", "start a llama.cpp server": "llama.cpp-Server starten",
      "advertised models and presets": "verfügbare Modelle und Presets", "everything explained": "alles erklärt",
      "llama.cpp control centre": "llama.cpp-Kontrollzentrum", "llama.cpp target": "llama.cpp-Ziel",
      "Install app": "App installieren", "Refresh now": "Jetzt aktualisieren", "Connecting": "Verbinde",
      "no model": "kein Modell", "Language": "Sprache",
      "Quick speed test": "Schneller Geschwindigkeitstest", "Export report": "Bericht exportieren",
      "New chat": "Neuer Chat", "Send": "Senden", "Stop": "Stopp", "+ Save prompt": "+ Prompt speichern",
      "Unload model": "Modell entladen", "Rescan": "Neu scannen",
      "Stack health": "Systemzustand", "Copy diagnostics": "Diagnose kopieren",
      "Excellent": "Ausgezeichnet", "Good": "Gut", "Needs attention": "Braucht Aufmerksamkeit", "Critical": "Kritisch",
      "Speed tests": "Geschwindigkeitstests", "latest first": "neueste zuerst", "Receipt": "Beleg", "Card": "Karte",
      "Run speed test": "Speed-Test starten", "Running…": "Läuft…",
      "Model notebook": "Modell-Notizbuch", "saved on this device": "auf diesem Gerät gespeichert",
      "Add a note…": "Notiz hinzufügen…", "Clear this note": "Notiz löschen",
      "loaded": "geladen", "served": "verfügbar", "preset": "Preset", "Quick profile": "Schnellprofil",
      "Export chat": "Chat exportieren",
      "Troubleshooting": "Fehlerbehebung", "Privacy & safety": "Datenschutz & Sicherheit", "Keyboard shortcuts": "Tastaturkürzel",
    },
    "fr": {
      "Dashboard": "Tableau de bord", "Playground": "Aire de jeu", "Tune & optimise": "Régler et optimiser",
      "Launcher": "Lanceur", "Models & router": "Modèles et routeur", "Help & guide": "Aide et guide",
      "Home": "Accueil", "Chat": "Chat", "Tune": "Régler", "Run": "Lancer", "Models": "Modèles", "Help": "Aide",
      "live telemetry & charts": "télémétrie et graphiques en direct", "stream replies from your local model": "réponses de votre modèle local en streaming",
      "hardware-aware settings": "réglages adaptés au matériel", "start a llama.cpp server": "démarrer un serveur llama.cpp",
      "advertised models and presets": "modèles et préréglages disponibles", "everything explained": "tout expliqué",
      "llama.cpp control centre": "centre de contrôle llama.cpp", "llama.cpp target": "cible llama.cpp",
      "Install app": "Installer l'application", "Refresh now": "Actualiser", "Connecting": "Connexion",
      "no model": "aucun modèle", "Language": "Langue",
      "Quick speed test": "Test de vitesse rapide", "Export report": "Exporter le rapport",
      "New chat": "Nouveau chat", "Send": "Envoyer", "Stop": "Arrêter", "+ Save prompt": "+ Enregistrer le prompt",
      "Unload model": "Décharger le modèle", "Rescan": "Rescanner",
      "Stack health": "État du système", "Copy diagnostics": "Copier les diagnostics",
      "Excellent": "Excellent", "Good": "Bon", "Needs attention": "À surveiller", "Critical": "Critique",
      "Speed tests": "Tests de vitesse", "latest first": "plus récent d'abord", "Receipt": "Reçu", "Card": "Carte",
      "Run speed test": "Lancer le test de vitesse", "Running…": "En cours…",
      "Model notebook": "Carnet des modèles", "saved on this device": "enregistré sur cet appareil",
      "Add a note…": "Ajouter une note…", "Clear this note": "Effacer cette note",
      "loaded": "chargé", "served": "servi", "preset": "préréglage", "Quick profile": "Profil rapide",
      "Export chat": "Exporter le chat",
      "Troubleshooting": "Dépannage", "Privacy & safety": "Confidentialité et sécurité", "Keyboard shortcuts": "Raccourcis clavier",
    },
    "pt-BR": {
      "Dashboard": "Painel", "Playground": "Playground", "Tune & optimise": "Ajustar e otimizar",
      "Launcher": "Iniciador", "Models & router": "Modelos e roteador", "Help & guide": "Ajuda e guia",
      "Home": "Início", "Chat": "Chat", "Tune": "Ajustar", "Run": "Iniciar", "Models": "Modelos", "Help": "Ajuda",
      "live telemetry & charts": "telemetria e gráficos ao vivo", "stream replies from your local model": "respostas do seu modelo local em streaming",
      "hardware-aware settings": "configurações conforme o hardware", "start a llama.cpp server": "iniciar um servidor llama.cpp",
      "advertised models and presets": "modelos e predefinições disponíveis", "everything explained": "tudo explicado",
      "llama.cpp control centre": "centro de controle llama.cpp", "llama.cpp target": "alvo do llama.cpp",
      "Install app": "Instalar app", "Refresh now": "Atualizar agora", "Connecting": "Conectando",
      "no model": "sem modelo", "Language": "Idioma",
      "Quick speed test": "Teste rápido de velocidade", "Export report": "Exportar relatório",
      "New chat": "Novo chat", "Send": "Enviar", "Stop": "Parar", "+ Save prompt": "+ Salvar prompt",
      "Unload model": "Descarregar modelo", "Rescan": "Reexaminar",
      "Stack health": "Saúde do sistema", "Copy diagnostics": "Copiar diagnóstico",
      "Excellent": "Excelente", "Good": "Bom", "Needs attention": "Precisa de atenção", "Critical": "Crítico",
      "Speed tests": "Testes de velocidade", "latest first": "mais recente primeiro", "Receipt": "Comprovante", "Card": "Cartão",
      "Run speed test": "Rodar teste de velocidade", "Running…": "Executando…",
      "Model notebook": "Caderno de modelos", "saved on this device": "salvo neste dispositivo",
      "Add a note…": "Adicionar nota…", "Clear this note": "Limpar esta nota",
      "loaded": "carregado", "served": "servido", "preset": "predefinição", "Quick profile": "Perfil rápido",
      "Export chat": "Exportar chat",
      "Troubleshooting": "Solução de problemas", "Privacy & safety": "Privacidade e segurança", "Keyboard shortcuts": "Atalhos de teclado",
    },
    "ko": {
      "Dashboard": "대시보드", "Playground": "플레이그라운드", "Tune & optimise": "튜닝 및 최적화",
      "Launcher": "런처", "Models & router": "모델 및 라우터", "Help & guide": "도움말 및 가이드",
      "Home": "홈", "Chat": "채팅", "Tune": "튜닝", "Run": "실행", "Models": "모델", "Help": "도움말",
      "live telemetry & charts": "실시간 텔레메트리 및 차트", "stream replies from your local model": "로컬 모델의 응답을 스트리밍",
      "hardware-aware settings": "하드웨어 맞춤 설정", "start a llama.cpp server": "llama.cpp 서버 시작",
      "advertised models and presets": "제공되는 모델과 프리셋", "everything explained": "모든 설명",
      "llama.cpp control centre": "llama.cpp 컨트롤 센터", "llama.cpp target": "llama.cpp 대상",
      "Install app": "앱 설치", "Refresh now": "지금 새로고침", "Connecting": "연결 중",
      "no model": "모델 없음", "Language": "언어",
      "Quick speed test": "빠른 속도 테스트", "Export report": "보고서 내보내기",
      "New chat": "새 채팅", "Send": "보내기", "Stop": "중지", "+ Save prompt": "+ 프롬프트 저장",
      "Unload model": "모델 언로드", "Rescan": "다시 검색",
      "Stack health": "시스템 상태", "Copy diagnostics": "진단 복사",
      "Excellent": "최상", "Good": "좋음", "Needs attention": "주의 필요", "Critical": "심각",
      "Speed tests": "속도 테스트", "latest first": "최신순", "Receipt": "기록", "Card": "카드",
      "Run speed test": "속도 테스트 실행", "Running…": "실행 중…",
      "Model notebook": "모델 노트북", "saved on this device": "이 기기에 저장됨",
      "Add a note…": "메모 추가…", "Clear this note": "메모 지우기",
      "loaded": "로드됨", "served": "제공됨", "preset": "프리셋", "Quick profile": "빠른 프로필",
      "Export chat": "채팅 내보내기",
      "Troubleshooting": "문제 해결", "Privacy & safety": "개인정보 및 안전", "Keyboard shortcuts": "키보드 단축키",
    },
  };

  /* Newer UI strings, kept together so a language can be filled in gradually.
     Anything missing simply falls back to English. */
  const EXTRA = {
    "zh-Hans": {
      "Display": "显示", "Mode": "模式", "Simple": "简洁", "Advanced": "高级", "Density": "密度",
      "Compact": "紧凑", "Comfortable": "舒适", "Large": "大", "Width": "宽度", "Contained": "适中",
      "Wide": "宽", "Full": "全宽", "Take the tour": "开始导览", "Skip": "跳过", "Back": "上一步",
      "Next": "下一步", "Done": "完成", "Efficiency": "效率", "Requests": "请求数",
      "Prompt tokens": "提示令牌", "Tokens written": "已生成令牌", "Average tok/s": "平均 tok/s",
      "Best tok/s": "最佳 tok/s", "Session uptime": "本次运行时长", "First-run setup": "首次设置",
      "Check again": "重新检查", "Install llama.cpp": "安装 llama.cpp",
      "Model for your hardware": "适合你硬件的模型", "Your AI apps": "你的 AI 应用",
      "configured": "已配置", "found": "已找到", "not found": "未找到", "Zoom": "缩放",
    },
    "es": {
      "Display": "Mostrar", "Mode": "Modo", "Simple": "Simple", "Advanced": "Avanzado", "Density": "Densidad",
      "Compact": "Compacto", "Comfortable": "Cómodo", "Large": "Grande", "Width": "Ancho", "Contained": "Contenido",
      "Wide": "Amplio", "Full": "Completo", "Take the tour": "Hacer el recorrido", "Skip": "Omitir", "Back": "Atrás",
      "Next": "Siguiente", "Done": "Hecho", "Efficiency": "Eficiencia", "Requests": "Solicitudes",
      "Prompt tokens": "Tokens de prompt", "Tokens written": "Tokens escritos", "Average tok/s": "tok/s medio",
      "Best tok/s": "Mejor tok/s", "Session uptime": "Tiempo de sesión", "First-run setup": "Configuración inicial",
      "Check again": "Comprobar de nuevo", "Install llama.cpp": "Instalar llama.cpp",
      "Model for your hardware": "Modelo para tu hardware", "Your AI apps": "Tus apps de IA",
      "configured": "configurado", "found": "encontrado", "not found": "no encontrado", "Zoom": "Zoom",
    },
    "ja": {
      "Display": "表示", "Mode": "モード", "Simple": "シンプル", "Advanced": "詳細", "Density": "密度",
      "Compact": "コンパクト", "Comfortable": "標準", "Large": "大きい", "Width": "幅", "Contained": "標準幅",
      "Wide": "広い", "Full": "全幅", "Take the tour": "ツアーを見る", "Skip": "スキップ", "Back": "戻る",
      "Next": "次へ", "Done": "完了", "Efficiency": "効率", "Requests": "リクエスト",
      "Prompt tokens": "プロンプトトークン", "Tokens written": "生成トークン", "Average tok/s": "平均 tok/s",
      "Best tok/s": "最高 tok/s", "Session uptime": "セッション稼働時間", "First-run setup": "初回セットアップ",
      "Check again": "再確認", "Install llama.cpp": "llama.cpp をインストール",
      "Model for your hardware": "あなたのハードウェア向けモデル", "Your AI apps": "あなたの AI アプリ",
      "configured": "設定済み", "found": "検出", "not found": "未検出", "Zoom": "ズーム",
    },
    "de": {
      "Display": "Anzeige", "Mode": "Modus", "Simple": "Einfach", "Advanced": "Erweitert", "Density": "Dichte",
      "Compact": "Kompakt", "Comfortable": "Komfortabel", "Large": "Groß", "Width": "Breite", "Contained": "Mittel",
      "Wide": "Breit", "Full": "Voll", "Take the tour": "Tour starten", "Skip": "Überspringen", "Back": "Zurück",
      "Next": "Weiter", "Done": "Fertig", "Efficiency": "Effizienz", "Requests": "Anfragen",
      "Prompt tokens": "Prompt-Token", "Tokens written": "Geschriebene Token", "Average tok/s": "Durchschnitt tok/s",
      "Best tok/s": "Beste tok/s", "Session uptime": "Sitzungsdauer", "First-run setup": "Erste Einrichtung",
      "Check again": "Erneut prüfen", "Install llama.cpp": "llama.cpp installieren",
      "Model for your hardware": "Modell für deine Hardware", "Your AI apps": "Deine KI-Apps",
      "configured": "konfiguriert", "found": "gefunden", "not found": "nicht gefunden", "Zoom": "Zoom",
    },
    "fr": {
      "Display": "Affichage", "Mode": "Mode", "Simple": "Simple", "Advanced": "Avancé", "Density": "Densité",
      "Compact": "Compact", "Comfortable": "Confortable", "Large": "Grand", "Width": "Largeur", "Contained": "Moyenne",
      "Wide": "Large", "Full": "Pleine", "Take the tour": "Lancer la visite", "Skip": "Passer", "Back": "Retour",
      "Next": "Suivant", "Done": "Terminé", "Efficiency": "Efficacité", "Requests": "Requêtes",
      "Prompt tokens": "Tokens de prompt", "Tokens written": "Tokens écrits", "Average tok/s": "tok/s moyen",
      "Best tok/s": "Meilleur tok/s", "Session uptime": "Durée de session", "First-run setup": "Configuration initiale",
      "Check again": "Vérifier à nouveau", "Install llama.cpp": "Installer llama.cpp",
      "Model for your hardware": "Modèle pour votre matériel", "Your AI apps": "Vos applis IA",
      "configured": "configuré", "found": "trouvé", "not found": "non trouvé", "Zoom": "Zoom",
    },
    "pt-BR": {
      "Display": "Exibição", "Mode": "Modo", "Simple": "Simples", "Advanced": "Avançado", "Density": "Densidade",
      "Compact": "Compacto", "Comfortable": "Confortável", "Large": "Grande", "Width": "Largura", "Contained": "Médio",
      "Wide": "Largo", "Full": "Total", "Take the tour": "Fazer o tour", "Skip": "Pular", "Back": "Voltar",
      "Next": "Próximo", "Done": "Concluir", "Efficiency": "Eficiência", "Requests": "Requisições",
      "Prompt tokens": "Tokens de prompt", "Tokens written": "Tokens escritos", "Average tok/s": "tok/s médio",
      "Best tok/s": "Melhor tok/s", "Session uptime": "Tempo da sessão", "First-run setup": "Configuração inicial",
      "Check again": "Verificar de novo", "Install llama.cpp": "Instalar llama.cpp",
      "Model for your hardware": "Modelo para seu hardware", "Your AI apps": "Seus apps de IA",
      "configured": "configurado", "found": "encontrado", "not found": "não encontrado", "Zoom": "Zoom",
    },
    "ko": {
      "Display": "표시", "Mode": "모드", "Simple": "간단", "Advanced": "고급", "Density": "밀도",
      "Compact": "촘촘", "Comfortable": "보통", "Large": "크게", "Width": "너비", "Contained": "중간",
      "Wide": "넓게", "Full": "전체", "Take the tour": "둘러보기 시작", "Skip": "건너뛰기", "Back": "이전",
      "Next": "다음", "Done": "완료", "Efficiency": "효율", "Requests": "요청",
      "Prompt tokens": "프롬프트 토큰", "Tokens written": "생성 토큰", "Average tok/s": "평균 tok/s",
      "Best tok/s": "최고 tok/s", "Session uptime": "세션 가동 시간", "First-run setup": "첫 실행 설정",
      "Check again": "다시 확인", "Install llama.cpp": "llama.cpp 설치",
      "Model for your hardware": "하드웨어에 맞는 모델", "Your AI apps": "내 AI 앱",
      "configured": "구성됨", "found": "찾음", "not found": "없음", "Zoom": "확대/축소",
    },
  };
  Object.keys(EXTRA).forEach((code) => {
    if (DICTS[code]) Object.assign(DICTS[code], EXTRA[code]);
    else DICTS[code] = EXTRA[code];
  });

  function normalize(code) {
    const c = String(code || "").toLowerCase();
    if (c.startsWith("zh")) return "zh-Hans";
    if (c.startsWith("es")) return "es";
    if (c.startsWith("ja")) return "ja";
    if (c.startsWith("de")) return "de";
    if (c.startsWith("fr")) return "fr";
    if (c.startsWith("pt")) return "pt-BR";
    if (c.startsWith("ko")) return "ko";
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
