#!/usr/bin/env python3
"""Token Monitor advisor: hardware-aware tuning for llama.cpp.

All VRAM numbers are anchored to the GPU reading that was just measured, so
they stay accurate even when other apps use part of the card. GGUF metadata
gives real per-layer expert sizes and the real attention-layer count (hybrid
models such as Qwen4 only keep a KV cache for their full-attention layers).
"""
from __future__ import annotations

import os
import re
import shutil
import time
from pathlib import Path

import collectors as c

RESERVE_MB = 900          # VRAM we want to stay free for desktop apps
MIN_GOOD_FREE_MB = 500    # below this, VRAM is reported as tight
KV_CHOICES = ("q8_0", "q4_0", "f16", "q4_1", "q5_0", "q5_1", "iq4_nl")
ALLOWED_KEYS = ("c", "ctk", "ctv", "n-cpu-moe", "t", "np", "spec-type", "spec-draft-n-max")


# --------------------------------------------------------------------------
# INI router preset helpers
# --------------------------------------------------------------------------
def parse_ini(path):
    sections = {}
    current = None
    try:
        lines = Path(path).read_text(encoding="utf-8", errors="replace").splitlines()
    except OSError:
        return sections
    for raw in lines:
        s = raw.strip()
        if not s or s.startswith((";", "#")):
            continue
        if s.startswith("[") and s.endswith("]"):
            current = s[1:-1].strip()
            sections.setdefault(current, {})
        elif current is not None and "=" in s:
            k, v = s.split("=", 1)
            sections[current][k.strip()] = v.strip()
    return sections


def get_preset(path, alias):
    """Merged defaults ([*]) + section values for a model alias."""
    sections = parse_ini(path) if path else {}
    merged = dict(sections.get("*", {}))
    if alias and alias in sections:
        merged.update(sections[alias])
    return merged


def update_ini(path, section, changes):
    """Set key = value pairs inside a section, keeping every comment intact.

    Returns {"ok": True, "backup": ..., "path": ..., "changes": ...}.
    """
    p = Path(path)
    if not p.exists():
        raise FileNotFoundError(str(path))
    original = p.read_bytes()
    backup = str(p) + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copyfile(p, backup)
    text = original.decode("utf-8", errors="replace")
    newline = "\r\n" if "\r\n" in text else "\n"
    lines = text.splitlines()
    start = None
    for i, raw in enumerate(lines):
        s = raw.strip()
        if s.startswith("[") and s.endswith("]") and s[1:-1].strip() == section:
            start = i
            break
    if start is None:
        # append a new section at the end
        if lines and lines[-1].strip():
            lines.append("")
        lines.append(f"[{section}]")
        start = len(lines) - 1
    end = len(lines)
    for i in range(start + 1, len(lines)):
        s = lines[i].strip()
        if s.startswith("[") and s.endswith("]"):
            end = i
            break
    applied = {}
    for key, value in changes.items():
        if key not in ALLOWED_KEYS:
            raise ValueError(f"key not allowed: {key}")
        value_s = str(value)
        found = False
        for i in range(start + 1, end):
            s = lines[i].strip()
            if not s or s.startswith((";", "#")) or "=" not in s:
                continue
            k = s.split("=", 1)[0].strip()
            if k == key:
                indent = lines[i][: len(lines[i]) - len(lines[i].lstrip())]
                lines[i] = f"{indent}{key} = {value_s}"
                found = True
                if k not in applied:
                    applied[key] = value_s
        if not found:
            insert_at = end
            while insert_at > start + 1 and not lines[insert_at - 1].strip():
                insert_at -= 1
            lines.insert(insert_at, f"{key} = {value_s}")
            applied[key] = value_s
            end += 1
    p.write_bytes((newline.join(lines) + newline).encode("utf-8"))
    return {"ok": True, "backup": backup, "path": str(p), "section": section,
            "changes": applied}


