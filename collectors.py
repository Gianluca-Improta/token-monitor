#!/usr/bin/env python3
"""Token Monitor collectors: hardware, system and llama.cpp telemetry.

Standard library only (psutil is used when present for smoother process and
CPU numbers, but it is never required). Every function returns plain dicts so
the data can be sent straight to the browser.
"""
from __future__ import annotations

import ctypes
import json
import os
import platform
import re
import shutil
import struct
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib import request as _urllib_request

IS_WIN = os.name == "nt"
IS_MAC = sys.platform == "darwin"
IS_LINUX = sys.platform.startswith("linux")
_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0) if IS_WIN else 0

try:  # optional, improves accuracy and speed when installed
    import psutil  # type: ignore
except Exception:  # pragma: no cover
    psutil = None

_CACHE: dict = {}
_CACHE_LOCK = threading.Lock()


# --------------------------------------------------------------------------
# small utilities
# --------------------------------------------------------------------------
def cached(key, ttl, fn):
    now = time.time()
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
    if hit and now - hit[0] < ttl:
        return hit[1]
    val = fn()
    with _CACHE_LOCK:
        _CACHE[key] = (now, val)
    return val


def clear_cache():
    with _CACHE_LOCK:
        _CACHE.clear()


def run(cmd, timeout=8):
    """Run a command quietly and return stdout (empty string on failure)."""
    try:
        res = subprocess.run(cmd, capture_output=True, text=True, timeout=timeout,
                             creationflags=_NO_WINDOW)
        return res.stdout or ""
    except Exception:
        return ""


def http_get_json(url, timeout=2.5):
    try:
        with _urllib_request.urlopen(url, timeout=timeout) as r:
            return json.loads(r.read().decode("utf-8", "replace"))
    except Exception:
        return None


def http_post_json(url, payload, timeout=None):
    data = json.dumps(payload).encode("utf-8")
    req = _urllib_request.Request(url, data=data,
                                  headers={"Content-Type": "application/json"})
    with _urllib_request.urlopen(req, timeout=timeout) as r:
        return json.loads(r.read().decode("utf-8", "replace"))


def _to_float(v):
    try:
        return float(str(v).strip())
    except Exception:
        return None


# --------------------------------------------------------------------------
# static machine information
# --------------------------------------------------------------------------
def _cpu_name():
    if IS_WIN:
        try:
            import winreg
            with winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE,
                                r"HARDWARE\DESCRIPTION\System\CentralProcessor\0") as k:
                return str(winreg.QueryValueEx(k, "ProcessorNameString")[0]).strip()
        except Exception:
            pass
        return platform.processor() or "CPU"
    if IS_LINUX:
        try:
            for line in Path("/proc/cpuinfo").read_text(errors="replace").splitlines():
                if line.lower().startswith("model name"):
                    return line.split(":", 1)[1].strip()
        except Exception:
            pass
    if IS_MAC:
        out = run(["sysctl", "-n", "machdep.cpu.brand_string"]).strip()
        if out:
            return out
    return platform.processor() or platform.machine() or "CPU"


def system_info():
    def build():
        logical = os.cpu_count() or 1
        physical = None
        if psutil is not None:
            try:
                physical = psutil.cpu_count(logical=False)
            except Exception:
                physical = None
        os_name = platform.system()
        release = platform.release()
        if IS_MAC:
            mac_ver = platform.mac_ver()[0]
            if mac_ver:
                os_name, release = "macOS", mac_ver
        return {
            "hostname": platform.node(),
            "os": f"{os_name} {release}".strip(),
            "cpu_name": _cpu_name(),
            "physical_cores": physical,
            "logical_cores": logical,
            "python": platform.python_version(),
            "arch": platform.machine(),
        }
    return cached("system_info", 3600, build)


# --------------------------------------------------------------------------
# live CPU / RAM / disk
# --------------------------------------------------------------------------
class _FileTime(ctypes.Structure):
    _fields_ = [("low", ctypes.c_uint32), ("high", ctypes.c_uint32)]


def _ft(ft):
    return (ft.high << 32) | ft.low


