# Changelog

All notable changes to Token Monitor are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [1.3.1] - 2026-12-21

### Security
- **Access-token cookie is now a random server-side session id** (`tm_session`, HttpOnly, SameSite=Strict, 30 days, capped with oldest-first eviction) instead of the token's SHA-256 digest. A captured cookie can no longer be replayed as the digest or cracked offline, and sessions die with the server process. Bearer / `X-Token` still compare the raw token's digest in constant time.
- `/api/receipt?format=svg` responses carry a sandboxed `default-src 'none'` Content-Security-Policy plus `Content-Disposition` and `nosniff`.
- `--write-single` exports now embed the same Content-Security-Policy meta tag the server sends.
- Sampler and on-demand refresh are serialized, so a concurrent refresh cannot double-append history or spike `tok/s` with a tiny interval.

### Fixed
- Chart readout survives the 1 s redraw: while a hover or touch tooltip is visible the chart is left untouched, so the pointer-captured area and the 2.6 s touch readout stay alive; the next poll redraws after it closes.
- First-run tour highlights the bottom navigation on phones (it previously pointed at the hidden desktop sidebar).
- `/api/status` JSON and gzip bytes are cached per sample instead of re-serialized for every request.

### Changed
- Version 1.3.1.

## [1.3.0] — 2026-12-21

### Added
- **Single-file HTML app**: the server folds `index.html`, CSS and all vanilla JS into one self-contained HTML response (no framework, no CDN, no external scripts or styles), gzip-compressed and cached in memory until a source file changes. `--write-single FILE` exports a copy.
- **Mobile & touch**: swipe left/right between tabs on phones, touch-friendly targets (≥38–44 px), safe-area/notch padding, bottom-sheet modals and layout panel, 16 px inputs to stop iOS focus zoom, keyboard-aware chat height (`100dvh` + `visualViewport`), mobile `ENTER` hint on the chat box.
- **Zoom**: layout panel Zoom row (90–150%, remembered per browser) in addition to native pinch zoom; charts accept touch scrub with a persistent readout and `touch-action: pan-y pinch-zoom`.
- **Optional access token**: `--token` / `TOKEN_MONITOR_TOKEN` with HttpOnly SameSite=Strict cookie via `/?token=...`, or `Authorization: Bearer` / `X-Token` for scripts.
- Clipboard fallback for plain-HTTP LAN addresses where the Clipboard API is unavailable.

### Security
- Hash-based `Content-Security-Policy` on the app page (`default-src 'none'`), plus `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`, `Permissions-Policy`, COOP/CORP headers on every response.
- Strict same-origin check on all POSTs (`Origin` + `Sec-Fetch-Site`) on top of the existing Host guard.
- IPv6-safe Host validation, path-traversal-safe static file resolution, negative `Content-Length` rejection.
- Single-file page removes external CSS/JS requests; service worker shell list reduced to the app shell, manifest and icons.

### Fixed
- Zoom 130–150% on narrow phones no longer clips card buttons; the layout panel opens as a scrollable bottom sheet anchored inside the visible viewport.
- Pinch-zoom no longer collapses the Playground chat card (keyboard detection ignores zoomed `visualViewport.scale`).
- Swiping on the tour backdrop no longer changes tabs behind it.
- Single-file bundle cache now hits on repeat requests and rebuilds only when a source file changes.
- Gzip negotiation honours `q=0` refusals and explicit wildcards.
- Clipboard fallback keeps the text in a selectable dialog when automatic copying is blocked.

### Changed
- Version 1.3.0.

## [1.2.0] — 2026-12-21

### Added
- **Efficiency card**: big decode tok/s, prefill speed, prompt cache hit, busy slots, KV cache, a GPU/CPU expert-layer grid and session totals (requests, prompt tokens, reused tokens, generated tokens, average and best tok/s, uptime).
- **Dashboard layout controls** (top-bar tune button): Simple/Advanced mode, compact/comfortable/large density, contained/wide/full width, and reorder or hide every dashboard card. Saved in the browser.
- **First-time tour**: seven short steps pointing at the tabs, efficiency and health cards, language picker, Playground and Launcher. Reopen it from Help or the layout panel.
- **First-run setup card** in the Launcher: detects llama.cpp, GGUF model files, server state, OpenCode and OpenBot, recommends a model size for the hardware, and shows exact install and download commands.
- `GET /api/setup` for the setup detection.

### Changed
- Dashboard cards live in one 12-column grid, so they can be reordered without leaving gaps.
- `/slots` cache counters now feed the prompt cache hit and the session totals.

