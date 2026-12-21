#!/usr/bin/env python3
"""Token Monitor: a local control centre for llama.cpp.

One process, no dependencies beyond the Python standard library. Serves an
installable single-page PWA on http://127.0.0.1:8090 and keeps a background
sampler thread that polls the llama.cpp server every second.

Usage:
    python token_monitor.py                 # watch http://127.0.0.1:8080
    python token_monitor.py --url http://127.0.0.1:8081 --port 8090
"""
from __future__ import annotations

import argparse
import ipaddress
import json
import mimetypes
import os
import re
import shlex
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import webbrowser
from collections import deque
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

APP_DIR = Path(__file__).resolve().parent
if str(APP_DIR) not in sys.path:
    sys.path.insert(0, str(APP_DIR))

import advisor  # noqa: E402
import collectors as c  # noqa: E402
import insight  # noqa: E402
import launcher  # noqa: E402
import setup as setup_mod  # noqa: E402
import webapp  # noqa: E402

APP_NAME = "Token Monitor"
APP_VERSION = "1.3.1"
STATIC_DIR = APP_DIR / "static"
IS_WIN = os.name == "nt"
IS_MAC = sys.platform == "darwin"
DEFAULT_URL = "http://127.0.0.1:8080"
DEFAULT_PORT = 8090
HISTORY_MAX = 300  # ~5 minutes at one sample per second


def _ts_label():
    return time.strftime("%H:%M:%S")


def host_allowed(host_header, bind_host="127.0.0.1", allow_lan=False):
    """DNS-rebinding guard: accept only loopback hosts, or private IPs / .local names on LAN mode."""
    raw = (host_header or "").strip()
    if raw.startswith("["):
        host = raw[1:].split("]", 1)[0].lower()
    else:
        host = raw.split(":", 1)[0].lower()
    if host in ("127.0.0.1", "localhost", "::1", ""):
        return True
    if not allow_lan:
        return False
    if host in ("0.0.0.0", "::", (bind_host or "").lower().strip("[]")):
        return True
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        return host.endswith(".local")
    return ip.is_loopback or ip.is_private


def _is_loopback(addr):
    try:
        return ipaddress.ip_address(str(addr)).is_loopback
    except ValueError:
        return False


def _state_dir():
    if IS_WIN and os.environ.get("LOCALAPPDATA"):
        return Path(os.environ["LOCALAPPDATA"]) / "token-monitor"
    return Path(os.environ.get("XDG_STATE_HOME") or (Path.home() / ".local" / "state")) / "token-monitor"


TESTS_FILE = "speed-tests.json"


def _load_speed_tests():
    try:
        data = json.loads((_state_dir() / TESTS_FILE).read_text(encoding="utf-8"))
        return [t for t in data if isinstance(t, dict)][-40:]
    except Exception:
        return []