class CpuSampler:
    """CPU utilisation percentage between two calls (0..100)."""

    def __init__(self):
        self._last_win = None
        self._last_linux = None

    def pct(self):
        if psutil is not None:
            try:
                return round(psutil.cpu_percent(interval=None), 1)
            except Exception:
                pass
        if IS_WIN:
            try:
                idle, kernel, user = _FileTime(), _FileTime(), _FileTime()
                res = ctypes.windll.kernel32.GetSystemTimes(
                    ctypes.byref(idle), ctypes.byref(kernel), ctypes.byref(user))
                if res:
                    cur = (_ft(idle), _ft(kernel), _ft(user))
                    if self._last_win:
                        di = cur[0] - self._last_win[0]
                        dt = (cur[1] - self._last_win[1]) + (cur[2] - self._last_win[2])
                        self._last_win = cur
                        if dt > 0:
                            return round(max(0.0, min(100.0, 100.0 * (dt - di) / dt)), 1)
                    self._last_win = cur
            except Exception:
                pass
            return 0.0
        if IS_LINUX:
            try:
                parts = Path("/proc/stat").read_text().splitlines()[0].split()
                nums = [int(x) for x in parts[1:]]
                idle = nums[3] + (nums[4] if len(nums) > 4 else 0)
                total = sum(nums)
                if self._last_linux:
                    dt = total - self._last_linux[0]
                    di = idle - self._last_linux[1]
                    self._last_linux = (total, idle)
                    if dt > 0:
                        return round(max(0.0, min(100.0, 100.0 * (dt - di) / dt)), 1)
                self._last_linux = (total, idle)
            except Exception:
                pass
            return 0.0
        # macOS / other POSIX fallback
        out = run(["ps", "-A", "-o", "%cpu="], timeout=3)
        try:
            total = sum(float(x) for x in out.split())
            return round(min(100.0, total / max(1, os.cpu_count() or 1)), 1)
        except Exception:
            return 0.0


def ram_stats():
    if psutil is not None:
        try:
            vm = psutil.virtual_memory()
            return {"total_gb": round(vm.total / 1073741824, 1),
                    "used_gb": round((vm.total - vm.available) / 1073741824, 1),
                    "used_pct": round(vm.percent, 1)}
        except Exception:
            pass
    if IS_WIN:
        try:
            class MEMORYSTATUSEX(ctypes.Structure):
                _fields_ = [("dwLength", ctypes.c_ulong), ("dwMemoryLoad", ctypes.c_ulong),
                            ("ullTotalPhys", ctypes.c_ulonglong), ("ullAvailPhys", ctypes.c_ulonglong),
                            ("ullTotalPageFile", ctypes.c_ulonglong), ("ullAvailPageFile", ctypes.c_ulonglong),
                            ("ullTotalVirtual", ctypes.c_ulonglong), ("ullAvailVirtual", ctypes.c_ulonglong),
                            ("ullAvailExtendedVirtual", ctypes.c_ulonglong)]
            st = MEMORYSTATUSEX()
            st.dwLength = ctypes.sizeof(MEMORYSTATUSEX)
            if ctypes.windll.kernel32.GlobalMemoryStatusEx(ctypes.byref(st)):
                total = st.ullTotalPhys / 1073741824
                used = (st.ullTotalPhys - st.ullAvailPhys) / 1073741824
                return {"total_gb": round(total, 1), "used_gb": round(used, 1),
                        "used_pct": round(100 * used / max(total, 0.001), 1)}
        except Exception:
            pass
    if IS_LINUX:
        try:
            info = {}
            for line in Path("/proc/meminfo").read_text().splitlines():
                if ":" in line:
                    k, v = line.split(":", 1)
                    info[k] = int(v.strip().split()[0])
            total = info.get("MemTotal", 0) / 1048576
            avail = info.get("MemAvailable", info.get("MemFree", 0)) / 1048576
            return {"total_gb": round(total, 1), "used_gb": round(total - avail, 1),
                    "used_pct": round(100 * (total - avail) / max(total, 0.001), 1)}
        except Exception:
            pass
    return {"total_gb": 0.0, "used_gb": 0.0, "used_pct": 0.0}


def disk_stats(path=None):
    target = path or ("C:\\" if IS_WIN else "/")
    try:
        u = shutil.disk_usage(target)
        return {"path": target, "total_gb": round(u.total / 1e9, 1),
                "free_gb": round(u.free / 1e9, 1),
                "used_pct": round(100 * u.used / max(u.total, 1), 1)}
    except Exception:
        return {"path": target, "total_gb": 0.0, "free_gb": 0.0, "used_pct": 0.0}