## [1.1.0] — 2026-12-21

### Added
- **Stack health board** on the Dashboard: server, loaded model, VRAM headroom, GPU temperature, RAM, disk, power plan, router presets and tuning score in one checklist with a 0-100 score and a **Copy diagnostics** button.
- **Shareable speed-test receipts**: copy the latest result as Markdown, or download a 1200×630 SVG card with model, settings and hardware. Served by `GET /api/receipt`.
- **Model notebook** on Models & router: a short note per model, kept in the browser.
- **Chat export** in the Playground: download the conversation as Markdown or JSON with per-reply speed and latency.
- **Quick profiles** in the Launcher: Chat 32k, Code 64k, Long docs 128k and Maximum 256k set context and KV cache in one tap.
- Four more UI languages: German, French, Portuguese (Brazil) and Korean (eight in total).

### Fixed
- The service worker's app-shell cache now includes `static/js/i18n.js`, so the language picker also loads offline.

## [1.0.2] — 2026-12-21

### Added
- Prompt shelf in the Playground: save the current prompt with one tap, reload it later, remove saved prompts. Kept in `localStorage` on the device.
- Language picker in the top bar with English, Simplified Chinese (简体中文), Spanish and Japanese. The UI shell (navigation, headings, buttons, labels) is translated; dictionaries for more languages can be added in `static/js/i18n.js`.

### Security
- The Host header check now validates the whole host as an IP address (or a `.local` name), closing a lookalike-hostname bypass such as `192.168.1.1.evil.com`.
- On `--host` LAN mode, control actions (load, unload, apply router presets, launcher start/stop, target and folder changes) are refused from other devices unless the server was started with `--allow-lan-actions`. Chat and read-only views keep working from the phone.

## [1.0.1] — 2026-12-21

- Speed test results now persist to `speed-tests.json` in the user state folder and reload on start, so benchmark history survives restarts.

## [1.0.0] — 2026-12-21

First public release: Token Monitor becomes a complete local llama.cpp control centre, still with zero third-party dependencies.

### Added

- **Dashboard over time** — SVG throughput chart (generation / prompt / both), GPU chart (VRAM / load / temperature) and system chart (RAM / CPU), with hover/tap/keyboard readouts; 300-sample in-memory history.
- **Tune & optimise** — advisor that reads real GGUF metadata (attention-layer count, KV dimensions, per-layer expert tensors) and free VRAM to estimate memory break-downs and recommend presets (Speed, Everyday, Long context, Maximum window). Router preset apply with validation, timestamped backup, diff and automatic restart of only the router and its own worker.
- **Playground** — streaming chat proxy to llama.cpp with live first-token latency, tokens/s, token count, stop button, model/max-token/temperature controls and side-panel server state.
- **Launcher** — finds `llama-server` and `.gguf` models, hardware-aware suggestions, live command preview, mmproj support, start/stop and log viewer.
- **Models & router** — advertised models, loaded worker details and router preset sections.
- **Help & guide** — walkthrough cards, collapsible explainers (tok/s, VRAM vs RAM, charts, scoring, tuning, phone PWA), troubleshooting and keyboard shortcuts (`g`+`1..6`, `r`, `s`).
- **PWA + mobile** — responsive single-page vanilla-JS app with desktop sidebar, mobile bottom navigation, web manifest, icons and a network-first service worker that caches only the app shell (never `/api/*`).
- **Hardware telemetry** — NVIDIA via `nvidia-smi` (VRAM, utilisation, temperature, power, fan), CPU/RAM/disk on all platforms, graceful degradation on other GPUs.
- **Exports** — JSON report download with snapshot, hardware, advisor breakdown, tests and history.

### Changed

- Entry point is now `token_monitor.py` (the old single-file `token-monitor.py` was removed).
- `start-token-monitor.cmd` launches `token_monitor.py`; new `start-token-monitor.sh` for macOS/Linux.
- New targets can only be set to a reachable local llama.cpp URL; an unreachable URL leaves the current target untouched.
- Restarting the router from Tune only stops that router and its worker(s), never other `llama-server` instances.

### Fixed

- A standalone single-model server no longer borrows the worker of a router running elsewhere on the machine.
- Slot parsing tolerates malformed slot entries.
- Chart, gauge and icon SVGs stay at their intended size across all views.
- Streaming chat shows when the model is busy with another request, and stopping a reply is clean.
- Launcher defaults threads from physical cores (capped at 8) and stops overriding once edited.
