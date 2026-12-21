#!/usr/bin/env python3
"""Token Monitor insight helpers.

Two small, dependency-free pieces that the dashboard and the HTTP API share:

* ``health(snapshot)`` turns a status snapshot into a short checklist with a
  0-100 score, so the UI can show one honest answer to "is everything fine?".
* ``receipt_markdown()`` / ``receipt_svg()`` turn a saved speed test plus the
  current hardware into a shareable benchmark receipt (text or a social card).

Everything here is pure: no files, no network, no globals.
"""
from __future__ import annotations

import html
import time

OK, INFO, WARN, BAD = "ok", "info", "warn", "bad"


def _num(value, digits=1, default="-"):
    try:
        if value is None:
            return default
        return f"{float(value):,.{digits}f}"
    except (TypeError, ValueError):
        return default


def _gpu0(snapshot):
    gpu = (snapshot or {}).get("gpu") or {}
    if gpu.get("available") and gpu.get("gpus"):
        return gpu["gpus"][0]
    return None


def health(snapshot):
    """Return ``{score, grade, checks, generated}`` for a status snapshot.

    A check is ``{id, label, status, value, hint}`` with status one of
    ``ok`` / ``info`` / ``warn`` / ``bad``. Missing telemetry degrades to
    ``info`` instead of pretending something is broken.
    """
    snap = snapshot or {}
    checks = []

    def add(cid, label, status, value="", hint=""):
        checks.append({"id": cid, "label": label, "status": status, "value": value, "hint": hint})

    up = bool(snap.get("up"))
    add("server", "llama.cpp server", OK if up else BAD,
        "answering" if up else "not answering",
        "" if up else "Start a server from the Launcher tab, or fix the URL under Launcher -> Connection.")

    worker = snap.get("worker")
    if worker:
        ctx = worker.get("ctx")
        add("model", "Loaded model", OK, str(worker.get("alias") or worker.get("name") or "model"),
            (f"{int(ctx):,} token context" if ctx else "ready for requests"))
    elif up:
        add("model", "Loaded model", WARN, "none yet",
            "It loads on the first request; the first answer will be slower.")
    else:
        add("model", "Loaded model", INFO, "unknown", "The server is offline, so no model can be checked.")

    g = _gpu0(snap)
    if g:
        free = g.get("mem_free_mb")
        total = g.get("mem_total_mb")
        if free is not None and total:
            pct = free / total * 100
            status = BAD if free < 512 else WARN if free < 1024 else OK
            add("vram", "GPU memory headroom", status,
                f"{_num(free, 0)} MB free of {_num(total, 0)}",
                "Close other GPU apps to free memory." if status != OK else f"{pct:.0f}% of the card is free.")
        temp = g.get("temp_c")
        if temp is not None:
            status = BAD if temp >= 85 else WARN if temp >= 78 else OK
            add("temp", "GPU temperature", status, f"{_num(temp, 0)} C",
                "Check cooling or lower the load." if status != OK else "Comfortable.")
    else:
        add("vram", "GPU memory headroom", INFO, "no NVIDIA telemetry",
            "AMD, Intel and Apple GPUs still run the rest of the dashboard.")

    ram = snap.get("ram") or {}
    if ram.get("used_pct") is not None:
        pct = float(ram["used_pct"])
        status = BAD if pct >= 92 else WARN if pct >= 82 else OK
        add("ram", "System memory", status, f"{_num(pct, 0)}% used",
            f"{_num(ram.get('total_gb'))} GB total. Close heavy apps if this stays high."
            if status != OK else f"{_num(ram.get('used_gb'))} of {_num(ram.get('total_gb'))} GB used.")

    disk = snap.get("disk") or {}
    if disk.get("total_gb"):
        free = float(disk.get("free_gb") or 0)
        status = BAD if free < 2 else WARN if free < 10 else OK
        add("disk", "Disk space", status, f"{_num(free, 0)} GB free",
            f"on {disk.get('path') or 'disk'}. Models are large; keep room for GGUFs."
            if status != OK else f"of {_num(disk.get('total_gb'), 0)} GB on {disk.get('path') or 'disk'}.")

    pp = snap.get("power_plan")
    if pp:
        fast = "high performance" in str(pp).lower() or "ultimate" in str(pp).lower()
        add("power", "Power plan", OK if fast else WARN, str(pp),
            "High performance keeps CPU clocks up for offloaded experts." if not fast else "Tuned for speed.")

    if snap.get("router_ini"):
        add("router", "Router presets", OK, "detected", "Presets can be tuned and applied from the Tune tab.")
    else:
        add("router", "Router presets", INFO, "single-server mode",
            "Start llama-server with --models-preset to get multi-model presets.")

    adv = snap.get("advisor") or {}
    if adv.get("score") is not None:
        score = int(adv["score"])
        status = OK if score >= 90 else INFO if score >= 70 else WARN
        add("tuning", "Tuning score", status, f"{score}/100",
            str(adv.get("label") or "Open Tune & optimise for the full list."))

    penalty = {BAD: 22, WARN: 10, INFO: 0, OK: 0}
    score = max(0, min(100, 100 - sum(penalty.get(c["status"], 0) for c in checks)))
    grade = ("Excellent" if score >= 90 else "Good" if score >= 75
             else "Needs attention" if score >= 55 else "Critical")
    return {"score": score, "grade": grade, "checks": checks, "generated": int(time.time())}