# --------------------------------------------------------------------------
# GPU telemetry (NVIDIA via nvidia-smi; other vendors degrade gracefully)
# --------------------------------------------------------------------------
def _find_nvidia_smi():
    exe = shutil.which("nvidia-smi")
    if exe:
        return exe
    if IS_WIN:
        cand = Path(r"C:\Windows\System32\nvidia-smi.exe")
        if cand.exists():
            return str(cand)
    return None


def gpu_stats():
    return cached("gpu", 2.0, _gpu_stats)


def _gpu_stats():
    empty = {"available": False, "vendor": None, "gpus": [], "error": None}
    exe = _find_nvidia_smi()
    if not exe:
        return empty
    fields = ("index,name,memory.total,memory.used,memory.free,utilization.gpu,"
              "temperature.gpu,power.draw,power.limit,fan.speed")
    out = run([exe, f"--query-gpu={fields}", "--format=csv,noheader,nounits"], timeout=6)
    gpus = []
    for line in out.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) < 6:
            continue
        try:
            idx = int(parts[0])
        except ValueError:
            continue
        gpus.append({
            "index": idx,
            "name": parts[1],
            "mem_total_mb": _to_float(parts[2]),
            "mem_used_mb": _to_float(parts[3]),
            "mem_free_mb": _to_float(parts[4]),
            "util_pct": _to_float(parts[5]),
            "temp_c": _to_float(parts[6]) if len(parts) > 6 else None,
            "power_w": _to_float(parts[7]) if len(parts) > 7 else None,
            "power_limit_w": _to_float(parts[8]) if len(parts) > 8 else None,
            "fan_pct": _to_float(parts[9]) if len(parts) > 9 else None,
        })
    if not gpus:
        return empty
    # which processes are using the GPU (compute apps only, e.g. llama-server)
    apps = []
    out2 = run([exe, "--query-compute-apps=pid,process_name,used_memory",
                "--format=csv,noheader,nounits"], timeout=6)
    for line in out2.splitlines():
        parts = [p.strip() for p in line.split(",")]
        if len(parts) >= 3:
            used = _to_float(parts[2])
            name = os.path.basename(parts[1])
            if used is None or "Insufficient" in name:
                continue
            apps.append({"pid": parts[0], "name": name, "used_mb": used})
    for g in gpus:
        g["apps"] = apps
    return {"available": True, "vendor": "NVIDIA", "gpus": gpus, "error": None}


# --------------------------------------------------------------------------
# processes
# --------------------------------------------------------------------------
def _listen_map_psutil():
    """pid -> set(ports) using psutil."""
    result: dict = {}

    def add(conn):
        try:
            if getattr(conn, "status", None) == psutil.CONN_LISTEN and conn.laddr:
                result.setdefault(conn.pid, set()).add(conn.laddr.port)
        except Exception:
            pass

    try:
        for c in psutil.net_connections(kind="tcp"):
            add(c)
        return result
    except Exception:
        return _listen_map_os()


def _listen_map_os():
    result: dict = {}
    if IS_WIN:
        out = run(["netstat", "-ano", "-p", "TCP"], timeout=8)
        for line in out.splitlines():
            m = re.match(r"\s*TCP\s+\S+:(\d+)\s+\S+\s+LISTENING\s+(\d+)\s*$", line)
            if m:
                result.setdefault(int(m.group(2)), set()).add(int(m.group(1)))
        return result
    lsof = shutil.which("lsof")
    if lsof:
        out = run([lsof, "-nP", "-iTCP", "-sTCP:LISTEN", "-Fpcn"], timeout=8)
        pid, name = None, None
        for line in out.splitlines():
            if line.startswith("p"):
                pid = int(line[1:]) if line[1:].isdigit() else None
                name = None
            elif line.startswith("n"):
                name = line[1:]
            elif line.startswith("T") and pid and name:
                m = re.search(r":(\d+)$", name)
                if m:
                    result.setdefault(pid, set()).add(int(m.group(1)))
        return result
    ss = shutil.which("ss")
    if ss:
        out = run([ss, "-ltnpH"], timeout=8)
        for line in out.splitlines():
            m = re.search(r":(\d+)\s.*pid=(\d+)", line)
            if m:
                result.setdefault(int(m.group(2)), set()).add(int(m.group(1)))
        return result
    return result


def _listening_ports_map():
    def build():
        # netstat / lsof / ss are cheap; psutil.net_connections() can take
        # several seconds on Windows, so it is deliberately not used here.
        if psutil is not None and not IS_WIN:
            try:
                return _listen_map_psutil()
            except Exception:
                pass
        return _listen_map_os()
    return cached("listen_map", 2.0, build)