def remove_key(path, section, key):
    p = Path(path)
    text = p.read_text(encoding="utf-8", errors="replace")
    backup = str(p) + ".bak-" + time.strftime("%Y%m%d-%H%M%S")
    shutil.copyfile(p, backup)
    out = []
    current = None
    for raw in text.splitlines():
        s = raw.strip()
        if s.startswith("[") and s.endswith("]"):
            current = s[1:-1].strip()
        elif current == section and "=" in s and s.split("=", 1)[0].strip() == key:
            continue
        out.append(raw)
    p.write_text("\n".join(out) + "\n", encoding="utf-8")
    return {"ok": True, "backup": backup}


# --------------------------------------------------------------------------
# model size estimates
# --------------------------------------------------------------------------
def estimate_model_vram_mb(meta, ctx, kv_type, n_cpu_moe, mmproj_bytes=0):
    """Approximate VRAM (MB) for a loaded model under one configuration."""
    if not meta or not meta.get("parsed"):
        return None
    layers = meta["layer_expert_bytes"]
    block_count = len(layers)
    ncm = max(0, min(int(n_cpu_moe or 0), block_count))
    gpu_experts = sum(layers[ncm:])
    cpu_experts = sum(layers[:ncm])
    kv = c.estimate_kv_bytes(meta, ctx, kv_type) or 0
    total = meta["gpu_nonexpert_bytes"] + gpu_experts + kv + (mmproj_bytes or 0)
    return {
        "total_mb": round(total / 1048576, 1),
        "nonexpert_mb": round(meta["gpu_nonexpert_bytes"] / 1048576, 1),
        "gpu_experts_mb": round(gpu_experts / 1048576, 1),
        "cpu_experts_mb": round(cpu_experts / 1048576, 1),
        "kv_mb": round(kv / 1048576, 1),
        "mmproj_mb": round((mmproj_bytes or 0) / 1048576, 1),
    }


def _current_config(worker, flags, preset):
    """Work out the active (ctx, kv_type, n_cpu_moe, mmproj) for a worker."""
    flags = flags or {}
    preset = preset or {}

    def num(v, default=0):
        try:
            return int(str(v).strip())
        except Exception:
            return default

    ctx = num(flags.get("ctx") or preset.get("c") or (worker or {}).get("ctx") or 0)
    kv = str(flags.get("cache_k") or preset.get("ctk") or "q8_0").lower()
    ncm = num(flags.get("n_cpu_moe") if flags.get("n_cpu_moe") is not None else preset.get("n-cpu-moe"), 0)
    mmproj_path = flags.get("mmproj") or preset.get("mmproj")
    mmproj_bytes = c.file_size_bytes(mmproj_path) if mmproj_path else 0
    threads = num(flags.get("threads") or preset.get("t"), 0) or None
    return {"ctx": ctx, "kv_type": kv, "n_cpu_moe": ncm, "mmproj_path": mmproj_path,
            "mmproj_bytes": mmproj_bytes, "threads": threads}