# ---------------------------------------------------------------------------
# Shareable speed-test receipt
# ---------------------------------------------------------------------------
def _first(d, *keys, default=""):
    for k in keys:
        v = (d or {}).get(k)
        if v not in (None, ""):
            return v
    return default


def _hardware(snap):
    snap = snap or {}
    system = snap.get("system") or {}
    g = _gpu0(snap) or {}
    ram = snap.get("ram") or {}
    cpu = str(system.get("cpu_name") or "CPU")
    cores = system.get("physical_cores") or system.get("logical_cores")
    if cores:
        cpu += f" ({cores} cores)"
    gpu = str(g.get("name") or "no NVIDIA GPU")
    if g.get("mem_total_mb"):
        gpu += f" - {float(g['mem_total_mb']) / 1024:.0f} GB"
    mem = f"{_num(ram.get('total_gb'), 0)} GB RAM" if ram.get("total_gb") else "RAM unknown"
    osname = str(system.get("os") or "")
    return {"cpu": cpu, "gpu": gpu, "ram": mem, "os": osname}


def _settings(snap):
    snap = snap or {}
    adv = snap.get("advisor") or {}
    cur = adv.get("current") or {}
    worker = snap.get("worker") or {}
    ctx = cur.get("ctx") or worker.get("ctx")
    kv = str(cur.get("kv_type") or "").upper()
    ncm = cur.get("n_cpu_moe")
    parts = []
    if ctx:
        parts.append(f"{int(ctx):,} context")
    if kv:
        parts.append(f"KV {kv}")
    if ncm is not None:
        parts.append(f"n-cpu-moe {ncm}")
    return parts


def _test_meta(test, snap):
    test = test or {}
    g = _gpu0(snap) or {}
    hw = _hardware(snap)
    adv = (snap or {}).get("advisor") or {}
    meta = adv.get("meta") or {}
    when = test.get("time") or time.strftime("%H:%M:%S", time.localtime(test.get("ts") or time.time()))
    return {
        "model": str(test.get("model") or "model"),
        "tok_s": _num(test.get("tok_s"), 1, "0.0"),
        "completion": test.get("completion"),
        "seconds": _num(test.get("seconds"), 1),
        "prompt_tok_s": _num(test.get("prompt_tok_s"), 1) if test.get("prompt_tok_s") else "",
        "cold": bool(test.get("cold")),
        "when": when,
        "date": time.strftime("%Y-%m-%d", time.localtime(test.get("ts") or time.time())),
        "quant": str(_first(meta, "quant") or ""),
        "cpu": hw["cpu"], "gpu": hw["gpu"], "ram": hw["ram"], "os": hw["os"],
        "settings": _settings(snap),
        "power": g.get("power_w"),
        "version": str(((snap or {}).get("app") or {}).get("version") or ""),
    }