def _is_llama_name(name):
    n = (name or "").lower()
    return "llama-server" in n or "llama_server" in n


def _win_cmdlines():
    ps = ("Get-CimInstance Win32_Process -Filter \"Name='llama-server.exe'\" "
          "| Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress")
    out = run(["powershell", "-NoProfile", "-Command", ps], timeout=10).strip()
    if not out:
        return {}
    try:
        data = json.loads(out)
    except Exception:
        return {}
    if isinstance(data, dict):
        data = [data]
    return {int(d["ProcessId"]): (d.get("CommandLine") or "") for d in data
            if d.get("ProcessId")}


def _llama_processes_psutil():
    lmap = _listening_ports_map()
    procs = []
    for p in psutil.process_iter(["pid", "name"]):
        try:
            name = p.info.get("name") or ""
            if not _is_llama_name(name):
                continue
            cmd = p.cmdline() or []
            ports = set(lmap.get(p.pid, ()))
            mem = 0
            try:
                mem = p.memory_info().rss // 1048576
            except Exception:
                pass
            cpu = None
            try:
                cpu = round(p.cpu_percent(interval=None), 1)
            except Exception:
                pass
            procs.append({"pid": p.pid, "name": name, "cmdline": cmd,
                          "cmdline_str": " ".join(cmd), "ports": sorted(ports),
                          "mem_mb": mem, "cpu_pct": cpu})
        except Exception:
            continue
    return procs