# --------------------------------------------------------------------------
# advisor
# --------------------------------------------------------------------------
def analyze(state):
    """Build score, recommendations and tuning presets from the live state.

    state keys: gpu (collectors.gpu_stats), system, ram, disk, worker,
    worker_flags, preset, router_ini, alias, models, up, top_processes,
    power_plan, threads_ini.
    """
    gpu_all = state.get("gpu") or {}
    gpu = gpu_all["gpus"][0] if gpu_all.get("available") and gpu_all.get("gpus") else None
    worker = state.get("worker")
    flags = state.get("worker_flags") or {}
    preset = state.get("preset") or {}
    ini = state.get("router_ini")
    alias = state.get("alias") or (worker or {}).get("alias") or None
    up = state.get("up")
    system = state.get("system") or {}
    ram = state.get("ram") or {}
    recs = []
    score = 100
    meta = c.gguf_info(worker["path"]) if worker and worker.get("path") else None
    if meta and not meta.get("parsed"):
        meta = None

    def add(severity, title, detail, action=None, icon="", penalty=0):
        nonlocal score
        score -= penalty
        recs.append({"id": f"r{len(recs) + 1}", "severity": severity, "title": title,
                     "detail": detail, "action": action, "icon": icon})

    if not up:
        add("critical", "llama.cpp server is not answering",
            "Start a server (Setup tab -> Launcher) or point the dashboard at a running one. "
            "Examples: llama-server -m model.gguf -c 32768, or llm serve, or LM Studio on port 1234.",
            {"type": "tab", "tab": "setup"}, penalty=55)
        return {"score": max(0, score), "label": _label(score), "recommendations": recs,
                "presets": [], "current": None, "meta": meta and _public_meta(meta)}

    if gpu is None:
        add("info", "No NVIDIA GPU telemetry",
            "This dashboard reads NVIDIA stats through nvidia-smi. On AMD, Intel or Apple GPUs the "
            "server, model, CPU and RAM panels still work; VRAM tuning is unavailable.",
            icon="gpu")
    if worker is None:
        add("info", "No model is loaded right now",
            "The next request loads a model automatically; or press one of the model chips to load it now.",
            icon="model")

    cur = None
    if worker and gpu:
        cur = _current_config(worker, flags, preset)
        cur_est = estimate_model_vram_mb(meta, cur["ctx"], cur["kv_type"], cur["n_cpu_moe"], cur["mmproj_bytes"])
        cur["est_mb"] = cur_est["total_mb"] if cur_est else None
        cur["breakdown"] = cur_est
        free = gpu["mem_free_mb"] or 0
        cur["free_mb"] = free

        if cur_est and meta and meta.get("is_moe"):
            layers = meta["layer_expert_bytes"]
            bc = len(layers)
            # --- headroom checks anchored on the real free VRAM ---
            if free < MIN_GOOD_FREE_MB and cur["n_cpu_moe"] < bc:
                need = (RESERVE_MB - free)
                ncm, saved = cur["n_cpu_moe"], 0.0
                while ncm < bc and saved < need:
                    saved += layers[ncm] / 1048576
                    ncm += 1
                add("warn", f"VRAM is tight: {free:.0f} MB free",
                    f"Moving {ncm - cur['n_cpu_moe']} more expert layers to system RAM "
                    f"(n-cpu-moe {cur['n_cpu_moe']} -> {ncm}) frees about {saved:.0f} MB and leaves room "
                    f"for desktop apps. Expect a small speed cost because more experts run on the CPU.",
                    {"type": "apply_router", "changes": {"n-cpu-moe": ncm},
                     "label": f"Offload {ncm} layers"},
                    icon="vram", penalty=18)
            elif free >= RESERVE_MB and cur["n_cpu_moe"] > 0:
                # Could we move an expert layer back onto the GPU for speed?
                ncm, gained = cur["n_cpu_moe"], 0.0
                while ncm > 0 and (free - gained - layers[ncm - 1] / 1048576) >= RESERVE_MB:
                    gained += layers[ncm - 1] / 1048576
                    ncm -= 1
                if ncm < cur["n_cpu_moe"]:
                    add("tip", "Spare VRAM can buy speed",
                        f"{free:.0f} MB is free. Moving {cur['n_cpu_moe'] - ncm} expert layer(s) back "
                        f"to the GPU (n-cpu-moe {cur['n_cpu_moe']} -> {ncm}) uses about {gained:.0f} MB and "
                        f"still keeps roughly {free - gained:.0f} MB free.",
                        {"type": "apply_router", "changes": {"n-cpu-moe": ncm},
                         "label": f"Use GPU for {ncm} layers"},
                        icon="speed")

            # --- KV cache type advice ---
            kv_q8 = c.estimate_kv_bytes(meta, cur["ctx"], "q8_0")
            kv_q4 = c.estimate_kv_bytes(meta, cur["ctx"], "q4_0")
            if cur["kv_type"].startswith("q8") and kv_q8 and kv_q4:
                saving = (kv_q8 - kv_q4) / 1048576
                if saving >= 300:
                    add("tip", "4-bit KV cache would free about %.0f MB" % saving,
                        f"At {cur['ctx']:,} tokens the 8-bit cache needs ~{kv_q8 / 1048576:.0f} MB; q4_0 needs "
                        f"~{kv_q4 / 1048576:.0f} MB. Many modern models (Qwen, Gemma, Mistral) are trained for "
                        f"4-bit KV; try it and compare answer quality before keeping it.",
                        {"type": "apply_router", "changes": {"ctk": "q4_0", "ctv": "q4_0"},
                         "label": "Switch KV to q4_0"},
                        icon="kv")
            elif cur["kv_type"].startswith("q4") and kv_q8 and kv_q4:
                saving = (kv_q8 - kv_q4) / 1048576
                add("good", "4-bit KV cache is saving about %.0f MB" % saving,
                    f"q4_0 at {cur['ctx']:,} tokens uses ~{kv_q4 / 1048576:.0f} MB instead of "
                    f"~{kv_q8 / 1048576:.0f} MB with q8_0.", icon="kv")

            # --- context headroom ---
            native = meta.get("native_context") or 0
            if native and cur["ctx"] < native and cur["kv_type"].startswith("q4"):
                double = min(native, cur["ctx"] * 2)
                extra = ((c.estimate_kv_bytes(meta, double, cur["kv_type"]) or 0)
                         - (c.estimate_kv_bytes(meta, cur["ctx"], cur["kv_type"]) or 0)) / 1048576
                if extra > 0 and free - extra >= RESERVE_MB:
                    add("tip", "Room for a longer context",
                        f"You could raise the context from {cur['ctx']:,} to {double:,} tokens; the extra KV "
                        f"cache costs about {extra:.0f} MB and still leaves ~{free - extra:.0f} MB free. "
                        f"Longer context slows prompt processing slightly.",
                        {"type": "apply_router", "changes": {"c": double},
                         "label": f"Set {double:,} ctx"},
                        icon="ctx")

        # --- threads ---
        physical = system.get("physical_cores") or system.get("logical_cores") or 1
        ideal = max(1, min(physical, 8))
        threads = (flags.get("threads") or (flags.get("threads") == 0 and 0)) if flags else None
        if threads:
            try:
                threads = int(threads)
            except Exception:
                threads = None
        if threads and ideal and abs(threads - ideal) >= 2:
            add("tip", f"Threads set to {threads}; {ideal} usually suits this CPU",
                f"CPU-bound MoE decoding is usually fastest near one thread per physical core, capped at 8 "
                f"(this machine has {physical} cores). Edit the thread count in the Launcher or the router preset.",
                icon="cpu")

    # --- system memory ---
    ram_pct = ram.get("used_pct") or 0
    if ram_pct >= 88:
        top = (state.get("top_processes") or [{}])[0]
        top_txt = f" Biggest other app: {top.get('name')} ({top.get('ram_mb', 0) / 1024:.1f} GB)." if top else ""
        add("warn", f"System RAM is {ram_pct:.0f}% full",
            "MoE models keep offloaded experts in system RAM; little headroom left risks swapping and "
            "stutter." + top_txt, icon="ram", penalty=10 if ram_pct >= 94 else 4)
    elif worker and meta and meta.get("is_moe") and ram_pct < 60:
        add("good", f"Plenty of RAM headroom ({100 - ram_pct:.0f}% free)",
            "You can safely offload more expert layers to RAM if VRAM gets tight.", icon="ram")

    # --- Windows power plan ---
    pp = state.get("power_plan")
    if c.IS_WIN and pp and not any(x in pp.lower() for x in ("high performance", "ultimate")):
        add("tip", f"Power plan is '{pp}'",
            "High performance keeps CPU clocks up for the experts that run on the processor. "
            "It changes nothing on battery life for desktops and is easy to switch back.",
            {"type": "os_power_high", "label": "Switch to High performance"},
            icon="power")

    score = max(0, min(100, score))
    presets = _presets(state, gpu, cur, meta, worker)
    result = {
        "score": score, "label": _label(score), "recommendations": recs, "presets": presets,
        "current": cur, "meta": _public_meta(meta) if meta else None,
    }
    return result