def receipt_markdown(test, snap):
    """A compact Markdown block that can be pasted into a chat, issue or README."""
    m = _test_meta(test, snap)
    head = f"**{m['tok_s']} tok/s** - `{m['model']}`"
    if m["quant"]:
        head += f" ({m['quant']})"
    lines = ["### Token Monitor speed receipt", "", head, ""]
    detail = []
    if m["completion"]:
        detail.append(f"{m['completion']} tokens in {m['seconds']} s")
    if m["prompt_tok_s"]:
        detail.append(f"prompt {m['prompt_tok_s']} tok/s")
    detail.append("cold run (includes load)" if m["cold"] else "warm run")
    lines.append("- " + " - ".join(detail))
    lines.append(f"- Hardware: {m['cpu']} - {m['gpu']} - {m['ram']}")
    if m["settings"]:
        lines.append("- Settings: " + " - ".join(m["settings"]))
    if m["power"]:
        lines.append(f"- GPU power at test time: {_num(m['power'], 0)} W")
    soft = "Token Monitor" + (f" {m['version']}" if m["version"] else "")
    if m["os"]:
        soft += f" - {m['os']}"
    lines.append(f"- Software: {soft}")
    lines.append(f"- Date: {m['date']} {m['when']}")
    return "\n".join(lines) + "\n"


def _esc(text):
    return html.escape(str(text), quote=True)


def _fit(text, limit):
    text = str(text)
    return text if len(text) <= limit else text[: limit - 1] + "..."


def receipt_svg(test, snap):
    """A 1200x630 social card as plain SVG (no fonts or images are fetched)."""
    m = _test_meta(test, snap)
    bg1, bg2 = "#070b14", "#111e38"
    accent, dim, fg = "#38bdf8", "#8ea2c4", "#eaf2ff"
    model = _esc(_fit(m["model"], 46))
    cpu = _esc(_fit(m["cpu"], 72))
    gpu = _esc(_fit(m["gpu"], 72))
    settings = _esc(_fit(" - ".join(m["settings"]) or "default settings", 72))
    quant = _esc(m["quant"] or "GGUF")
    detail = []
    if m["completion"]:
        detail.append(f"{m['completion']} tokens / {m['seconds']} s")
    if m["prompt_tok_s"]:
        detail.append(f"prompt {m['prompt_tok_s']} tok/s")
    detail.append("cold" if m["cold"] else "warm")
    detail = _esc(" - ".join(detail))
    footer = _esc("Token Monitor" + (f" v{m['version']}" if m["version"] else "") + f" - {m['date']} {m['when']}")
    return f"""<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630" role="img" aria-label="Token Monitor speed receipt for {model}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="{bg1}"/><stop offset="1" stop-color="{bg2}"/>
    </linearGradient>
    <linearGradient id="accent" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="#0ea5e9"/><stop offset="1" stop-color="#6366f1"/>
    </linearGradient>
  </defs>
  <rect width="1200" height="630" fill="url(#bg)"/>
  <rect x="0" y="0" width="1200" height="6" fill="url(#accent)"/>
  <g font-family="Segoe UI, Helvetica, Arial, sans-serif">
    <text x="72" y="108" fill="{accent}" font-size="26" font-weight="700" letter-spacing="3">TOKEN MONITOR</text>
    <text x="72" y="148" fill="{dim}" font-size="20">llama.cpp speed receipt</text>
    <text x="72" y="300" fill="{fg}" font-size="150" font-weight="800">{m['tok_s']}</text>
    <text x="470" y="300" fill="{accent}" font-size="54" font-weight="700">tok/s</text>
    <text x="72" y="362" fill="{fg}" font-size="38" font-weight="700">{model}</text>
    <text x="72" y="400" fill="{dim}" font-size="22">{quant} - {detail}</text>
    <line x1="72" y1="438" x2="1128" y2="438" stroke="#24365a" stroke-width="2"/>
    <text x="72" y="482" fill="{fg}" font-size="21">{cpu}</text>
    <text x="72" y="514" fill="{dim}" font-size="21">{gpu} - {_esc(m['ram'])}</text>
    <text x="72" y="546" fill="{dim}" font-size="21">{settings}</text>
    <text x="72" y="592" fill="{dim}" font-size="18">{footer}</text>
    <circle cx="1110" cy="108" r="26" fill="url(#accent)" opacity="0.9"/>
  </g>
</svg>
"""
