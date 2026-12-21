#!/usr/bin/env python3
"""Token Monitor launcher: find llama-server, scan GGUF models, start and stop."""
from __future__ import annotations

import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

import collectors as c

IS_WIN = os.name == "nt"
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if IS_WIN else 0
_ALLOWED_KV = ("q8_0", "q4_0", "f16", "q4_1", "q5_0", "q5_1", "iq4_nl")


def find_llama_server():
    """Best-effort search for a llama-server binary on this machine."""
    env = os.environ.get("TOKEN_MONITOR_LLAMA_BIN")
    if env and os.path.isfile(env):
        return env
    found = shutil.which("llama-server")
    if found:
        return found
    candidates = []
    if IS_WIN:
        home = Path.home()
        candidates = [
            Path(r"C:\llama\cuda\llama-server.exe"),
            Path(r"C:\llama\llama-server.exe"),
            Path(r"C:\llama.cpp\build\bin\Release\llama-server.exe"),
            Path(r"C:\llama.cpp\build\bin\llama-server.exe"),
            home / "llama.cpp" / "build" / "bin" / "Release" / "llama-server.exe",
            home / "scoop" / "shims" / "llama-server.exe",
            Path(os.environ.get("LOCALAPPDATA", "")) / "Programs" / "llama.cpp" / "llama-server.exe",
        ]
    else:
        home = Path.home()
        candidates = [
            Path("/usr/local/bin/llama-server"), Path("/opt/homebrew/bin/llama-server"),
            Path("/usr/bin/llama-server"), home / ".local" / "bin" / "llama-server",
            home / "llama.cpp" / "build" / "bin" / "llama-server",
        ]
        # also check sibling directories of any running llama-server process
    for cand in candidates:
        if cand and cand.is_file():
            return str(cand)
    # fallback: sibling of a running server binary
    for p in c.llama_processes():
        cmd = p.get("cmdline") or []
        if cmd and os.path.isfile(cmd[0]) and "llama" in os.path.basename(cmd[0]).lower():
            return cmd[0]
    return None


def _default_model_dirs(extra_dirs=None):
    dirs = []
    env = os.environ.get("TOKEN_MONITOR_MODEL_DIRS")
    if env:
        dirs += [d for d in env.split(os.pathsep) if d]
    dirs += list(extra_dirs or [])
    home = Path.home()
    defaults = [home / "models", home / ".lmstudio" / "models", home / ".cache" / "huggingface" / "hub"]
    if IS_WIN:
        defaults = [Path(r"C:\llama\models"), Path(r"C:\models"), home / "models",
                    home / ".lmstudio" / "models", home / ".cache" / "huggingface" / "hub"]
    defaults.append(Path.cwd())
    for d in defaults:
        if d.exists() and str(d) not in dirs:
            dirs.append(str(d))
    # dedupe
    out = []
    for d in dirs:
        if d not in out:
            out.append(d)
    return out


def scan_models(extra_dirs=None, limit=120, budget_s=4.0):
    """Find GGUF files in common folders. Bounded so huge caches stay fast."""
    extra_dirs = tuple(extra_dirs or ())

    def build():
        t0 = time.time()
        dirs = _default_model_dirs(extra_dirs)
        results = []
        seen = set()
        skip_names = {"node_modules", ".git", "blobs", "refs", "logs", "Windows", "AppData", "Program Files"}
        for root in dirs:
            if not os.path.isdir(root):
                continue
            stack = [(root, 0)]
            while stack:
                cur, depth = stack.pop()
                if time.time() - t0 > budget_s or len(results) >= limit:
                    break
                try:
                    entries = list(os.scandir(cur))
                except Exception:
                    continue
                for e in entries:
                    try:
                        if e.is_dir(follow_symlinks=True):
                            if depth < 6 and e.name not in skip_names and not e.name.startswith("."):
                                stack.append((e.path, depth + 1))
                            continue
                        if not e.name.lower().endswith(".gguf"):
                            continue
                        real = os.path.realpath(e.path)
                        if real in seen:
                            continue
                        seen.add(real)
                        st = e.stat()
                        if st.st_size < 1024 * 1024:  # ignore tiny test files
                            continue
                        results.append({
                            "name": e.name.replace(".gguf", ""),
                            "path": e.path,
                            "dir": os.path.dirname(e.path),
                            "size_gb": round(st.st_size / 1e9, 2),
                            "mtime": int(st.st_mtime),
                            "kind": "mmproj" if "mmproj" in e.name.lower() else "model",
                        })
                    except Exception:
                        continue
                if time.time() - t0 > budget_s or len(results) >= limit:
                    break
            if time.time() - t0 > budget_s or len(results) >= limit:
                break
        results.sort(key=lambda x: (x["kind"] != "model", -x["size_gb"]))
        return {"dirs": dirs, "models": results, "truncated": len(results) >= limit or (time.time() - t0) > budget_s}
    key = f"scan_models:{extra_dirs}"
    return c.cached(key, 20.0, build)