def _label(score):
    if score >= 90:
        return "Excellent"
    if score >= 75:
        return "Good"
    if score >= 55:
        return "Fair"
    return "Needs attention"


def _public_meta(meta):
    if not meta or not meta.get("parsed"):
        return meta
    return {
        "name": meta.get("name"), "arch": meta.get("arch"), "quant": meta.get("quant"),
        "file_size_gb": meta.get("file_size_gb"), "block_count": meta.get("block_count"),
        "embedding_length": meta.get("embedding_length"), "head_count": meta.get("head_count"),
        "head_count_kv": meta.get("head_count_kv"), "key_length": meta.get("key_length"),
        "value_length": meta.get("value_length"), "expert_count": meta.get("expert_count"),
        "expert_used_count": meta.get("expert_used_count"), "native_context": meta.get("native_context"),
        "tensor_count": meta.get("tensor_count"), "kv_layer_count": meta.get("kv_layer_count"),
        "ssm_layer_count": meta.get("ssm_layer_count"), "is_moe": meta.get("is_moe"),
        "ple_gb": round((meta.get("ple_bytes") or 0) / 1e9, 2),
        "gpu_nonexpert_gb": round((meta.get("gpu_nonexpert_bytes") or 0) / 1e9, 2),
        "expert_gb": round((meta.get("expert_bytes_total") or 0) / 1e9, 2),
    }