def _llama_processes_os():
    procs = []
    lmap = _listening_ports_map()
    if IS_WIN:
        out = run(["tasklist", "/FI", "IMAGENAME eq llama-server.exe", "/FO", "CSV", "/NH"], timeout=8)
        pids = {}
        for line in out.splitlines():
            parts = [x.strip('"') for x in line.split('","')]
            if len(parts) >= 2 and _is_llama_name(parts[0]):
                try:
                    pids[int(parts[1])] = int(parts[-1].replace(",", "").replace(" K", "")) // 1024
                except Exception:
                    continue
        cmds = cached("win_cmdlines", 20.0, _win_cmdlines) if pids else {}
        for pid, mem in pids.items():
            cmd_str = cmds.get(pid, "")
            procs.append({"pid": pid, "name": "llama-server.exe", "cmdline": cmd_str.split(),
                          "cmdline_str": cmd_str, "ports": sorted(lmap.get(pid, ())),
                          "mem_mb": mem, "cpu_pct": None})
        return procs
    # POSIX without psutil
    out = run(["ps", "-eo", "pid,pcpu,rss,args"], timeout=6)
    for line in out.splitlines():
        if "llama-server" not in line and "llama_server" not in line:
            continue
        parts = line.strip().split(None, 3)
        if len(parts) < 4:
            continue
        try:
            pid, cpu, rss = int(parts[0]), float(parts[1]), int(parts[2])
        except ValueError:
            continue
        cmd_str = parts[3]
        procs.append({"pid": pid, "name": "llama-server", "cmdline": cmd_str.split(),
                      "cmdline_str": cmd_str, "ports": sorted(lmap.get(pid, ())),
                      "mem_mb": rss // 1024, "cpu_pct": round(cpu, 1)})
    return procs


def llama_processes():
    def build():
        # On Windows psutil.process_iter walks every process via OpenProcess,
        # which costs ~1.8 s there; tasklist + netstat is ~0.25 s in total.
        if IS_WIN or psutil is None:
            return _llama_processes_os()
        return _llama_processes_psutil()
    return cached("llama_procs", 4.0, build)


def parse_flags(cmdline):
    """Pull the flags we care about from a llama-server command line."""
    if isinstance(cmdline, str):
        tokens = cmdline.split()
    else:
        tokens = list(cmdline or [])
    out = {}
    aliases = {
        "--ctx-size": "ctx", "-c": "ctx", "--cache-type-k": "cache_k", "-ctk": "cache_k",
        "--cache-type-v": "cache_v", "-ctv": "cache_v", "--n-cpu-moe": "n_cpu_moe",
        "-ncmoe": "n_cpu_moe", "--threads": "threads", "-t": "threads",
        "--mmproj": "mmproj", "--model": "model", "-m": "model",
        "--parallel": "parallel", "-np": "parallel", "--port": "port",
        "--models-preset": "preset", "--n-gpu-layers": "n_gpu_layers", "-ngl": "n_gpu_layers",
        "--flash-attn": "flash_attn", "-fa": "flash_attn", "--metrics": "metrics",
        "--spec-type": "spec_type", "--host": "host",
    }
    flags_without_value = {"--metrics", "metrics", "--flash-attn", "-fa", "fa", "--slots", "--jinja"}
    i = 0
    while i < len(tokens):
        tok = tokens[i]
        key, val = tok, None
        if tok.startswith("--") and "=" in tok:
            key, val = tok.split("=", 1)
        if key in aliases:
            name = aliases[key]
            if val is None and i + 1 < len(tokens) and not tokens[i + 1].startswith("-"):
                val = tokens[i + 1]
                i += 1
            out[name] = val if val is not None else True
        elif key in flags_without_value:
            out[key.lstrip("-")] = val if val is not None else True
        i += 1
    return out


def top_processes(limit=8, exclude_names=("llama-server", "llama_server")):
    def build():
        items = []
        if IS_WIN:
            out = run(["tasklist", "/FO", "CSV", "/NH"], timeout=8)
            for line in out.splitlines():
                parts = [x.strip('"') for x in line.split('","')]
                if len(parts) >= 5 and not _is_llama_name(parts[0]):
                    try:
                        items.append({"pid": int(parts[1]), "name": parts[0],
                                      "ram_mb": int(parts[-1].replace(",", "").replace(" K", "")) // 1024,
                                      "cpu_pct": None})
                    except Exception:
                        continue
            items.sort(key=lambda x: x["ram_mb"], reverse=True)
            return items[:limit]
        if psutil is not None:
            try:
                for p in psutil.process_iter(["pid", "name", "memory_info", "cpu_percent"]):
                    try:
                        name = p.info.get("name") or ""
                        if _is_llama_name(name):
                            continue
                        mem = p.info.get("memory_info")
                        if not mem:
                            continue
                        items.append({"pid": p.pid, "name": name,
                                      "ram_mb": mem.rss // 1048576,
                                      "cpu_pct": round(p.info.get("cpu_percent") or 0.0, 1)})
                    except Exception:
                        continue
            except Exception:
                items = []
        else:
            out = run(["ps", "-eo", "pid,pcpu,rss,comm"], timeout=6)
            for line in out.splitlines()[1:]:
                parts = line.strip().split(None, 3)
                if len(parts) < 4:
                    continue
                try:
                    name = os.path.basename(parts[3])
                    if _is_llama_name(name):
                        continue
                    items.append({"pid": int(parts[0]), "name": name,
                                  "ram_mb": int(parts[2]) // 1024, "cpu_pct": float(parts[1])})
                except Exception:
                    continue
        items.sort(key=lambda x: x["ram_mb"], reverse=True)
        return items[:limit]
    return cached("top_procs", 6.0, build)


# --------------------------------------------------------------------------
# llama.cpp server discovery
# --------------------------------------------------------------------------
def _props_from_port(port):
    return http_get_json(f"http://127.0.0.1:{port}/props", timeout=2.0)


def discover(root_url):
    """Find the llama.cpp router/single server and its loaded worker model."""
    root_url = root_url.rstrip("/")
    root_port = None
    m = re.search(r":(\d+)(?:/|$)", root_url)
    if m:
        root_port = int(m.group(1))
    models_resp = http_get_json(root_url + "/v1/models", timeout=2.5)
    up = models_resp is not None
    models = []
    if up:
        models = [mm.get("id") for mm in models_resp.get("data", []) if mm.get("id")]
    procs = llama_processes()
    candidates = set()
    if root_port:
        candidates.add(root_port)
    for pr in procs:
        for port in pr.get("ports", []):
            candidates.add(port)
    def _worker(port, props):
        mp = props.get("model_path") or ""
        ctx = (props.get("default_generation_settings") or {}).get("n_ctx") or 0
        if not (mp and mp.lower() != "none" and ctx):
            return None
        return {
            "port": port,
            "base_url": f"http://127.0.0.1:{port}",
            "name": os.path.basename(mp).replace(".gguf", ""),
            "path": mp,
            "alias": props.get("model_alias") or "",
            "ctx": int(ctx),
            "slots_total": props.get("total_slots"),
            "modalities": props.get("modalities"),
            "ftype": props.get("model_ftype"),
            "build": props.get("build_info"),
            "is_sleeping": props.get("is_sleeping", False),
            "has_metrics": bool(props.get("endpoint_metrics")),
            "has_slots": bool(props.get("endpoint_slots", True)),
            "endpoints": {"slots": props.get("endpoint_slots"), "metrics": props.get("endpoint_metrics")},
        }

    # If the target server is a plain single-model server, its own /props
    # describes the loaded model: never borrow a worker from another router
    # that happens to run on the same machine. Only router targets (whose
    # /props has model_path "none") need the child worker found by port.
    root_props = _props_from_port(root_port) if root_port else None
    workers = []
    if root_props:
        w = _worker(root_port, root_props)
        if w:
            workers.append(w)
    if not workers:
        for port in sorted(candidates):
            if port == root_port:
                continue
            props = _props_from_port(port)
            if props:
                w = _worker(port, props)
                if w:
                    workers.append(w)
    worker = workers[0] if workers else None
    # Router mode only when the *target* process itself has --models-preset.
    is_router = False
    router_ini = None
    for pr in procs:
        if root_port and root_port not in (pr.get("ports") or []):
            continue
        flags = parse_flags(pr.get("cmdline") or [])
        if flags.get("preset"):
            is_router = True
            router_ini = flags["preset"]
            break
    return {
        "root_url": root_url, "root_port": root_port, "up": up, "models": models,
        "worker": worker, "is_router": is_router, "router_ini": router_ini,
        "processes": procs, "props_root": root_props,
    }


def worker_slots(worker):
    if not worker:
        return None
    return http_get_json(worker["base_url"] + "/slots", timeout=2.0)


def live_from_slots(slots):
    """Summarise llama.cpp /slots into busy state and counters."""
    if not isinstance(slots, list):
        return None
    decoded = 0
    prompt_processed = 0
    prompt_cached = 0
    processing = 0
    total_prompt = 0
    slot_count = 0
    task_id = None
    for s in slots:
        if not isinstance(s, dict):
            continue
        slot_count += 1
        if s.get("is_processing"):
            processing += 1
            if task_id is None and s.get("id_task") is not None:
                task_id = s.get("id_task")
        total_prompt += int(s.get("n_prompt_tokens") or 0)
        prompt_processed += int(s.get("n_prompt_tokens_processed") or 0)
        prompt_cached += int(s.get("n_prompt_tokens_cache") or 0)
        nt = s.get("next_token")
        if isinstance(nt, list) and nt:
            decoded += int(nt[0].get("n_decoded") or 0)
    state = "idle"
    if processing:
        state = "processing"
    return {"decoded": decoded, "prompt_processed": prompt_processed,
            "prompt_total": total_prompt, "prompt_cached": prompt_cached,
            "task_id": task_id, "processing": processing,
            "total_slots": slot_count, "state": state}


# --------------------------------------------------------------------------
# GGUF metadata + tensor layout (for VRAM estimates and model details)
# --------------------------------------------------------------------------
_GGUF_SCALAR_SIZE = {0: 1, 1: 1, 2: 2, 3: 2, 4: 4, 5: 4, 6: 4, 7: 1, 10: 8, 11: 8, 12: 8}
_GGUF_SCALAR_FMT = {0: "<B", 1: "<b", 2: "<H", 3: "<h", 4: "<I", 5: "<i", 6: "<f",
                    7: "<?", 10: "<Q", 11: "<q", 12: "<d"}
_FILE_TYPES = {
    0: "F32", 1: "F16", 2: "Q4_0", 3: "Q4_1", 7: "Q8_0", 8: "Q5_0", 9: "Q5_1",
    10: "Q2_K", 11: "Q3_K_S", 12: "Q3_K_M", 13: "Q3_K_L", 14: "Q4_K_S", 15: "Q4_K_M",
    16: "Q5_K_S", 17: "Q5_K_M", 18: "Q6_K", 19: "IQ2_XXS", 20: "IQ2_XS", 21: "Q2_K_S",
    22: "IQ3_XS", 23: "IQ3_XXS", 24: "IQ1_S", 25: "IQ4_NL", 26: "IQ3_S", 27: "IQ3_M",
    28: "IQ2_S", 29: "IQ2_M", 30: "IQ4_XS", 31: "IQ1_M", 32: "BF16", 36: "TQ1_0", 37: "TQ2_0",
}
KV_TYPE_BYTES = {
    "f32": 4.0, "f16": 2.0, "bf16": 2.0, "q8_0": 34 / 32, "q4_0": 18 / 32,
    "q4_1": 20 / 32, "q5_0": 22 / 32, "q5_1": 24 / 32, "iq4_nl": 20 / 32,
}


def _read_gguf_value(f, t, keep=True):
    if t == 8:
        n = struct.unpack("<Q", f.read(8))[0]
        if not keep:
            f.seek(n, 1)
            return None
        return f.read(n).decode("utf-8", "replace")
    if t == 9:
        et, cnt = struct.unpack("<IQ", f.read(12))
        if et in _GGUF_SCALAR_SIZE:
            if keep and et in _GGUF_SCALAR_FMT and cnt <= 4096:
                fmt = _GGUF_SCALAR_FMT[et]
                sz = struct.calcsize(fmt)
                raw = f.read(cnt * sz)
                return [struct.unpack_from(fmt, raw, i * sz)[0] for i in range(cnt)]
            f.seek(cnt * _GGUF_SCALAR_SIZE[et], 1)
            return None
        if et == 8:
            if keep and cnt <= 64:
                out = []
                for _ in range(cnt):
                    n = struct.unpack("<Q", f.read(8))[0]
                    out.append(f.read(n).decode("utf-8", "replace"))
                return out
            for _ in range(cnt):
                n = struct.unpack("<Q", f.read(8))[0]
                f.seek(n, 1)
            return None
        raise ValueError(f"unsupported gguf array type {et}")
    fmt = _GGUF_SCALAR_FMT.get(t)
    if fmt is None:
        raise ValueError(f"unsupported gguf type {t}")
    val = struct.unpack(fmt, f.read(struct.calcsize(fmt)))[0]
    return val if keep else None


def gguf_info(path):
    """Parse GGUF header, metadata and tensor directory. Cached per file."""
    if not path:
        return None
    try:
        st = os.stat(path)
    except OSError:
        return None
    key = f"gguf:{path}:{st.st_size}:{st.st_mtime_ns}"
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
    if hit:
        return hit[1]
    try:
        result = _parse_gguf(path, st.st_size)
    except Exception as e:  # corrupt or unexpected format: do not break the app
        result = {"parsed": False, "error": str(e), "path": path, "file_size_gb": round(st.st_size / 1e9, 2)}
    with _CACHE_LOCK:
        _CACHE[key] = (time.time(), result)
    return result


def _parse_gguf(path, file_size):
    meta = {}
    with open(path, "rb") as f:
        magic = f.read(4)
        if magic != b"GGUF":
            raise ValueError("not a GGUF file")
        version, tensor_count, kv_count = struct.unpack("<IQQ", f.read(20))
        for _ in range(kv_count):
            klen = struct.unpack("<Q", f.read(8))[0]
            key = f.read(klen).decode("utf-8", "replace")
            vtype = struct.unpack("<I", f.read(4))[0]
            interesting = (key.startswith("general.") or key.startswith("qwen") or key.startswith("llama")
                           or key.startswith("gemma") or key.startswith("deepseek") or key.startswith("mistral")
                           or key.startswith("phi") or key.startswith("gpt") or key.startswith("granite")
                           or key.startswith("mamba") or key.startswith("glm") or key.startswith("internlm"))
            keep = True  # arrays of strings (tokenizer) are skipped by _read_gguf_value itself
            val = _read_gguf_value(f, vtype, keep=keep and interesting)
            if interesting and val is not None:
                meta[key] = val
        tensors = []
        names = []
        for _ in range(tensor_count):
            nlen = struct.unpack("<Q", f.read(8))[0]
            name = f.read(nlen).decode("utf-8", "replace")
            ndims = struct.unpack("<I", f.read(4))[0]
            f.seek(ndims * 8, 1)
            ggml_type = struct.unpack("<I", f.read(4))[0]
            offset = struct.unpack("<Q", f.read(8))[0]
            tensors.append((name, offset))
        alignment = int(meta.get("general.alignment") or 32)
        data_start = (f.tell() + alignment - 1) // alignment * alignment
    data_size = max(0, file_size - data_start)
    tensors.sort(key=lambda x: x[1])
    layer_expert = {}
    expert_rx = re.compile(r"^blk\.(\d+)\.ffn_.*_exps\.")
    kv_rx = re.compile(r"^blk\.(\d+)\.attn_(?:k|qkv)\.weight$")
    ssm_rx = re.compile(r"^blk\.(\d+)\.ssm_out\.weight$")
    kv_layers, ssm_layers, ple_bytes = set(), set(), 0
    total_data = 0
    for i, (name, off) in enumerate(tensors):
        end = tensors[i + 1][1] if i + 1 < len(tensors) else data_size
        size = max(0, end - off)
        total_data += size
        m = expert_rx.match(name)
        if m:
            layer_expert[int(m.group(1))] = layer_expert.get(int(m.group(1)), 0) + size
        m = kv_rx.match(name)
        if m:
            kv_layers.add(int(m.group(1)))
        m = ssm_rx.match(name)
        if m:
            ssm_layers.add(int(m.group(1)))
        if name.startswith("per_layer_") and "embd" in name:
            ple_bytes += size
        if len(names) < 5:
            names.append(name)
    arch = meta.get("general.architecture") or ""
    prefix = arch + "." if arch else ""
    def mval(name, default=None):
        return meta.get(prefix + name, meta.get(name, default))
    block_count = int(mval("block_count", 0) or 0)
    kv_heads = mval("attention.head_count_kv", 0)
    if isinstance(kv_heads, list):
        kv_heads = max(kv_heads) if kv_heads else 0
    head_count = mval("attention.head_count", 0)
    if isinstance(head_count, list):
        head_count = max(head_count) if head_count else 0
    key_len = mval("attention.key_length") or (int(mval("embedding_length", 0) or 0) // max(1, int(head_count or 1)))
    value_len = mval("attention.value_length") or key_len
    ftype = meta.get("general.file_type")
    file_type_label = _FILE_TYPES.get(int(ftype)) if ftype is not None else None
    layer_bytes = [layer_expert.get(i, 0) for i in range(block_count)] if block_count else []
    expert_total = sum(layer_bytes)
    non_expert_total = max(0, total_data - expert_total)
    # Tensor overrides in recent llama.cpp keep the huge per-layer embedding
    # tables in system RAM; they never occupy VRAM on the GPU.
    gpu_nonexpert = max(0, non_expert_total - ple_bytes)
    return {
        "parsed": True,
        "path": path,
        "name": meta.get("general.name") or os.path.basename(path).replace(".gguf", ""),
        "arch": arch,
        "file_size_gb": round(total_data / 1e9, 2),
        "quant": file_type_label,
        "block_count": block_count,
        "embedding_length": mval("embedding_length"),
        "head_count": head_count,
        "head_count_kv": kv_heads,
        "key_length": key_len,
        "value_length": value_len,
        "expert_count": mval("expert_count"),
        "expert_used_count": mval("expert_used_count"),
        "native_context": mval("context_length"),
        "tensor_count": tensor_count,
        "gguf_version": version,
        "first_tensors": names,
        "layer_expert_bytes": layer_bytes,
        "expert_bytes_total": expert_total,
        "non_expert_bytes": non_expert_total,
        "ple_bytes": ple_bytes,
        "gpu_nonexpert_bytes": gpu_nonexpert,
        "kv_layer_count": len(kv_layers) if kv_layers else block_count,
        "ssm_layer_count": len(ssm_layers),
        "is_moe": bool(expert_total > 0),
    }


def kv_bytes_per_token(meta, kv_type="q8_0"):
    if not meta or not meta.get("parsed"):
        return None
    bc = int(meta.get("block_count") or 0)
    kvh = int(meta.get("head_count_kv") or 0)
    kl = int(meta.get("key_length") or 0)
    vl = int(meta.get("value_length") or 0)
    if not (bc and kvh and kl and vl):
        return None
    # Hybrid models (e.g. Qwen4's 30 SSM + 10 full-attention layers) only keep
    # a KV cache for the full-attention layers.
    kv_layers = int(meta.get("kv_layer_count") or bc)
    elems = kv_layers * kvh * (kl + vl)
    factor = KV_TYPE_BYTES.get(str(kv_type).lower(), KV_TYPE_BYTES["q8_0"])
    return elems * factor


def estimate_kv_bytes(meta, ctx, kv_type="q8_0"):
    per = kv_bytes_per_token(meta, kv_type)
    if per is None:
        return None
    return per * int(ctx)


def file_size_bytes(path):
    try:
        return os.path.getsize(path)
    except OSError:
        return 0


def power_plan():
    """Active Windows power plan name (None elsewhere)."""
    if not IS_WIN:
        return None
    def build():
        out = run(["powercfg", "/getactivescheme"], timeout=6).strip()
        m = re.search(r"\(([^)]+)\)", out)
        return m.group(1) if m else None
    return cached("power_plan", 120.0, build)
