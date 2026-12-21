#!/usr/bin/env python3
"""First-run setup detection for Token Monitor.

Answers three questions without changing anything on the machine:

1. Is llama.cpp installed, and how would it be installed here?
2. Are there GGUF models, and what size makes sense for this hardware?
3. Are OpenCode / OpenBot present, and do they already point at a local
   llama.cpp server?

The result is a plain dict that the Launcher's setup card renders. Detection
only reads files and the snapshot; installing or editing another app's
configuration is left to the user (Token Monitor shows exact commands).
"""
from __future__ import annotations

import os
import shutil
import sys
from pathlib import Path

HF_SEARCH = "https://huggingface.co/models?library=gguf&sort=trending"
LLAMA_RELEASES = "https://github.com/ggml-org/llama.cpp/releases"


def _platform_key():
    if os.name == "nt":
        return "windows"
    if sys.platform == "darwin":
        return "macos"
    return "linux"


def _install_commands(platform):
    if platform == "windows":
        return [{"label": "winget", "command": "winget install ggml.llamacpp"},
                {"label": "Manual", "command": f"Download a release from {LLAMA_RELEASES}"}]
    if platform == "macos":
        return [{"label": "Homebrew", "command": "brew install llama.cpp"},
                {"label": "Manual", "command": f"Download a release from {LLAMA_RELEASES}"}]
    return [{"label": "Homebrew", "command": "brew install llama.cpp"},
            {"label": "Manual", "command": f"Download a release from {LLAMA_RELEASES}"}]


def _gpu0(snapshot):
    gpu = (snapshot or {}).get("gpu") or {}
    if gpu.get("available") and gpu.get("gpus"):
        return gpu["gpus"][0]
    return None


def recommend_size(snapshot):
    """A conservative GGUF size hint from the VRAM and RAM that are present."""
    g = _gpu0(snapshot)
    vram = float(g.get("mem_total_mb") or 0) / 1024 if g else 0.0
    ram = float(((snapshot or {}).get("ram") or {}).get("total_gb") or 0)
    budget = vram * 0.82 + max(0.0, ram - 8.0) * 0.32
    if budget < 4:
        hint = "3B or smaller at Q4_K_M"
    elif budget < 7:
        hint = "4B-7B at Q4_K_M"
    elif budget < 11:
        hint = "7B-9B at Q4_K_M"
    elif budget < 18:
        hint = "13B-14B at Q4_K_M"
    elif budget < 26:
        hint = "27B-32B at Q4_K_M"
    elif budget < 42:
        hint = "30B-A3B MoE or ~40B dense at Q4_K_M"
    elif budget < 72:
        hint = "70B at Q4_K_M"
    else:
        hint = "70B+ or a large MoE at Q4_K_M"
    why = []
    if vram:
        why.append(f"{vram:.0f} GB VRAM")
    if ram:
        why.append(f"{ram:.0f} GB RAM")
    return {"size_hint": hint, "budget_gb": round(budget, 1),
            "why": "fits " + " + ".join(why) if why else "no hardware telemetry yet",
            "search_url": HF_SEARCH}


def _read_small(path, limit=200_000):
    try:
        p = Path(path)
        if p.is_file() and p.stat().st_size <= limit:
            return p.read_text(encoding="utf-8", errors="replace")
    except Exception:
        pass
    return ""


def _candidate_files(home):
    home = Path(home)
    appdata = Path(os.environ.get("APPDATA") or (home / "AppData" / "Roaming"))
    return {
        "opencode": [home / ".config" / "opencode" / "opencode.json",
                     home / ".config" / "opencode" / "opencode.jsonc",
                     home / ".opencode.json",
                     appdata / "opencode" / "opencode.json"],
        "openbot": [appdata / "OpenBot" / "openbot-custom-providers-v1.json",
                    appdata / "OpenBot" / "openbot-setup-v2.json",
                    appdata / "OpenBot" / "settings.json",
                    home / ".openbot" / "settings.json",
                    home / ".config" / "openbot" / "settings.json"],
    }


def _detect_apps(home):
    found = []
    for app_id, name in (("opencode", "OpenCode"), ("openbot", "OpenBot")):
        paths = [p for p in _candidate_files(home)[app_id] if p.exists()]
        configured = False
        for p in paths:
            text = _read_small(p).lower()
            if "127.0.0.1:8080" in text or "localhost:8080" in text or "llama" in text:
                configured = True
                break
        found.append({
            "id": app_id, "name": name, "found": bool(paths),
            "path": str(paths[0]) if paths else None,
            "configured": configured,
            "hint": ("A local llama.cpp provider looks configured." if configured
                     else "Add a local OpenAI-compatible provider pointing at http://127.0.0.1:8080/v1."),
        })
    return found


def detect(snapshot, home=None):
    """Build the setup checklist for the Launcher card."""
    snap = snapshot or {}
    platform = _platform_key()
    home = home or Path.home()
    binary = ((snap.get("launcher") or {}).get("binary")) or shutil.which("llama-server")
    models = snap.get("models") or []
    scan = snap.get("model_files")
    if scan is None:
        scan = []  # the Launcher scan is optional; the snapshot only lists served models
    model_count = len(scan) if isinstance(scan, list) else 0
    rec = recommend_size(snap)
    apps = _detect_apps(home)
    hf = shutil.which("huggingface-cli") or shutil.which("hf")

    steps = [
        {"id": "llama", "label": "llama.cpp installed", "status": "done" if binary else "todo",
         "detail": str(binary) if binary else "Install it with the command below, then press Check again."},
        {"id": "model", "label": "A GGUF model available", "status": "done" if model_count or models else "todo",
         "detail": (f"{model_count} model file(s) found" if model_count else
                    ("The server advertises " + ", ".join(models[:3]) if models else
                     f"No model found yet. For your hardware: {rec['size_hint']}."))},
        {"id": "server", "label": "llama.cpp server answering", "status": "done" if snap.get("up") else "todo",
         "detail": ("Connected at " + str(snap.get("root_url") or "the local URL")) if snap.get("up") else "Start one from the Launcher form below."},
        {"id": "apps", "label": "Your AI apps pointed at it",
         "status": "done" if any(a["configured"] for a in apps) else ("todo" if any(a["found"] for a in apps) else "info"),
         "detail": ", ".join(a["name"] + (" (configured)" if a["configured"] else "") for a in apps if a["found"]) or
                   "No OpenCode or OpenBot configuration found on this machine."},
    ]
    return {
        "platform": platform,
        "llama": {"found": bool(binary), "binary": binary, "install": _install_commands(platform)},
        "models": {"count": model_count, "served": models, "recommended": rec,
                   "download_hint": "huggingface-cli download <repo> --include \"*Q4_K_M*.gguf\"",
                   "huggingface_cli": bool(hf)},
        "apps": apps,
        "steps": steps,
    }