PRESET_DEFS = [
    ("speed", "Max speed", "Short window, 8-bit KV, most experts on the GPU.", 32768, "q8_0"),
    ("balanced", "Everyday", "A large working window with 8-bit KV precision.", 131072, "q8_0"),
    ("long", "Long context", "256k window with a compact 4-bit KV cache.", 262144, "q4_0"),
    ("max", "Maximum window", "The model's full native context (slowest).", None, "q4_0"),
]


def _presets(state, gpu, cur, meta, worker):
    """Presets only make sense when we can estimate the model and see VRAM."""
    if not gpu or not worker or not meta or not meta.get("parsed") or not cur:
        return []
    native = int(meta.get("native_context") or 0) or cur["ctx"]
    layers = meta["layer_expert_bytes"]
    bc = len(layers)
    free = gpu["mem_free_mb"] or 0
    cur_est = estimate_model_vram_mb(meta, cur["ctx"], cur["kv_type"], cur["n_cpu_moe"], cur["mmproj_bytes"])
    out = []
    seen = set()
    for pid, label, desc, ctx, kv in PRESET_DEFS:
        ctx = int(ctx or native)
        if ctx <= 0:
            continue
        if pid == "max":
            if native <= 262144 or native in seen:
                continue
            ctx = native
        else:
            ctx = min(ctx, native)
        seen.add(ctx)
        chosen = None
        for ncm in range(0, bc + 1):
            est = estimate_model_vram_mb(meta, ctx, kv, ncm, cur["mmproj_bytes"])
            predicted_free = free - (est["total_mb"] - cur_est["total_mb"])
            if predicted_free >= RESERVE_MB:
                chosen = (ncm, est, predicted_free)
                break
        if chosen is None:
            est = estimate_model_vram_mb(meta, ctx, kv, bc, cur["mmproj_bytes"])
            predicted_free = free - (est["total_mb"] - cur_est["total_mb"])
            out.append({"id": pid, "label": label, "desc": desc, "ctx": ctx, "kv_type": kv,
                        "n_cpu_moe": bc, "est_vram_mb": est["total_mb"], "kv_mb": est["kv_mb"],
                        "predicted_free_mb": round(predicted_free), "feasible": False,
                        "is_current": False,
                        "changes": {"c": ctx, "ctk": kv, "ctv": kv, "n-cpu-moe": bc}})
            continue
        ncm, est, predicted_free = chosen
        changes = {"c": ctx, "ctk": kv, "ctv": kv, "n-cpu-moe": ncm}
        is_current = (ncm == cur["n_cpu_moe"] and ctx == cur["ctx"] and kv == cur["kv_type"])
        out.append({"id": pid, "label": label, "desc": desc, "ctx": ctx, "kv_type": kv,
                    "n_cpu_moe": ncm, "est_vram_mb": est["total_mb"], "kv_mb": est["kv_mb"],
                    "predicted_free_mb": round(predicted_free), "feasible": True,
                    "is_current": is_current, "changes": changes})
    return out