def build_command(binary, model, mmproj=None, port=8080, ctx=32768, n_cpu_moe=None,
                  threads=None, kv="q8_0", alias=None, extra_args=None, use_metrics=True):
    """Assemble a llama-server command line. Returns (args, warnings)."""
    warnings = []
    if not binary or not os.path.isfile(binary):
        raise ValueError("llama-server binary not found; choose it in the launcher")
    if not model or not os.path.isfile(model) or not model.lower().endswith(".gguf"):
        raise ValueError("model file not found (pick a .gguf file)")
    port = int(port)
    if not (1 <= port <= 65535):
        raise ValueError("port out of range")
    ctx = int(ctx)
    if not (256 <= ctx <= 4194304):
        raise ValueError("context must be between 256 and 4,194,304")
    kv = str(kv).lower()
    if kv not in _ALLOWED_KV:
        raise ValueError("unsupported KV cache type")
    args = [binary, "-m", model, "--host", "127.0.0.1", "--port", str(port),
            "--ctx-size", str(ctx), "--jinja", "--flash-attn", "on",
            "--cache-type-k", kv, "--cache-type-v", kv]
    if use_metrics:
        args.append("--metrics")
    meta = c.gguf_info(model)
    if n_cpu_moe is not None and n_cpu_moe != "":
        if meta and meta.get("parsed") and not meta.get("is_moe"):
            warnings.append("Dense model: ignored n-cpu-moe (it only applies to Mixture of Experts models).")
        elif meta and meta.get("parsed"):
            n = int(n_cpu_moe)
            n = max(0, min(n, int(meta.get("block_count") or n)))
            args += ["--n-cpu-moe", str(n)]
        else:
            args += ["--n-cpu-moe", str(int(n_cpu_moe))]
    if threads not in (None, ""):
        args += ["--threads", str(max(1, int(threads)))]
    if mmproj:
        if not os.path.isfile(mmproj):
            raise ValueError("mmproj file not found")
        args += ["--mmproj", mmproj]
    if alias:
        args += ["--alias", str(alias)]
    if extra_args:
        if isinstance(extra_args, str):
            import shlex
            args += shlex.split(extra_args)
        else:
            args += list(extra_args)
    return args, warnings


def launch(args, log_path):
    """Start llama-server detached and return its PID."""
    os.makedirs(os.path.dirname(log_path), exist_ok=True)
    log = open(log_path, "ab")
    kwargs = {"stdout": log, "stderr": subprocess.STDOUT, "stdin": subprocess.DEVNULL}
    if IS_WIN:
        kwargs["creationflags"] = (getattr(subprocess, "DETACHED_PROCESS", 0)
                                   | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                                   | _NO_WINDOW)
    else:
        kwargs["start_new_session"] = True
    proc = subprocess.Popen(args, **kwargs)
    log.close()
    return {"pid": proc.pid, "args": args, "started": time.time(), "log": log_path}


def stop_pid(pid, timeout=10):
    pid = int(pid)
    if IS_WIN:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"],
                       capture_output=True, timeout=15, creationflags=_NO_WINDOW)
    else:
        try:
            os.kill(pid, 15)
        except ProcessLookupError:
            return True
        t0 = time.time()
        while time.time() - t0 < timeout:
            try:
                os.kill(pid, 0)
            except ProcessLookupError:
                return True
            time.sleep(0.2)
        try:
            os.kill(pid, 9)
        except Exception:
            pass
    return True


def suggested_defaults(meta, gpu, ram_total_gb=None):
    """Reasonable starting numbers for a brand new launch on this machine."""
    threads = max(1, min(os.cpu_count() or 4, 8))
    kv = "q4_0"
    ctx_default = 32768
    ncm = None
    if meta and meta.get("parsed") and meta.get("is_moe") and gpu and gpu.get("gpus"):
        layers = meta["layer_expert_bytes"]
        total_mb = gpu["gpus"][0]["mem_total_mb"] or 8192
        budget = max(1024, total_mb - 1200)
        for ctx, kv_try in ((ctx_default, "q8_0"), (ctx_default, "q4_0")):
            for ncm_try in range(0, len(layers) + 1):
                est = _estimate(meta, ctx, kv_try, ncm_try)
                if est and est <= budget:
                    return {"ctx": ctx, "kv": kv_try, "n_cpu_moe": ncm_try, "threads": threads}
        return {"ctx": ctx_default, "kv": "q4_0", "n_cpu_moe": len(layers), "threads": threads}
    if meta and meta.get("parsed") and meta.get("is_moe"):
        return {"ctx": ctx_default, "kv": kv, "n_cpu_moe": meta.get("block_count"), "threads": threads}
    return {"ctx": ctx_default, "kv": "q8_0", "n_cpu_moe": None, "threads": threads}


def _estimate(meta, ctx, kv, ncm):
    layers = meta["layer_expert_bytes"]
    gpu_experts = sum(layers[ncm:])
    kv_bytes = c.estimate_kv_bytes(meta, ctx, kv) or 0
    return (meta["gpu_nonexpert_bytes"] + gpu_experts + kv_bytes) / 1048576
