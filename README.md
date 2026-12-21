# Token Monitor — a llama.cpp control centre in your browser

Token Monitor is a local-first control centre for [llama.cpp](https://github.com/ggml-org/llama.cpp). It watches your running server (single model or router mode), explains what your hardware can really run, lets you tune it safely, chat with the loaded model, and launch other GGUF models — all from a small Python standard-library backend that serves a single-file vanilla HTML/JS dashboard with no third-party frameworks, as a mobile-friendly, installable PWA.

- **Zero dependencies** — Python standard library on the backend, vanilla JS/CSS/SVG on the frontend (no CDN, no framework, no npm). The server folds the whole UI into **one HTML file** at runtime, sent gzipped with a strict Content-Security-Policy.
- **Works with what you have** — full telemetry on NVIDIA GPUs via `nvidia-smi`; CPU, RAM, disk and model data everywhere else. Any llama.cpp build with OpenAI-compatible endpoints works.
- **Local by default** — binds `127.0.0.1:8090`, never sends telemetry anywhere, talks only to your local llama.cpp server; optional `--token` protects LAN mode.
- **Mobile + touch + desktop** — sidebar on desktop, bottom bar on phones, swipe between tabs, touch-friendly targets, pinch zoom plus an in-app zoom control, installable PWA shell.

![Token Monitor dashboard](docs/screenshot-dashboard.png)

## What is inside

| Area | What it does |
| --- | --- |
| **Dashboard** | Live tokens/s, prompt speed, decoded tokens and slot state; GPU memory, utilisation, temperature, power and fan; system RAM, CPU, disk, context window, KV cache and model type; charts over time for throughput, GPU, VRAM, RAM/CPU and temperature; hardware-aware tuning score; an efficiency card with expert split and session totals; a stack-health board with a copyable diagnostics block; speed tests with shareable Markdown receipts and SVG cards; JSON report export; a layout panel for Simple/Advanced mode, density, width and card order. |
| **Playground** | Stream replies straight from the loaded model through the dashboard. See first-token latency, tokens/s, token counts and live server state while it writes. Stop a reply mid-stream, ask for a `max_tokens` budget, change temperature or model, keep prompts on a shelf and export the conversation as Markdown or JSON. |
| **Tune & optimise** | Reads the real GGUF metadata (layers, attention-layer count, expert layout, per-layer tensor sizes) and the VRAM that is actually free right now. Estimates model + KV cache + projector VRAM for any context size and KV type, explains which expert layers fit on the GPU, and suggests ready-made presets: Speed, Everyday, Long context, Maximum window. With a llama.cpp router preset file, one click writes the chosen values to that model's section (timestamped `.bak` backup first) and restarts the router; backups and diffs are shown. |
| **Launcher** | A first-run setup card detects llama.cpp, GGUF files, the server, OpenCode and OpenBot, recommends a model size for the hardware and shows exact install/download commands. Then it finds `llama-server` and your GGUF files, builds and previews the exact command line, suggests context / KV cache / `--n-cpu-moe` / threads for the picked model, supports `mmproj` vision projectors and extra arguments, starts and stops the server, and shows its log. |
| **Models & router** | Advertised models from the server, loaded worker details, detected command-line flags, discovered router preset files and their sections, plus a per-model notebook whose notes stay in the browser. |
| **Help & guide** | Walkthrough cards plus a collapsible reference: how local models work, VRAM vs RAM, context and KV cache, MoE offload, tuning, what every number means, troubleshooting, router presets, phone/PWA install, privacy and safety. |

The UI is available on every screen: desktop sidebar, mobile bottom bar, keyboard shortcuts (`g` then `1`–`6` to switch views, `r` to refresh, `s` for a quick speed test on the dashboard).

## Quick start

Requirements:

1. Python **3.9+** (no `pip install` needed).
2. A llama.cpp build that includes `llama-server` (OpenAI-compatible API). A running server is optional — you can start one from the Launcher too.
3. Optional: `nvidia-smi` on the PATH for NVIDIA GPU telemetry. Other GPUs still work with llama.cpp; Token Monitor simply shows what it can read.

**Windows** — double-click `start-token-monitor.cmd`, or:

```bat
python token_monitor.py
```

**macOS / Linux** — make the script executable once, then run it, or call Python directly:

```sh
chmod +x start-token-monitor.sh
./start-token-monitor.sh
python3 token_monitor.py
```

The dashboard opens at **http://127.0.0.1:8090** and watches **http://127.0.0.1:8080** by default. Its own state (history, chat) is kept in memory; speed-test results persist in the user state folder (`speed-tests.json`) so they survive restarts.

If llama.cpp is still loading a model, the dashboard waits and picks it up as soon as `/v1/models` answers.

### Command-line options

```text
python token_monitor.py [--port 8090] [--host 127.0.0.1]
                        [--url http://127.0.0.1:8080]
                        [--router-ini PATH] [--models-dir DIR ...]
                        [--no-browser] [--version]
```

| Option | Env variable | Default | Notes |
| --- | --- | --- | --- |
| `--port` | `TOKEN_MONITOR_PORT` | `8090` | Dashboard port. |
| `--host` | `TOKEN_MONITOR_HOST` | `127.0.0.1` | Use `0.0.0.0` to open the dashboard to your phone on the local network. |
| `--url` | `TOKEN_MONITOR_LLAMA_URL` | `http://127.0.0.1:8080` | llama.cpp server or router to watch. Only local `http://127.0.0.1` / `http://localhost` targets can be entered in the UI. |
| `--router-ini` | `TOKEN_MONITOR_ROUTER_INI` | auto-detected | Router preset INI. Detected from the running router's `--models-preset` flag when omitted. |
| `--models-dir` | `TOKEN_MONITOR_MODEL_DIRS` | common folders | Extra folder to scan for `.gguf` files (repeatable). |
| `--allow-lan-actions` | `TOKEN_MONITOR_ALLOW_LAN_ACTIONS` | off | Allow other devices to run control actions when bound to the LAN. Chat and read-only views always work. |
| `--token` | `TOKEN_MONITOR_TOKEN` | off | Require an access token. Open `http://<host>/?token=<value>` once in each browser to get a random HttpOnly session cookie; scripts can send `Authorization: Bearer <value>`. |
| `--write-single FILE` | — | — | Write the self-contained single-file HTML app to `FILE` and exit (no server started). |
| `--no-browser` | — | off | Do not open a browser tab on startup. |

Environment variables are read once at startup; command-line flags win.

### Using it on your phone

Start Token Monitor with LAN binding:

```sh
python token_monitor.py --host 0.0.0.0
```

Then open `http://<your-computer-LAN-ip>:8090` on the phone (same Wi-Fi). Use the browser's **Add to Home Screen** action.

<img src="docs/screenshot-mobile.png" alt="Token Monitor on a phone" width="300">

- The responsive layout switches to a bottom navigation bar and touch-friendly (42 px+) controls under 960 px, respects notch/safe areas, keeps the Chat input above the on-screen keyboard with `100dvh` + `visualViewport`, and opens dialogs as bottom sheets.
- **Touch gestures:** swipe left or right on a page (not on charts, text boxes or horizontal scrollers) to move between tabs; tap or drag a chart to read exact values (the readout stays for a few seconds after lifting); pinch to zoom the page at any time, or use the **Zoom** row in the layout panel (90–150%, remembered per browser). Inputs use 16 px text on phones so iOS does not jump-zoom when you focus them.
- **True PWA install** (standalone window, service worker caching) needs a *secure context*: `http://localhost` / `http://127.0.0.1` on the computer itself, or HTTPS. Plain `http://<LAN-IP>` is served and usable, but browsers won't register the service worker or offer full install.
- **No login by default.** Only enable `--host 0.0.0.0` on a trusted private network, and never expose the port to the internet. Requests are checked against the bind host and private LAN ranges. On shared Wi-Fi add `--token <secret>` (or `TOKEN_MONITOR_TOKEN`) and open `http://<PC-IP>:8090/?token=<secret>` once on each device; it sets a SameSite=Strict HttpOnly cookie and strips the token from the address.
- **Control actions are off for other devices by default**: load, unload, applying router presets and starting/stopping the launcher are accepted only from the computer itself unless you add `--allow-lan-actions`. Chat and the read-only views keep working from the phone.

## Languages

The top bar has a language picker: English, Simplified Chinese (简体中文), Spanish, Japanese, German, French, Portuguese (Brazil) and Korean. Navigation, headings, buttons and labels are translated; the technical guide body and model replies stay in the language they were written in. To add a language, add a dictionary to `DICTS` in `static/js/i18n.js` (English strings are the keys) and list it in `LANGUAGES`; anything untranslated falls back to English.

## Making it yours

The tune button in the top bar opens the layout panel:

- **Mode** - Simple hides the advanced charts, process and system cards; Advanced shows everything.
- **Density** - Compact, Comfortable or Large changes card padding and type size.
- **Width** - Contained, Wide or Full uses the screen you have.
- **Zoom** - 90%, 100%, 115%, 130% or 150% scales the whole interface (phone and desktop). Browser pinch zoom keeps working too.
- **Cards** - move each dashboard card up or down, or hide it.

Everything is stored in the browser (`localStorage`), not on the server. A first visit starts the tour; **Help -> Take the tour** runs it again. Phones also support swipe left/right between tabs.

## The tabs in detail

### Dashboard

- **Live throughput** card: big tokens/s gauge, state (`Idle`, `Reading prompt`, `Generating`), prompt tokens/s, decoded tokens, context window and loaded model. Updates every second.
- **Tuning score**: a 0–100 score with label, top pointer/recommendation and a warning chip that jumps to Tune & optimise.
- **Stat cards**: GPU memory, GPU load, RAM, CPU, context window, KV cache size/type, model architecture/quantisation, disk.
- **Throughput over time** chart with tabs (Generation / Prompt / Both); **GPU telemetry** chart with tabs (VRAM / Load / Temp); **System** chart for RAM and CPU. Hover or tap a chart for exact values at that moment; arrows and Home/End keys move through history.
- **Quick speed test**: sends a small deterministic request through the server and records cold/warm tokens/s in a table (saved to disk, so the history survives restarts, and included in the exported report).
- **Receipt / Card**: turn the latest speed test into a Markdown receipt (copied to the clipboard, ready for an issue or chat) or a 1200×630 SVG card with the model, settings and hardware.
- **Stack health**: one board that checks the server, loaded model, VRAM headroom, GPU temperature, RAM, disk, power plan, router presets and tuning score, with a **Copy diagnostics** button for support threads.
- **Efficiency**: large decode tok/s, prefill speed, prompt cache hit, busy slots, KV cache, a GPU/CPU expert-layer grid and session totals (requests, prompt tokens reused, generated tokens, average and best speed, uptime).
- **Layout panel** (top-bar tune button): Simple/Advanced mode, Compact/Comfortable/Large density, Contained/Wide/Full width, and reorder or hide each card. A seven-step first-time tour can be replayed from Help.
- **Export report**: downloads a JSON file with the current snapshot, hardware, advisor breakdown, history and test results.

History keeps the last 300 samples (5 minutes at one sample per second, the UI polls every second).

### Playground

Type a prompt, pick the model (when the server advertises several) and send. The dashboard proxies the request to llama.cpp with `stream: true` and forwards the server-sent events unchanged.

- Replies appear token by token; the stats bar shows first-token latency, elapsed time and tokens/s.
- `Enter` sends, `Shift+Enter` adds a new line; **Stop** cancels the reply.
- **Prompt shelf**: tap **+ Save prompt** to keep the current text, tap a saved chip to load it again, tap its × to remove it. Prompts stay in this browser (`localStorage`), never on the server.
- **Export chat**: downloads the conversation as Markdown or JSON, including tokens/s and latency per reply.
- The side panel shows the loaded model, context, KV cache estimate and live server state.
- If another request is already using the single slot, the status bar says the model is busy and your message runs next.
- Conversation history lives only in the page (cleared on **New chat** or reload). No prompts are stored on disk or sent anywhere except your local llama.cpp server.

### Tune & optimise

The advisor reads the loaded model's GGUF header directly (no model load, no network) to get:

- attention-layer count and head/key/value dimensions → real **KV cache bytes per token**, including hybrid models that only keep KV for some layers;
- per-layer expert tensor bytes and non-expert bytes → accurate **VRAM split** for `--n-cpu-moe`;
- native context, quantisation, architecture, embedding size, expert count and projector size.

The estimate is anchored to the **currently free VRAM** reported by the GPU, so it stays useful when other apps also use the card.

- **Recommendations** explain what is tight (VRAM headroom, RAM, context vs native, KV cache type, threads, power plan, model size) with suggested fixes.
- **Presets** (Speed, Everyday, Long context, Maximum window) show estimated VRAM, KV cache, predicted free VRAM after applying, and whether they are feasible. If the server is a llama.cpp **router** (`--models-preset`), presets and the custom box can be applied: the INI file's matching section is edited, values are validated, a timestamped backup is written next to it, and the router is restarted with the same command line. Only the router and its own worker are restarted.
- Without a router preset, the dashboard stays read-only and offers **Copy flags** / **Copy command** for the Launcher instead.
- Invalid or out-of-range values are never written; the original file is preserved byte-for-byte outside the edited keys.

Tuning always involves trade-offs. Larger context and `f16` KV caches need much more memory; `q8_0`/`q4_0` KV caches save VRAM at some quality cost; moving more MoE layers off the GPU slows generation. The estimates are predictions from the model layout — the real proof is the speed test and the VRAM reading after a reload.

### Launcher

1. Token Monitor locates `llama-server` (`TOKEN_MONITOR_LLAMA_BIN`, `PATH`, common install folders, or next to a running server). You can type or paste another path.
2. It scans common model folders (`.gguf`), plus any `--models-dir`. Pick a model or browse manually.
3. Build a command: port, context size, KV cache type, threads, `n-cpu-moe` (MoE models only), an optional `mmproj` vision projector, alias and extra arguments. **Suggest settings** picks context/KV/expert offload/threads that fit your GPU and RAM, using the real GGUF layout. **Quick profiles** (Chat 32k, Code 64k, Long docs 128k, Maximum 256k) set context and KV cache in one tap.

The command preview updates live. Starting runs the local binary directly (argument list, no shell); stopping only stops a process this dashboard launched. The launcher log shows the server's output. Note: llama.cpp also has an `llama-launch`/`llama-server` model-loading mode of its own; Token Monitor's launcher is intended for simple single-model runs and does not replace a supervised service.

### Models & router

Lists the models the server advertises (`/v1/models`), the loaded worker (port, alias, context, build, flags detected from its command line) and router preset sections if an INI is present. The **Model notebook** below keeps a short note per model (best preset, what it is good for) in this browser's `localStorage`.

### Help & guide

The same knowledge base as this README, but visual, searchable and organised around the UI. It never calls the network.

## How it talks to llama.cpp

Token Monitor uses only public llama.cpp HTTP endpoints:

- `GET /v1/models` — is the server up, and what does it advertise?
- `GET /props` — on the watched server (single model) or on the worker discovered through its listening port (router mode).
- `GET /slots` — live prompt/decoded token counters.
- `POST /v1/chat/completions` — playground streams and speed test.
- `GET /health` is not required.

The watcher also inspects local processes (command lines, listening ports) to detect router workers and flags. Nothing is modified by watching; only explicit actions (apply preset, start/stop from the Launcher) write or spawn anything.

Process inspection is best-effort, and the dashboard handles missing tools:

- **NVIDIA**: `nvidia-smi` provides VRAM, utilisation, temperature, power, fan and per-process GPU memory.
- **Other GPUs / integrated**: GPU widgets show "not detected" while llama.cpp, CPU, RAM and model telemetry still work. If llama.cpp reports metrics through `/metrics`, they are not required for the dashboard's numbers.
- **Linux**: process and port discovery use `psutil` when installed, otherwise `ps`/`ss`/`netstat` fallbacks; `nvidia-smi` is still the GPU source.

### Tested with

- Windows 10/11, Python 3.14, Node only needed for the optional dev checks.
- llama.cpp router mode (`llama-server --models-preset router.ini --models-max 1`) and a plain single-model `llama-server` build.
- NVIDIA RTX 5060 Ti 16 GB; a real `llama-server` run on CPU for the streaming chat check.

Other combinations should work because the code only depends on the standard library and the llama.cpp HTTP API, but they are not all exercised by the author. Bug reports with your OS, Python and llama.cpp build are welcome.

## Router presets: what gets written

When you apply a configuration, Token Monitor edits only these keys in the chosen `[section]` of the router INI:

- `c` (context size), `ctk` and `ctv` (KV cache types), `n-cpu-moe`, `t` (threads), `np` (parallel slots).

Everything else — other sections, comments, ordering, `model`, `mmproj`, `load-on-startup`, unknown keys — is left untouched. The first change creates a backup named `router.ini.bak-YYYY-MM-DD-HHMMSS` (and another one for each later apply). To roll back manually, stop the router, restore the backup over the INI, and start the router again. Token Monitor shows the backup path and the exact diff it applied in the Tune tab.

If the router is running under a service manager or another user, automatic restart may fail; the error is shown and the INI change still has its backup. In that case restart the router yourself.

## PWA and offline behaviour

- `static/manifest.webmanifest` + `static/icons/*` make the app installable.
- `static/sw.js` precaches the app shell (`/` single-file HTML, manifest, icons) and serves network-first with cache fallback. It never caches `/api/*`: telemetry is always live, and when the local server stops the UI still opens and tells you it is offline.
- On `http://127.0.0.1` and `http://localhost` (and any HTTPS deployment), browsers register the service worker and offer installation. Over plain HTTP on a LAN IP, the UI works responsively but installation/service worker are browser-restricted.
- External fonts, CDNs, analytics and trackers: none.

## Project layout

```text
token_monitor.py      entry point, HTTP server, API routes, streaming proxy, Monitor state
webapp.py             single-file HTML bundler, gzip, CSP/security headers, token + origin checks
insight.py            stack-health checks and shareable speed-test receipts (Markdown + SVG)
setup.py              first-run detection: llama.cpp, models, hardware size hint, AI apps
collectors.py         hardware / llama.cpp / process / GGUF metadata collectors (stdlib + optional psutil)
advisor.py            INI read/write helpers, VRAM and KV estimates, recommendations, presets
launcher.py           find llama-server, scan GGUF models, build commands, start/stop
static/index.html     shell template (all views, inline styles, local scripts)
static/css/app.css    responsive theme (desktop sidebar, mobile bottom bar, touch, zoom)
static/js/core.js     namespace, formatters, icons, API helper, toasts, modals
static/js/i18n.js     language picker and dictionaries (8 languages)
static/js/charts.js   dependency-free SVG charts, touch/hover tooltips, ring gauge
static/js/views.js    Dashboard + Tune renderers
static/js/views2.js   Playground + Launcher + Models renderers
static/js/layout.js   density/width/mode/zoom controls, card order, first-time tour
static/js/mobile.js   swipe navigation, keyboard-aware viewport, chat focus scroll
static/js/app.js      routing, polling, chat streaming, actions, PWA boot
static/sw.js          service worker (app shell cache)
static/manifest.webmanifest
static/icons/         PWA icons
tests/test_core.py    unit + integration tests (stdlib unittest)
```

## Development and tests

No build step. Edit the source files and reload; the server rebuilds the single-file HTML whenever a source file changes. To save a copy of the self-contained page:

```sh
python token_monitor.py --write-single token-monitor.html
```

```sh
python -m pytest tests -q
python -m py_compile token_monitor.py webapp.py collectors.py advisor.py launcher.py insight.py setup.py
node --check static/js/app.js   # and core.js, i18n.js, charts.js, views.js, views2.js, layout.js, mobile.js, sw.js
```

The tests cover KV/VRAM math, INI editing with backups, flag parsing, launcher command building and validation, stack-health scoring, receipt rendering (including SVG escaping), slot cache counters, first-run setup detection, single-file bundling + CSP hash matching, origin/token helpers (including random session cookies and rejection of digest cookies) and live HTTP checks (security headers, gzip, same-origin POST, token session cookie/bearer, sandboxed SVG receipt, cached status payload). The browser UI and streaming chat were additionally smoke-tested with Playwright against a mock server and a real `llama-server` running a tiny CPU model. To try the UI without a GPU, point the dashboard at any small CPU `llama-server` instance, for example:

```sh
llama-server -m tiny-model.gguf --host 127.0.0.1 --port 8092 -c 4096 -ngl 0
python token_monitor.py --url http://127.0.0.1:8092 --no-browser
```

### HTTP API (used by the frontend)

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/status` | Full snapshot: server, worker, live counters, history, GPU, system, advisor, router, launcher. |
| GET | `/api/ping` | Lightweight `{ok, version}`. |
| GET | `/api/router` | Router preset sections and values. |
| GET | `/api/estimate?ctx=&kv=&ncm=&model=` | VRAM estimate for arbitrary settings. |
| GET | `/api/launcher/scan[?refresh=1]` | Find binary + GGUF models. |
| GET | `/api/launcher/suggest?model=&binary=` | Hardware-aware suggested launcher settings. |
| GET | `/api/launcher/log?lines=80` | Tail of the launcher-started server log. |
| GET | `/api/help` | Runtime info for the Help page (version, platform, bind address, LAN flag). |
| GET | `/api/report` | Downloadable JSON report. |
| GET | `/api/receipt?format=md\|svg&index=0` | Shareable speed-test receipt (Markdown) or social card (SVG); `index` 0 is the latest test. |
| GET | `/api/setup` | First-run detection: llama.cpp, model files, hardware size hint, OpenCode/OpenBot config. |
| POST | `/api/chat` | SSE proxy to `/v1/chat/completions`. |
| POST | `/api/speedtest` | Run a short generation speed test. |
| POST | `/api/load` / `/api/unload` | Ask a router-mode server to load a model (a one-token request dispatches it) / stop the current router worker and free its VRAM. |
| POST | `/api/apply` | Validate + apply router preset changes (INI edit, backup, restart). |
| POST | `/api/launcher/start` / `/api/launcher/stop` | Start/stop a local `llama-server` from the Launcher. |
| POST | `/api/target` | Watch another local server URL (only after `/v1/models` answers). |
| POST | `/api/open-folder` | Open the model/router/binary folder in the OS file manager. |
| POST | `/api/os/power-high` | Switch Windows to the High performance power plan (Windows only). |

All POST bodies are JSON. Errors come back as `{"error": "..."}` with an appropriate status code. `/api/chat` is the only streaming response.

## Security and privacy

- Local-only by default; no accounts, no cloud calls, no analytics. The frontend is one self-contained HTML file with no third-party frameworks, CDNs or web fonts.
- **Strict CSP** on the page: only the inline app script (pinned by SHA-256 hash) may run; `default-src 'none'`, `object-src 'none'`, `frame-ancestors 'none'`, `base-uri 'none'`, `form-action 'none'`. Plus `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`, a restrictive `Permissions-Policy` and cross-origin isolation headers (`COOP`/`CORP`).
- **Request guards**: Host header must be loopback or a private LAN address (DNS-rebinding guard, now IPv6-safe); POSTs from a foreign `Origin`/`Sec-Fetch-Site` are refused; JSON body size is capped at 1 MB and `Content-Length` is validated; static paths are confined to `static/`.
- **LAN token (optional)**: `--token` / `TOKEN_MONITOR_TOKEN` requires a token on every page/API request. The browser gets a random server-side session id in an HttpOnly SameSite=Strict cookie after opening `/?token=<value>` once (30 days, capped, oldest evicted, cleared when the server restarts); the token itself never appears in the cookie. Scripts can send `Authorization: Bearer <value>` or `X-Token`. Tokens are compared as SHA-256 digests in constant time. Off by default.
- The dashboard is a local control surface, not a hardened multi-user service. Only use `--host 0.0.0.0` on a trusted LAN, add `--token` on shared networks, and never expose the port to the internet.
- The Launcher only starts local executables chosen in the UI and only stops processes it started itself.
- Tuning only edits whitelisted keys in a router INI after validation, with a backup.
- Never put secrets in prompts you share publicly; chat history stays in your browser tab and is not saved to disk.

## Credits

Built by [Gianluca Improta](https://github.com/Gianluca-Improta). llama.cpp is a separate project by ggml-org and contributors; this dashboard only uses its public HTTP API.

Licensed under the MIT License — see [LICENSE](LICENSE).