def _save_speed_tests(tests):
    try:
        d = _state_dir()
        d.mkdir(parents=True, exist_ok=True)
        p = d / TESTS_FILE
        tmp = p.with_suffix(".tmp")
        tmp.write_text(json.dumps(list(tests)[-40:], ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, p)
    except Exception:
        pass


def _pid_alive(pid):
    try:
        if c.psutil is not None:
            return c.psutil.pid_exists(int(pid))
    except Exception:
        pass
    if IS_WIN:
        out = c.run(["tasklist", "/FI", f"PID eq {int(pid)}", "/FO", "CSV", "/NH"], timeout=5)
        return str(pid) in out
    try:
        os.kill(int(pid), 0)
        return True
    except Exception:
        return False


def _kill_pid(pid):
    pid = int(pid)
    if IS_WIN:
        subprocess.run(["taskkill", "/PID", str(pid), "/T", "/F"], capture_output=True,
                       timeout=15, creationflags=c._NO_WINDOW)
    else:
        try:
            os.kill(pid, 15)
        except ProcessLookupError:
            return
        time.sleep(0.5)
        try:
            os.kill(pid, 9)
        except Exception:
            pass


def _open_path(path):
    if IS_WIN:
        os.startfile(path)  # noqa: S606
    elif IS_MAC:
        subprocess.Popen(["open", path])
    else:
        subprocess.Popen(["xdg-open", path])


class Monitor:
    def __init__(self, root_url=DEFAULT_URL, router_ini=None, extra_model_dirs=None, bind_host="127.0.0.1",
                 lan_actions=False, token=None):
        self.root_url = root_url.rstrip("/")
        self.router_ini_override = router_ini
        self.token_digest = webapp.token_digest(token) if token else ""
        self.sessions = webapp.SessionStore()
        self.extra_model_dirs = list(extra_model_dirs or [])
        self.bind_host = bind_host
        self.allow_lan = bind_host not in ("127.0.0.1", "localhost", "::1")
        self.lan_actions = bool(lan_actions)
        self.action_lock = threading.Lock()
        self.cpu = c.CpuSampler()
        self.history = deque(maxlen=HISTORY_MAX)
        self.tests = deque(_load_speed_tests(), maxlen=40)
        self.last = None
        self.snapshot_time = 0.0
        self._snap_lock = threading.Lock()
        self._sample_lock = threading.Lock()
        self._status_lock = threading.Lock()
        self._status_bytes = None
        self._first_sample = threading.Event()
        self._stop = threading.Event()
        self._prev_live = None
        self._prev_live_t = None
        self.totals = {"requests": 0, "prompt": 0, "cached": 0, "decoded": 0,
                       "decode_seconds": 0.0, "best_tok_s": 0.0, "started": time.time()}
        self._tot_task = None
        self.live = {"tok_s": 0.0, "prompt_tok_s": 0.0, "state": "idle", "decoded": 0,
                     "prompt_processed": 0, "prompt_total": 0, "prompt_cached": 0,
                     "processing": 0, "total_slots": 0}
        self.restart_note = None
        self.launched = None
        self._thread = threading.Thread(target=self._loop, name="token-monitor-sampler", daemon=True)
        self._thread.start()

    # ------------------------------------------------------------------
    # sampler
    # ------------------------------------------------------------------
    def _loop(self):
        while not self._stop.is_set():
            t0 = time.time()
            try:
                with self._sample_lock:
                    snap = self._sample()
                with self._snap_lock:
                    self.last = snap
                    self.snapshot_time = time.time()
                self._first_sample.set()
            except Exception as e:  # keep the loop alive no matter what
                with self._snap_lock:
                    if self.last is None:
                        self.last = {"app": {"name": APP_NAME, "version": APP_VERSION}, "ts": time.time(),
                                     "up": False, "error": str(e), "models": [], "history": [],
                                     "advisor": {"score": 0, "label": "Unavailable", "recommendations": [],
                                                 "presets": []}}
                self._first_sample.set()
            elapsed = time.time() - t0
            self._stop.wait(max(0.25, 1.0 - elapsed))

    def _sample(self):
        now = time.time()
        disco = c.discover(self.root_url)
        worker = disco.get("worker")
        gpu = c.gpu_stats()
        sysinfo = c.system_info()
        ram = c.ram_stats()
        disk = c.disk_stats()
        cpu_pct = self.cpu.pct()
        top = c.top_processes(8)
        pp = c.power_plan()

        flags = {}
        if worker:
            for pr in disco.get("processes", []):
                if worker["port"] in pr.get("ports", []):
                    flags = c.parse_flags(pr.get("cmdline") or pr.get("cmdline_str") or "")
                    break

        ini = self.router_ini_override or disco.get("router_ini")
        if ini and not os.path.isfile(ini):
            ini = None
        alias = (worker or {}).get("alias") or None
        preset = advisor.get_preset(ini, alias) if (ini and alias) else {}

        # --- live slots / throughput ---
        slots_raw = c.worker_slots(worker) if worker else None
        raw = c.live_from_slots(slots_raw)
        tok_s, prompt_s, state = 0.0, 0.0, "idle"
        if raw:
            prev, prev_t = self._prev_live, self._prev_live_t
            dt = (now - prev_t) if prev_t else 0.0
            dec_delta = 0
            prompt_delta = 0
            if prev and dt and dt > 0.05:
                dec_delta = raw["decoded"] - prev["decoded"]
                prompt_delta = raw["prompt_processed"] - prev["prompt_processed"]
                if dec_delta < 0:  # new task started
                    dec_delta = 0
                if prompt_delta < 0:
                    prompt_delta = 0
                tok_s = dec_delta / dt
                prompt_s = prompt_delta / dt
            if raw["processing"]:
                in_prompt = raw["prompt_processed"] < raw["prompt_total"]
                if prompt_delta > 0 and in_prompt:
                    state = "processing"
                elif dec_delta > 0:
                    state = "generating"
                elif prompt_delta > 0 or (in_prompt and raw["prompt_processed"] > 0):
                    state = "processing"
                elif raw["decoded"] > 0 and not in_prompt:
                    state = "generating"
                elif raw["decoded"] > 0 and prev is None:
                    state = "processing" if in_prompt else "generating"
                else:
                    state = "processing" if prompt_delta > 0 else "busy"
            self._prev_live = raw
            self._prev_live_t = now
            task = raw.get("task_id")
            if task is not None and task != self._tot_task:
                self.totals["requests"] += 1
                self.totals["prompt"] += raw["prompt_total"]
                self.totals["cached"] += raw["prompt_cached"]
                self._tot_task = task
            if dec_delta > 0 and dt > 0:
                self.totals["decoded"] += dec_delta
                self.totals["decode_seconds"] += dt
                if tok_s > self.totals["best_tok_s"]:
                    self.totals["best_tok_s"] = round(tok_s, 1)
            self.live = {"tok_s": round(tok_s, 1), "prompt_tok_s": round(prompt_s, 1), "state": state,
                         "decoded": raw["decoded"], "prompt_processed": raw["prompt_processed"],
                         "prompt_total": raw["prompt_total"], "prompt_cached": raw["prompt_cached"],
                         "processing": raw["processing"], "total_slots": raw["total_slots"]}
        else:
            self._prev_live = None
            self._prev_live_t = None
            self._tot_task = None
            self.live = {"tok_s": 0.0, "prompt_tok_s": 0.0,
                         "state": "idle" if worker is None else "busy", "decoded": 0,
                         "prompt_processed": 0, "prompt_total": 0, "prompt_cached": 0,
                         "processing": 0, "total_slots": 0}

        adv = advisor.analyze({
            "gpu": gpu, "system": sysinfo, "ram": ram, "disk": disk, "worker": worker,
            "worker_flags": flags, "preset": preset, "router_ini": ini, "alias": alias,
            "models": disco.get("models"), "up": disco.get("up"), "top_processes": top,
            "power_plan": pp,
        })

        g0 = gpu["gpus"][0] if gpu.get("available") and gpu.get("gpus") else None
        self.history.append({
            "t": int(now), "tok": round(tok_s, 1), "prompt": round(prompt_s, 1),
            "state": state,
            "vram_used": g0["mem_used_mb"] if g0 else None,
            "vram_total": g0["mem_total_mb"] if g0 else None,
            "gpu_util": g0["util_pct"] if g0 else None,
            "temp": g0["temp_c"] if g0 else None,
            "cpu": cpu_pct, "ram": ram.get("used_pct"),
        })

        if self.launched and not _pid_alive(self.launched["pid"]):
            self.launched["running"] = False
        elif self.launched:
            self.launched["running"] = True

        binary = c.cached("llama_bin", 30.0, launcher.find_llama_server)
        snap = {
            "app": {"name": APP_NAME, "version": APP_VERSION},
            "ts": now,
            "uptime_s": int(time.time() - _PROCESS_START),
            "up": disco["up"],
            "root_url": self.root_url,
            "models": disco["models"],
            "is_router": disco.get("is_router"),
            "worker": worker,
            "worker_flags": flags,
            "live": self.live,
            "totals": {
                "requests": self.totals["requests"], "prompt": self.totals["prompt"],
                "cached": self.totals["cached"], "decoded": self.totals["decoded"],
                "best_tok_s": self.totals["best_tok_s"],
                "avg_tok_s": round(self.totals["decoded"] / self.totals["decode_seconds"], 1) if self.totals["decode_seconds"] else 0.0,
                "uptime_s": int(now - self.totals["started"]),
            },
            "history": list(self.history),
            "gpu": gpu,
            "system": sysinfo,
            "ram": ram,
            "disk": disk,
            "cpu_pct": cpu_pct,
            "llama_processes": [{k: v for k, v in p.items() if k != "cmdline"} for p in disco.get("processes", [])],
            "top_processes": top,
            "power_plan": pp,
            "router_ini": ini,
            "alias": alias,
            "preset": preset,
            "advisor": adv,
            "last_tests": list(self.tests),
            "restart_note": self.restart_note,
            "launcher": {"binary": binary, "launched": self.launched},
        }
        snap["health"] = insight.health(snap)
        return snap

    def snapshot(self, timeout=8.0):
        if not self._first_sample.wait(timeout):
            return {"app": {"name": APP_NAME, "version": APP_VERSION}, "ts": time.time(),
                    "up": False, "models": [], "history": [],
                    "error": "sampler is still starting"}
        with self._snap_lock:
            return self.last

    def _refresh_now(self):
        """Force a fresh sample (after an action changed the world)."""
        with self._sample_lock:
            c.clear_cache()
            self._prev_live = None
            self._prev_live_t = None
            try:
                snap = self._sample()
                with self._snap_lock:
                    self.last = snap
                    self.snapshot_time = time.time()
            except Exception:
                pass

    def _acquire(self):
        return self.action_lock.acquire(blocking=False)

    def _release(self):
        try:
            self.action_lock.release()
        except RuntimeError:
            pass

    # ------------------------------------------------------------------
    # actions
    # ------------------------------------------------------------------
    def _model_for_request(self, wanted=None):
        snap = self.snapshot()
        models = snap.get("models") or []
        if wanted and wanted in models:
            return wanted
        alias = snap.get("alias")
        if alias and alias in models:
            return alias
        return models[0] if models else (wanted or "default")

    def speed_test(self, tokens=160, model=None):
        tokens = max(8, min(int(tokens), 2048))
        snap = self.snapshot()
        if not snap.get("up"):
            raise RuntimeError("llama.cpp server is not answering")
        worker = snap.get("worker")
        chosen = model or self._model_for_request()
        cold = not (worker and worker.get("alias") == chosen)
        payload = {
            "model": chosen,
            "messages": [{"role": "user",
                          "content": "List five short, practical tips for keeping a computer fast. One line each."}],
            "max_tokens": tokens, "stream": False,
        }
        t0 = time.time()
        r = c.http_post_json(self.root_url + "/v1/chat/completions", payload, timeout=600)
        dt = max(0.001, time.time() - t0)
        usage = r.get("usage") or {}
        comp = int(usage.get("completion_tokens") or 0)
        answer = ((r.get("choices") or [{}])[0].get("message") or {}).get("content") or ""
        timings = r.get("timings") or {}
        result = {
            "time": _ts_label(), "ts": time.time(), "model": chosen, "tok_s": round(comp / dt, 1),
            "completion": comp, "prompt": usage.get("prompt_tokens"), "seconds": round(dt, 1),
            "cold": cold, "answer": answer[:400],
            "prompt_tok_s": round(float(timings["prompt_per_second"]), 1) if timings.get("prompt_per_second") else None,
        }
        self.tests.append(result)
        _save_speed_tests(self.tests)
        return result

    def receipt(self, index=0, fmt="md"):
        """Shareable receipt for a saved speed test (0 = latest). Returns (body, content_type)."""
        tests = list(self.tests)
        if not tests:
            raise RuntimeError("no speed test yet: run one on the Dashboard first")
        try:
            index = int(index)
        except (TypeError, ValueError):
            raise ValueError("index must be a whole number")
        if index < 0 or index >= len(tests):
            raise ValueError(f"index out of range (0-{len(tests) - 1}, 0 = latest)")
        test = tests[-1 - index]
        snap = self.snapshot()
        if fmt == "svg":
            return insight.receipt_svg(test, snap), "image/svg+xml; charset=utf-8"
        if fmt == "md":
            return insight.receipt_markdown(test, snap), "text/plain; charset=utf-8"
        raise ValueError("format must be md or svg")

    def load_model(self, model):
        if not model:
            raise ValueError("model id required")
        snap = self.snapshot()
        if not snap.get("up"):
            raise RuntimeError("llama.cpp server is not answering")
        payload = {"model": model, "messages": [{"role": "user", "content": "hi"}],
                   "max_tokens": 1, "stream": False}
        t0 = time.time()
        c.http_post_json(self.root_url + "/v1/chat/completions", payload, timeout=900)
        self._refresh_now()
        return {"model": model, "seconds": round(time.time() - t0, 1)}

    def unload_model(self):
        snap = self.snapshot()
        worker = snap.get("worker")
        if not worker:
            return {"killed": [], "message": "no model is loaded"}
        if not snap.get("is_router"):
            raise RuntimeError("this server is a single-model server; stop it from the Launcher instead")
        if worker["port"] == snap.get("root_port"):
            raise RuntimeError("the model is served by the router process itself; restart it from the Launcher or apply a preset instead")
        killed = []
        for pr in snap.get("llama_processes", []):
            if worker["port"] in pr.get("ports", []):
                _kill_pid(pr["pid"])
                killed.append(pr["pid"])
        time.sleep(1.0)
        self._refresh_now()
        return {"killed": killed, "message": "model unloaded; VRAM freed" if killed else "worker process not found"}

    def apply_changes(self, changes, section=None):
        snap = self.snapshot()
        ini = snap.get("router_ini")
        if not ini:
            raise RuntimeError("no router preset file was found; edit the launch flags in the launcher instead")
        alias = section or snap.get("alias") or self._default_preset_section(ini)
        if not alias:
            raise RuntimeError("no model alias found for the router preset")
        clean = self._validate_changes(changes, ini, alias)
        if not clean:
            raise ValueError("no valid changes supplied")
        result = advisor.update_ini(ini, alias, clean)
        self._restart_router(ini)
        self.restart_note = {"at": _ts_label(), "section": alias, "changes": result["changes"],
                             "backup": result["backup"]}
        self._refresh_now()
        return {"ok": True, "section": alias, "changes": result["changes"], "backup": result["backup"],
                "message": "Preset saved. The router is restarting and will reload the model."}

    def _default_preset_section(self, ini):
        secs = advisor.parse_ini(ini)
        for name in secs:
            if name != "*" and str(secs[name].get("load-on-startup", "")).lower() == "true":
                return name
        others = [n for n in secs if n != "*"]
        return others[0] if others else None

    def _validate_changes(self, changes, ini, alias):
        if not isinstance(changes, dict):
            raise ValueError("changes must be an object")
        sections = advisor.parse_ini(ini)
        cur = advisor.get_preset(ini, alias)
        clean = {}
        for k, v in changes.items():
            k = str(k).strip()
            if k not in ("c", "ctk", "ctv", "n-cpu-moe", "t", "np"):
                raise ValueError(f"setting '{k}' cannot be changed from the dashboard")
            if k == "c":
                n = int(v)
                if not (256 <= n <= 8388608):
                    raise ValueError("context out of range")
                clean[k] = n
            elif k in ("ctk", "ctv"):
                kv = str(v).strip().lower()
                if kv not in advisor.KV_CHOICES:
                    raise ValueError(f"unsupported KV cache type '{kv}'")
                clean[k] = kv
            elif k == "n-cpu-moe":
                n = int(v)
                if n < 0 or n > 4096:
                    raise ValueError("n-cpu-moe out of range")
                clean[k] = n
            elif k in ("t", "np"):
                n = int(v)
                if n < 1 or n > 512:
                    raise ValueError(f"{k} out of range")
                clean[k] = n
        # if both ctk and ctv are being changed together keep them aligned
        return clean

    def _restart_router(self, ini):
        snap = self.snapshot()
        router_proc = None
        for pr in snap.get("llama_processes", []):
            cmd = pr.get("cmdline_str") or ""
            if "--models-preset" in cmd:
                router_proc = pr
                break
        if not router_proc:
            raise RuntimeError("could not find the running router process to restart")
        cmd_str = router_proc["cmdline_str"]
        # Stop only this router and its own worker(s). Other llama-server
        # instances on the machine (another router, a standalone server, a
        # test instance) must never be touched.
        pids = [router_proc["pid"]]
        worker_port = (snap.get("worker") or {}).get("port")
        for pr in snap.get("llama_processes", []):
            if pr["pid"] == router_proc["pid"]:
                continue
            if worker_port and int(worker_port) in (pr.get("ports") or []):
                pids.append(pr["pid"])
        try:
            import psutil  # optional: catch direct children even before they listen
            for ch in psutil.Process(router_proc["pid"]).children(recursive=True):
                if ch.pid not in pids:
                    pids.append(ch.pid)
        except Exception:
            pass
        # stop worker first, then the router
        for pid in sorted(pids, key=lambda p: p == router_proc["pid"]):
            if _pid_alive(pid):
                _kill_pid(pid)
        for _ in range(20):
            if not any(_pid_alive(p) for p in pids):
                break
            time.sleep(0.25)
        log_dir = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "token-monitor"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = log_dir / "router-relaunch.log"
        log = open(log_path, "ab")
        try:
            if IS_WIN:
                flags = (getattr(subprocess, "DETACHED_PROCESS", 0)
                         | getattr(subprocess, "CREATE_NEW_PROCESS_GROUP", 0)
                         | getattr(subprocess, "CREATE_NO_WINDOW", 0))
                subprocess.Popen(cmd_str, stdout=log, stderr=subprocess.STDOUT,
                                 stdin=subprocess.DEVNULL, creationflags=flags, close_fds=True)
            else:
                subprocess.Popen(shlex.split(cmd_str), stdout=log, stderr=subprocess.STDOUT,
                                 stdin=subprocess.DEVNULL, start_new_session=True, close_fds=True)
        finally:
            log.close()

    # ------------------------------------------------------------------
    # launcher
    # ------------------------------------------------------------------
    def launcher_scan(self, refresh=False):
        if refresh:
            c.clear_cache()
        res = launcher.scan_models(self.extra_model_dirs)
        binary = launcher.find_llama_server()
        return {"binary": binary, "dirs": res["dirs"], "models": res["models"],
                "truncated": res["truncated"]}

    def launcher_suggest(self, model_path, binary=None):
        if not model_path or not os.path.isfile(model_path):
            raise ValueError("model file not found")
        meta = c.gguf_info(model_path)
        gpu = c.gpu_stats()
        sug = launcher.suggested_defaults(meta, gpu)
        # a matching mmproj (vision projector) usually sits next to the model
        mmproj = None
        folder = os.path.dirname(model_path)
        try:
            cands = [f for f in os.listdir(folder) if "mmproj" in f.lower() and f.lower().endswith(".gguf")]
            if cands:
                cands.sort(key=lambda f: os.path.getsize(os.path.join(folder, f)))
                mmproj = os.path.join(folder, cands[0])
        except OSError:
            pass
        if not mmproj:
            # huggingface caches keep mmproj in the snapshot root, one level above quant folders
            parent = os.path.dirname(folder)
            try:
                for f in os.listdir(parent):
                    if "mmproj" in f.lower() and f.lower().endswith(".gguf"):
                        mmproj = os.path.join(parent, f)
                        break
            except OSError:
                pass
        sug["mmproj"] = mmproj
        sug["model_name"] = meta.get("name") or os.path.basename(model_path)
        sug["meta"] = advisor._public_meta(meta) if meta and meta.get("parsed") else None
        sug["binary"] = binary or launcher.find_llama_server()
        return sug

    def launcher_start(self, payload):
        binary = (payload.get("binary") or "").strip() or (launcher.find_llama_server() or "")
        model = (payload.get("model") or "").strip()
        mmproj = (payload.get("mmproj") or "").strip() or None
        port = int(payload.get("port") or 8080)
        ctx = int(payload.get("ctx") or 32768)
        kv = payload.get("kv") or "q8_0"
        ncm = payload.get("n_cpu_moe")
        ncm = int(ncm) if ncm not in (None, "") else None
        threads = payload.get("threads")
        threads = int(threads) if threads not in (None, "") else None
        alias = (payload.get("alias") or "").strip() or None
        extra = payload.get("extra_args") or None
        # refuse to launch on a port already taken
        if port != 0 and self._port_in_use(port):
            raise RuntimeError(f"port {port} is already in use; pick another port")
        args, warnings = launcher.build_command(binary, model, mmproj=mmproj, port=port, ctx=ctx,
                                               n_cpu_moe=ncm, threads=threads, kv=kv, alias=alias,
                                               extra_args=extra)
        log_dir = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "token-monitor" / "logs"
        log_dir.mkdir(parents=True, exist_ok=True)
        log_path = str(log_dir / f"llama-server-{port}.log")
        info = launcher.launch(args, log_path)
        info.update({"port": port, "model": os.path.basename(model), "running": True})
        self.launched = info
        self.root_url = f"http://127.0.0.1:{port}"
        self.restart_note = None
        c.clear_cache()
        self._prev_live = None
        self._prev_live_t = None
        return {"ok": True, "pid": info["pid"], "url": self.root_url, "log": log_path,
                "command": _pretty_command(args), "warnings": warnings}

    def _port_in_use(self, port):
        lmap = c._listening_ports_map()
        for pid, ports in lmap.items():
            if port in ports:
                return True
        return False

    def launcher_log(self, lines=80):
        try:
            lines = max(5, min(int(lines), 400))
        except Exception:
            lines = 80
        paths = []
        if self.launched and self.launched.get("log"):
            paths.append(self.launched["log"])
        log_dir = Path(os.environ.get("LOCALAPPDATA") or tempfile.gettempdir()) / "token-monitor"
        paths.append(str(log_dir / "logs" / f"llama-server-{self.root_url.rsplit(':', 1)[-1]}.log"))
        paths.append(str(log_dir / "router-relaunch.log"))
        for p in paths:
            if p and os.path.isfile(p):
                try:
                    with open(p, "rb") as f:
                        f.seek(0, os.SEEK_END)
                        size = f.tell()
                        f.seek(max(0, size - 32768))
                        text = f.read().decode("utf-8", "replace")
                    rows = [ln[:400] for ln in text.splitlines()[-lines:]]
                    return {"path": p, "lines": rows}
                except OSError:
                    continue
        return {"path": None, "lines": []}

    def launcher_stop(self):
        if not self.launched:
            raise RuntimeError("this dashboard did not launch the running server")
        pid = self.launched["pid"]
        launcher.stop_pid(pid)
        self.launched["running"] = False
        c.clear_cache()
        self._refresh_now()
        return {"ok": True, "pid": pid}

    def set_root(self, url):
        url = str(url or "").strip().rstrip("/")
        if not re.match(r"^http://(127\.0\.0\.1|localhost)(:\d+)?$", url):
            raise ValueError("only local http://127.0.0.1 or http://localhost URLs are allowed")
        probe = c.http_get_json(url + "/v1/models", timeout=2.5)
        if probe is None:
            raise RuntimeError(f"Cannot reach llama.cpp at {url}: nothing answered /v1/models, so the dashboard kept watching {self.root_url}")
        self.root_url = url
        self._prev_live = None
        self._prev_live_t = None
        self.restart_note = None
        if self.launched and self.launched.get("port") and (not url.endswith(f":{self.launched['port']}")):
            self.launched = None
        c.clear_cache()
        self._refresh_now()
        return {"ok": True, "url": self.root_url}

    # ------------------------------------------------------------------
    # router + estimates (Tune / Models tabs)
    # ------------------------------------------------------------------
    def router_sections(self):
        snap = self.snapshot()
        ini = snap.get("router_ini")
        out = []
        if not ini or not os.path.isfile(ini):
            return {"path": ini, "sections": [], "active": snap.get("alias")}
        parsed = advisor.parse_ini(ini)
        defaults = parsed.get("*", {})
        active = snap.get("alias")
        for name, vals in parsed.items():
            if name == "*":
                continue
            merged = dict(defaults)
            merged.update(vals)
            model = merged.get("model") or ""
            try:
                exists = bool(model) and os.path.isfile(model)
            except Exception:
                exists = False
            out.append({
                "name": name, "values": merged, "is_active": name == active,
                "exists": exists, "load_on_startup": str(vals.get("load-on-startup", "")).lower() == "true",
            })
        return {"path": ini, "sections": out, "active": active}

    def estimate(self, ctx, kv, ncm, model=None):
        snap = self.snapshot()
        worker = snap.get("worker")
        gpu_all = snap.get("gpu") or {}
        gpu = gpu_all["gpus"][0] if gpu_all.get("available") and gpu_all.get("gpus") else None
        if not worker or not gpu:
            raise RuntimeError("a loaded model and an NVIDIA GPU are needed for estimates")
        if not model or model == worker.get("alias") or model == worker.get("name"):
            meta = c.gguf_info(worker["path"])
            cur = advisor._current_config(worker, snap.get("worker_flags"), snap.get("preset"))
        else:
            # estimate for a router preset's model file
            info = self.router_sections()
            sec = next((s for s in info["sections"] if s["name"] == model), None)
            if not sec:
                raise ValueError("unknown model")
            meta = c.gguf_info(sec["values"].get("model") or "")
            cur = {"ctx": int(sec["values"].get("c") or 32768),
                   "kv_type": sec["values"].get("ctk") or "q8_0",
                   "n_cpu_moe": int(sec["values"].get("n-cpu-moe") or 0),
                   "mmproj_bytes": c.file_size_bytes(sec["values"].get("mmproj") or "")}
        if not meta or not meta.get("parsed"):
            raise RuntimeError("could not read GGUF metadata for this model")
        deg = (lambda v, d: int(v) if str(v).strip().lstrip("-").isdigit() else d)
        ctx = max(256, min(deg(ctx, cur["ctx"] or 8192), int(meta.get("native_context") or 1048576)))
        kv = str(kv or cur["kv_type"]).lower()
        if kv not in advisor.KV_CHOICES:
            raise ValueError("unsupported KV cache type")
        ncm = max(0, min(deg(ncm, cur["n_cpu_moe"]), int(meta.get("block_count") or 0)))
        est = advisor.estimate_model_vram_mb(meta, ctx, kv, ncm, cur.get("mmproj_bytes") or 0)
        cur_est = advisor.estimate_model_vram_mb(meta, cur["ctx"], cur["kv_type"], cur["n_cpu_moe"],
                                                 cur.get("mmproj_bytes") or 0)
        free = gpu.get("mem_free_mb") or 0
        delta = est["total_mb"] - (cur_est["total_mb"] if cur_est else 0)
        return {"ctx": ctx, "kv_type": kv, "n_cpu_moe": ncm, "est": est,
                "predicted_free_mb": round(free - delta), "current_free_mb": free,
                "native_context": meta.get("native_context"), "block_count": meta.get("block_count"),
                "is_moe": meta.get("is_moe"), "model": worker.get("alias") or worker.get("name")}

    # ------------------------------------------------------------------
    # misc actions
    # ------------------------------------------------------------------
    def power_high(self):
        if not IS_WIN:
            raise RuntimeError("power plan switching is Windows only")
        out = c.run(["powercfg", "/setactive", "SCHEME_MIN"], timeout=8)
        c.clear_cache()
        self._refresh_now()
        return {"ok": True, "power_plan": c.power_plan(), "output": out.strip()[:200]}

    def open_folder(self, which="model"):
        snap = self.snapshot()
        path = None
        if which == "router_ini":
            path = snap.get("router_ini")
        elif which == "llama_bin":
            b = (snap.get("launcher") or {}).get("binary")
            path = os.path.dirname(b) if b else None
        else:
            w = snap.get("worker")
            if w and w.get("path"):
                path = os.path.dirname(w["path"])
            elif snap.get("router_ini"):
                path = os.path.dirname(snap["router_ini"])
        if not path or not os.path.exists(path):
            raise RuntimeError("folder not available")
        _open_path(path)
        return {"ok": True, "path": path}

    # ------------------------------------------------------------------
    # streaming chat proxy
    # ------------------------------------------------------------------
    def open_chat_stream(self, payload):
        snap = self.snapshot()
        if not snap.get("up"):
            raise RuntimeError("llama.cpp server is not answering")
        prompt = str(payload.get("prompt") or "").strip()
        if not prompt:
            raise ValueError("prompt is empty")
        max_tokens = max(1, min(int(payload.get("max_tokens") or 256), 8192))
        try:
            temperature = float(payload.get("temperature") if payload.get("temperature") is not None else 0.7)
        except Exception:
            temperature = 0.7
        model = self._model_for_request(payload.get("model"))
        body = {
            "model": model,
            "messages": [{"role": "user", "content": prompt}],
            "max_tokens": max_tokens, "temperature": temperature,
            "stream": True, "stream_options": {"include_usage": True},
        }
        req = urllib.request.Request(self.root_url + "/v1/chat/completions",
                                     data=json.dumps(body).encode("utf-8"),
                                     headers={"Content-Type": "application/json"})
        return urllib.request.urlopen(req, timeout=900)


def _pretty_command(args):
    out = []
    for a in args:
        out.append(f'"{a}"' if " " in str(a) else str(a))
    return " ".join(out)


_PROCESS_START = time.time()


# ======================================================================
# HTTP server
# ======================================================================
_SESSION_INIT_LOCK = threading.Lock()


def make_handler(monitor: Monitor):
    class Handler(BaseHTTPRequestHandler):
        server_version = f"TokenMonitor/{APP_VERSION}"

        def log_message(self, fmt, *args):  # keep the console quiet
            pass

        # ---------------- helpers ----------------
        def _host_ok(self):
            return host_allowed(self.headers.get("Host"), monitor.bind_host, monitor.allow_lan)

        def _origin_ok(self):
            return webapp.origin_allowed(self.headers.get("Origin"), self.headers.get("Host"),
                                         self.headers.get("Sec-Fetch-Site"))

        def _sessions(self):
            store = getattr(monitor, "sessions", None)
            if store is None:
                with _SESSION_INIT_LOCK:
                    store = getattr(monitor, "sessions", None)
                    if store is None:
                        store = webapp.SessionStore()
                        try:
                            monitor.sessions = store
                        except Exception:
                            pass
            return store

        def _authorized(self):
            """Optional access token: random session cookie, Bearer or X-Token header."""
            if not monitor.token_digest:
                return True
            auth = (self.headers.get("Authorization") or "").strip()
            if auth.lower().startswith("bearer ") and webapp.token_matches(auth[7:].strip(), monitor.token_digest):
                return True
            if webapp.token_matches((self.headers.get("X-Token") or "").strip(), monitor.token_digest):
                return True
            cookie = webapp.parse_cookies(self.headers.get("Cookie")).get(webapp.SESSION_COOKIE)
            return self._sessions().valid(cookie)

        def _send_bytes(self, body: bytes, ctype="application/json", status=200, extra=None, compress=True):
            headers = webapp.security_headers()
            if extra:
                headers.update(extra)
            if compress and len(body) > 1200 and webapp.wants_gzip(self.headers.get("Accept-Encoding")):
                body = webapp.gzip_bytes(body)
                headers["Content-Encoding"] = "gzip"
                headers.setdefault("Vary", "Accept-Encoding")
            self.send_response(status)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        def _json(self, obj, status=200, extra=None):
            self._send_bytes(json.dumps(obj).encode("utf-8"), "application/json", status, extra)

        def _error(self, message, status=400):
            self._json({"error": str(message)}, status)

        def _read_json(self):
            ctype = (self.headers.get("Content-Type") or "").split(";")[0].strip().lower()
            length = int(self.headers.get("Content-Length") or 0)
            if length < 0:
                raise ValueError("invalid Content-Length")
            if length == 0:
                return {}
            if ctype != "application/json":
                raise ValueError("expected application/json")
            if length > 1_000_000:
                raise ValueError("request too large")
            raw = self.rfile.read(length)
            try:
                data = json.loads(raw.decode("utf-8"))
            except Exception:
                raise ValueError("invalid JSON body")
            if not isinstance(data, dict):
                raise ValueError("JSON body must be an object")
            return data

        # ---------------- GET ----------------
        def do_GET(self):
            if not self._host_ok():
                return self._error("forbidden host", 403)
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)
            # Optional access token: /?token=... sets a private cookie and redirects to a clean URL.
            if monitor.token_digest and path in ("/", "/index.html"):
                supplied = (qs.get("token") or [""])[0]
                if supplied and webapp.token_matches(supplied, monitor.token_digest):
                    sid = self._sessions().create()
                    self.send_response(303)
                    self.send_header("Location", "/")
                    self.send_header("Set-Cookie", webapp.session_cookie_header(sid))
                    self.send_header("Cache-Control", "no-store")
                    self.send_header("Content-Length", "0")
                    for k, v in webapp.security_headers().items():
                        self.send_header(k, v)
                    self.end_headers()
                    return
            if not self._authorized():
                if path in ("/", "/index.html"):
                    return self._send_bytes(webapp.unauthorized_html(), "text/html; charset=utf-8", 401,
                                            {"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'"})
                return self._error("access token required", 401)
            try:
                if path in ("/", "/index.html"):
                    if webapp.wants_gzip(self.headers.get("Accept-Encoding")):
                        gz, csp = webapp.get_bundle_gzip(STATIC_DIR)
                        return self._send_bytes(gz, "text/html; charset=utf-8", 200,
                                                {"Content-Security-Policy": csp,
                                                 "Content-Encoding": "gzip",
                                                 "Vary": "Accept-Encoding"}, compress=False)
                    html, csp = webapp.get_bundle(STATIC_DIR)
                    return self._send_bytes(html, "text/html; charset=utf-8", 200,
                                            {"Content-Security-Policy": csp,
                                             "Vary": "Accept-Encoding"}, compress=False)
                if path == "/manifest.webmanifest":
                    return self._static("manifest.webmanifest", "application/manifest+json")
                if path == "/sw.js":
                    return self._static("sw.js", "application/javascript", extra={"Service-Worker-Allowed": "/"})
                if path.startswith("/icons/"):
                    name = os.path.basename(path)
                    return self._static(os.path.join("icons", name), mimetypes.guess_type(name)[0] or "image/png")
                if path.startswith("/css/") or path.startswith("/js/"):
                    rel = path.lstrip("/")
                    ctype = mimetypes.guess_type(rel)[0] or "application/octet-stream"
                    if ctype.startswith("text/") or ctype in ("application/javascript", "application/json"):
                        ctype += "; charset=utf-8"
                    return self._static(rel, ctype)
                if path == "/favicon.ico":
                    return self._static(os.path.join("icons", "icon-192.png"), "image/png")
                if path == "/api/status":
                    raw, gz = webapp.status_payload(monitor)
                    if gz and webapp.wants_gzip(self.headers.get("Accept-Encoding")):
                        return self._send_bytes(gz, "application/json", 200,
                                                {"Content-Encoding": "gzip", "Vary": "Accept-Encoding"},
                                                compress=False)
                    return self._send_bytes(raw, "application/json", 200, {"Vary": "Accept-Encoding"},
                                            compress=False)
                if path == "/api/report":
                    snap = monitor.snapshot()
                    body = json.dumps({"generated": time.strftime("%Y-%m-%d %H:%M:%S"),
                                       "report": snap}, indent=2).encode("utf-8")
                    return self._send_bytes(body, "application/json", 200,
                                            {"Content-Disposition": 'attachment; filename="token-monitor-report.json"'})
                if path == "/api/receipt":
                    fmt = (qs.get("format", ["md"])[0] or "md").lower()
                    try:
                        body, ctype = monitor.receipt(qs.get("index", ["0"])[0], fmt)
                    except (ValueError, RuntimeError) as e:
                        return self._error(e, 400)
                    extra = {"Content-Disposition": 'inline; filename="token-monitor-receipt.%s"' % ("svg" if fmt == "svg" else "md")}
                    if ctype.startswith("image/svg+xml"):
                        extra["Content-Security-Policy"] = "default-src 'none'; style-src 'unsafe-inline'; sandbox"
                    return self._send_bytes(body.encode("utf-8"), ctype, 200, extra)
                if path == "/api/setup":
                    snap = dict(monitor.snapshot())
                    try:
                        snap["model_files"] = monitor.launcher_scan().get("models") or []
                    except Exception:
                        snap["model_files"] = []
                    return self._json(setup_mod.detect(snap))
                if path == "/api/launcher/scan":
                    refresh = qs.get("refresh", ["0"])[0] in ("1", "true")
                    return self._json(monitor.launcher_scan(refresh=refresh))
                if path == "/api/launcher/log":
                    return self._json(monitor.launcher_log(qs.get("lines", ["80"])[0]))
                if path == "/api/launcher/suggest":
                    return self._json(monitor.launcher_suggest(qs.get("model", [""])[0],
                                                               qs.get("binary", [""])[0] or None))
                if path == "/api/router":
                    return self._json(monitor.router_sections())
                if path == "/api/estimate":
                    return self._json(monitor.estimate(qs.get("ctx", [""])[0], qs.get("kv", [""])[0],
                                                       qs.get("ncm", [""])[0], qs.get("model", [""])[0] or None))
                if path == "/api/help":
                    return self._json({"version": APP_VERSION, "platform": sys.platform,
                                       "bind": monitor.bind_host, "allow_lan": monitor.allow_lan,
                                       "single_file": True, "auth_required": bool(monitor.token_digest)})
                if path == "/api/ping":
                    return self._json({"ok": True, "version": APP_VERSION})
                return self._error("not found", 404)
            except Exception as e:
                return self._error(e, 500)

        def _static(self, rel, ctype, extra=None):
            root = STATIC_DIR.resolve()
            try:
                file = (root / rel).resolve()
                file.relative_to(root)
            except (ValueError, OSError):
                return self._error("not found", 404)
            if not file.is_file():
                return self._error("not found", 404)
            body = file.read_bytes()
            headers = webapp.security_headers()
            headers["Cache-Control"] = "no-cache"
            if extra:
                headers.update(extra)
            if len(body) > 1200 and webapp.wants_gzip(self.headers.get("Accept-Encoding")):
                body = webapp.gzip_bytes(body)
                headers["Content-Encoding"] = "gzip"
                headers["Vary"] = "Accept-Encoding"
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            for k, v in headers.items():
                self.send_header(k, v)
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

        # ---------------- POST ----------------
        def do_POST(self):
            if not self._host_ok():
                return self._error("forbidden host", 403)
            if not self._origin_ok():
                return self._error("cross-origin request refused", 403)
            if not self._authorized():
                return self._error("access token required", 401)
            parsed = urllib.parse.urlsplit(self.path)
            path = parsed.path
            qs = urllib.parse.parse_qs(parsed.query)
            try:
                payload = self._read_json()
            except ValueError as e:
                return self._error(e, 415 if "application/json" in str(e) else 400)

            if path == "/api/chat":
                return self._chat_stream(payload)
            if path in ("/api/ping",):
                return self._json({"ok": True})

            action = {
                "/api/speedtest": self._act_speedtest,
                "/api/load": self._act_load,
                "/api/unload": self._act_unload,
                "/api/apply": self._act_apply,
                "/api/launcher/start": self._act_launch,
                "/api/launcher/stop": self._act_launch_stop,
                "/api/launcher/scan": self._act_scan,
                "/api/target": self._act_target,
                "/api/os/power-high": self._act_power,
                "/api/open-folder": self._act_open_folder,
            }.get(path)
            if action is None:
                return self._error("not found", 404)
            guarded = {"/api/load", "/api/unload", "/api/apply", "/api/launcher/start",
                       "/api/launcher/stop", "/api/target", "/api/os/power-high", "/api/open-folder"}
            if (monitor.allow_lan and not monitor.lan_actions and path in guarded
                    and not _is_loopback(self.client_address[0])):
                return self._error("LAN actions are disabled: start with --allow-lan-actions on the computer "
                                   "to control the server from another device", 403)
            if not monitor._acquire():
                return self._error("another action is still running; wait for it to finish", 409)
            try:
                result = action(payload, qs)
                return self._json(result)
            except (ValueError, RuntimeError, FileNotFoundError) as e:
                return self._error(e, 400)
            except urllib.error.URLError as e:
                return self._error(f"llama.cpp server unreachable: {e.reason}", 502)
            except Exception as e:
                return self._error(e, 500)
            finally:
                monitor._release()

        # individual actions (run while the action lock is held)
        def _act_speedtest(self, payload, qs):
            tokens = qs.get("tokens", [payload.get("tokens", 160)])[0]
            return monitor.speed_test(tokens=max(8, min(int(tokens), 2048)), model=payload.get("model"))

        def _act_load(self, payload, qs):
            return monitor.load_model(payload.get("model"))

        def _act_unload(self, payload, qs):
            return monitor.unload_model()

        def _act_apply(self, payload, qs):
            changes = payload.get("changes")
            if not isinstance(changes, dict):
                raise ValueError("changes object required")
            return monitor.apply_changes(changes, section=payload.get("section"))

        def _act_launch(self, payload, qs):
            return monitor.launcher_start(payload)

        def _act_launch_stop(self, payload, qs):
            return monitor.launcher_stop()

        def _act_scan(self, payload, qs):
            return monitor.launcher_scan(refresh=True)

        def _act_target(self, payload, qs):
            return monitor.set_root(payload.get("url"))

        def _act_power(self, payload, qs):
            return monitor.power_high()

        def _act_open_folder(self, payload, qs):
            return monitor.open_folder(payload.get("which") or "model")

        # streaming proxy for the playground
        def _chat_stream(self, payload):
            try:
                upstream = monitor.open_chat_stream(payload)
            except ValueError as e:
                return self._error(e, 400)
            except Exception as e:
                return self._error(e, 502)
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("X-Accel-Buffering", "no")
            for k, v in webapp.security_headers().items():
                self.send_header(k, v)
            self.end_headers()
            try:
                while True:
                    line = upstream.readline()
                    if not line:
                        break
                    self.wfile.write(line)
                    self.wfile.flush()
            except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                pass
            finally:
                try:
                    upstream.close()
                except Exception:
                    pass

    return Handler


# ======================================================================
# entry point
# ======================================================================
def main(argv=None):
    ap = argparse.ArgumentParser(description="Token Monitor: llama.cpp control centre")
    ap.add_argument("--port", type=int, default=int(os.environ.get("TOKEN_MONITOR_PORT", DEFAULT_PORT)),
                    help="dashboard port (default 8090)")
    ap.add_argument("--host", default=os.environ.get("TOKEN_MONITOR_HOST", "127.0.0.1"),
                    help="bind address (default 127.0.0.1; use 0.0.0.0 to open the UI to your phone on the LAN)")
    ap.add_argument("--url", default=os.environ.get("TOKEN_MONITOR_LLAMA_URL", DEFAULT_URL),
                    help="llama.cpp server URL to watch (default http://127.0.0.1:8080)")
    ap.add_argument("--router-ini", default=os.environ.get("TOKEN_MONITOR_ROUTER_INI"),
                    help="router preset INI (auto-detected from the running router)")
    ap.add_argument("--models-dir", action="append", default=[],
                    help="extra folder to scan for .gguf models (repeatable)")
    ap.add_argument("--allow-lan-actions", action="store_true",
                    default=os.environ.get("TOKEN_MONITOR_ALLOW_LAN_ACTIONS", "").lower() in ("1", "true", "yes"),
                    help="allow other devices on the LAN to run control actions (load, unload, apply, launcher) when --host is not localhost")
    ap.add_argument("--token", default=os.environ.get("TOKEN_MONITOR_TOKEN", ""),
                    help="optional access token (or TOKEN_MONITOR_TOKEN env); open /?token=<value> once to set a cookie")
    ap.add_argument("--write-single", metavar="FILE",
                    help="write the single-file HTML app to FILE and exit (no server started)")
    ap.add_argument("--no-browser", action="store_true", help="do not open the browser on start")
    ap.add_argument("--version", action="store_true", help="print version and exit")
    args = ap.parse_args(argv)
    if args.version:
        print(f"{APP_NAME} {APP_VERSION}")
        return 0
    if args.write_single:
        html, csp, _ = webapp.build_single_html(STATIC_DIR)
        html = webapp.with_csp_meta(html, csp)
        out = Path(args.write_single).expanduser()
        out.write_bytes(html)
        print(f"Wrote {out} ({len(html):,} bytes, single file, CSP meta included)")
        return 0

    monitor = Monitor(root_url=args.url, router_ini=args.router_ini, extra_model_dirs=args.models_dir,
                      bind_host=args.host, lan_actions=args.allow_lan_actions, token=args.token or None)
    httpd = ThreadingHTTPServer((args.host, args.port), make_handler(monitor))
    httpd.daemon_threads = True
    url = f"http://127.0.0.1:{args.port}"
    print(f"{APP_NAME} {APP_VERSION} running at {url}  (bind {args.host}:{args.port})")
    print(f"watching llama.cpp at {monitor.root_url}   (Ctrl+C to stop)")
    if monitor.allow_lan:
        print("LAN access enabled: open the PC's LAN IP on your phone (see Help tab for details).")
        print("Control actions from other devices are " + ("allowed (--allow-lan-actions)." if monitor.lan_actions
              else "disabled; add --allow-lan-actions to enable them."))
        if monitor.token_digest:
            print("Access token is ON: open http://<LAN-IP>:%d/?token=<value> once on each device." % args.port)
    elif monitor.token_digest:
        print("Access token is ON: open /?token=<value> once in this browser.")
    if not args.no_browser:
        try:
            threading.Timer(0.8, lambda: webbrowser.open(url)).start()
        except Exception:
            pass
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nstopping")
    finally:
        monitor._stop.set()
        httpd.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
