#!/usr/bin/env python3
"""Unit tests for Token Monitor core helpers. Run: python -m unittest discover -s tests -v"""
import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import advisor  # noqa: E402
import collectors  # noqa: E402
import insight  # noqa: E402
import launcher  # noqa: E402
import setup as setup_mod  # noqa: E402
import token_monitor  # noqa: E402
import webapp  # noqa: E402


def fake_meta(**over):
    meta = {
        "parsed": True, "block_count": 4, "head_count_kv": 4, "key_length": 128, "value_length": 128,
        "kv_layer_count": 4, "is_moe": True, "layer_expert_bytes": [100 * 1048576] * 4,
        "gpu_nonexpert_bytes": 200 * 1048576, "native_context": 32768, "arch": "test", "quant": "Q4_K_M",
    }
    meta.update(over)
    return meta


class KvMathTests(unittest.TestCase):
    def test_hybrid_model_uses_kv_layers_only(self):
        meta = fake_meta(block_count=40, kv_layer_count=10, head_count_kv=2, key_length=128, value_length=128)
        per = collectors.kv_bytes_per_token(meta, "f16")
        self.assertEqual(per, 10 * 2 * (128 + 128) * 2.0)

    def test_q4_is_smaller_than_q8(self):
        meta = fake_meta()
        q8 = collectors.estimate_kv_bytes(meta, 32768, "q8_0")
        q4 = collectors.estimate_kv_bytes(meta, 32768, "q4_0")
        self.assertLess(q4, q8)
        self.assertEqual(q4, collectors.kv_bytes_per_token(meta, "q4_0") * 32768)

    def test_double_context_doubles_kv(self):
        meta = fake_meta()
        a = collectors.estimate_kv_bytes(meta, 65536, "q8_0")
        b = collectors.estimate_kv_bytes(meta, 131072, "q8_0")
        self.assertEqual(b, a * 2)

    def test_invalid_meta_returns_none(self):
        self.assertIsNone(collectors.kv_bytes_per_token(None, "q8_0"))
        self.assertIsNone(collectors.kv_bytes_per_token({"parsed": True, "block_count": 0}, "q8_0"))
        self.assertIsNone(collectors.estimate_kv_bytes({"parsed": False}, 1000, "q8_0"))


class FlagParsingTests(unittest.TestCase):
    def test_common_flags_and_aliases(self):
        cmd = ("llama-server.exe -m C:\\models\\m.gguf --ctx-size 131072 -ctk q8_0 -ctv q4_0 "
               "--n-cpu-moe 22 -t 8 --port 62433 --parallel 1 --mmproj C:\\x\\mmproj.gguf "
               "--flash-attn on --metrics --models-preset C:\\llama\\router.ini")
        f = collectors.parse_flags(cmd)
        self.assertEqual(f["ctx"], "131072")
        self.assertEqual(f["cache_k"], "q8_0")
        self.assertEqual(f["cache_v"], "q4_0")
        self.assertEqual(f["n_cpu_moe"], "22")
        self.assertEqual(f["threads"], "8")
        self.assertEqual(f["port"], "62433")
        self.assertEqual(f["parallel"], "1")
        self.assertEqual(f["mmproj"], "C:\\x\\mmproj.gguf")
        self.assertEqual(f["flash_attn"], "on")
        self.assertTrue(f["metrics"])
        self.assertEqual(f["preset"], "C:\\llama\\router.ini")

    def test_equals_form_and_negative_values(self):
        f = collectors.parse_flags("llama-server --ctx-size=32768 --n-cpu-moe=12 --temp -1")
        self.assertEqual(f["ctx"], "32768")
        self.assertEqual(f["n_cpu_moe"], "12")


class LiveFromSlotsTests(unittest.TestCase):
    def test_idle_and_busy(self):
        idle = [{"id": 0, "is_processing": False, "n_prompt_tokens": 1234,
                 "n_prompt_tokens_processed": 1234, "next_token": []}]
        r = collectors.live_from_slots(idle)
        self.assertEqual(r["processing"], 0)
        self.assertEqual(r["state"], "idle")
        self.assertEqual(r["prompt_total"], 1234)
        self.assertEqual(r["decoded"], 0)
        busy = [{"id": 0, "is_processing": True, "id_task": 77, "n_prompt_tokens": 2000,
                 "n_prompt_tokens_processed": 500, "n_prompt_tokens_cache": 1200,
                 "next_token": [{"n_decoded": 42, "n_remain": 100}]}]
        r = collectors.live_from_slots(busy)
        self.assertEqual(r["processing"], 1)
        self.assertEqual(r["state"], "processing")
        self.assertEqual(r["decoded"], 42)
        self.assertEqual(r["prompt_processed"], 500)
        self.assertEqual(r["prompt_total"], 2000)
        self.assertEqual(r["prompt_cached"], 1200)
        self.assertEqual(r["task_id"], 77)
        self.assertEqual(r["total_slots"], 1)

    def test_non_list_and_odd_values(self):
        self.assertIsNone(collectors.live_from_slots(None))
        self.assertIsNone(collectors.live_from_slots({"error": "no slots"}))
        r = collectors.live_from_slots([{"is_processing": False}, "junk"])
        self.assertEqual(r["total_slots"], 1)
        self.assertEqual(r["decoded"], 0)


class RouterIniTests(unittest.TestCase):
    SAMPLE = (
        "# top comment\nversion = 1\n\n[*]\njinja = true\nt = 8\n\n"
        "[qwen4]\nmodel = C:\\models\\a.gguf\nc = 131072\nctk = q8_0\nctv = q8_0\n"
        "n-cpu-moe = 22\n; keep this comment\nload-on-startup = true\n\n"
        "[other]\nc = 8192\n; untouched\n"
    )

    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="tm-test-")
        self.ini = os.path.join(self.tmp, "router.ini")
        Path(self.ini).write_text(self.SAMPLE, encoding="utf-8")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_parse_ini_and_merging(self):
        secs = advisor.parse_ini(self.ini)
        self.assertEqual(secs["*"]["t"], "8")
        self.assertEqual(secs["qwen4"]["c"], "131072")
        merged = advisor.get_preset(self.ini, "qwen4")
        self.assertEqual(merged["jinja"], "true")
        self.assertEqual(merged["t"], "8")
        self.assertEqual(merged["c"], "131072")

    def test_update_ini_backs_up_and_edits_only_section(self):
        res = advisor.update_ini(self.ini, "qwen4", {"c": 262144, "ctk": "q4_0", "ctv": "q4_0", "n-cpu-moe": 24})
        self.assertTrue(res["ok"])
        self.assertTrue(os.path.isfile(res["backup"]))
        self.assertEqual(Path(res["backup"]).read_text(encoding="utf-8"), self.SAMPLE)
        secs = advisor.parse_ini(self.ini)
        self.assertEqual(secs["qwen4"]["c"], "262144")
        self.assertEqual(secs["qwen4"]["ctk"], "q4_0")
        self.assertEqual(secs["qwen4"]["ctv"], "q4_0")
        self.assertEqual(secs["qwen4"]["n-cpu-moe"], "24")
        self.assertEqual(secs["other"]["c"], "8192")
        self.assertEqual(secs["*"]["t"], "8")
        text = Path(self.ini).read_text(encoding="utf-8")
        self.assertIn("; keep this comment", text)
        self.assertIn("# top comment", text)
        # restoring the backup brings the original back
        shutil.copyfile(res["backup"], self.ini)
        self.assertEqual(Path(self.ini).read_text(encoding="utf-8"), self.SAMPLE)

    def test_update_ini_inserts_missing_key_and_new_section(self):
        self.assertNotIn("ctk", advisor.parse_ini(self.ini)["other"])
        advisor.update_ini(self.ini, "other", {"ctk": "q4_0"})
        secs = advisor.parse_ini(self.ini)
        self.assertEqual(secs["other"]["ctk"], "q4_0")
        self.assertEqual(secs["other"]["c"], "8192")
        advisor.update_ini(self.ini, "brandnew", {"c": 4096})
        secs = advisor.parse_ini(self.ini)
        self.assertEqual(secs["brandnew"]["c"], "4096")

    def test_update_ini_rejects_unknown_key_without_writing(self):
        with self.assertRaises(ValueError):
            advisor.update_ini(self.ini, "qwen4", {"model": "C:\\evil.gguf"})
        self.assertEqual(Path(self.ini).read_text(encoding="utf-8"), self.SAMPLE)

    def test_remove_key(self):
        res = advisor.remove_key(self.ini, "qwen4", "n-cpu-moe")
        self.assertTrue(os.path.isfile(res["backup"]))
        self.assertNotIn("n-cpu-moe", advisor.parse_ini(self.ini)["qwen4"])
        self.assertIn("n-cpu-moe", advisor.parse_ini(res["backup"])["qwen4"])

    def test_validate_changes(self):
        ok = token_monitor.Monitor._validate_changes(None, {"c": "65536", "ctk": "Q4_0", "n-cpu-moe": 20}, self.ini, "qwen4")
        self.assertEqual(ok, {"c": 65536, "ctk": "q4_0", "n-cpu-moe": 20})
        for bad in ({"c": 10}, {"ctk": "q3_0"}, {"n-cpu-moe": -1}, {"t": 0}, {"model": "x"}, "nope",
                    {"np": 0}):
            with self.assertRaises(ValueError):
                token_monitor.Monitor._validate_changes(None, bad, self.ini, "qwen4")

    def test_estimate_model_vram_shifts_layers(self):
        meta = fake_meta()
        before = advisor.estimate_model_vram_mb(meta, 32768, "q8_0", 0, 0)
        after = advisor.estimate_model_vram_mb(meta, 32768, "q8_0", 2, 0)
        self.assertGreater(before["total_mb"], after["total_mb"])
        self.assertEqual(after["gpu_experts_mb"], 200.0)
        self.assertEqual(after["cpu_experts_mb"], 200.0)
        self.assertEqual(after["nonexpert_mb"], 200.0)
        clamped = advisor.estimate_model_vram_mb(meta, 32768, "q8_0", 99, 0)
        self.assertEqual(clamped["gpu_experts_mb"], 0.0)
        self.assertIsNone(advisor.estimate_model_vram_mb({"parsed": False}, 1000, "q8_0", 0))


class LauncherTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.mkdtemp(prefix="tm-launch-")
        self.bin = os.path.join(self.tmp, "llama-server")
        self.model = os.path.join(self.tmp, "model.gguf")
        self.mmproj = os.path.join(self.tmp, "mmproj.gguf")
        for p in (self.bin, self.model, self.mmproj):
            Path(p).write_bytes(b"x")

    def tearDown(self):
        shutil.rmtree(self.tmp, ignore_errors=True)

    def test_build_command(self):
        meta = {"parsed": True, "is_moe": True, "block_count": 40}
        with mock.patch.object(launcher.c, "gguf_info", return_value=meta):
            args, warnings = launcher.build_command(
                self.bin, self.model, mmproj=self.mmproj, port=8099, ctx=65536,
                n_cpu_moe=99, threads=8, kv="Q4_0", alias="demo", extra_args="--reasoning-budget 0")
        self.assertEqual(args[0], self.bin)
        self.assertIn("--host", args)
        self.assertEqual(args[args.index("--host") + 1], "127.0.0.1")
        self.assertEqual(args[args.index("--port") + 1], "8099")
        self.assertEqual(args[args.index("--ctx-size") + 1], "65536")
        self.assertEqual(args[args.index("--cache-type-k") + 1], "q4_0")
        self.assertEqual(args[args.index("--cache-type-v") + 1], "q4_0")
        self.assertEqual(args[args.index("--n-cpu-moe") + 1], "40")
        self.assertEqual(args[args.index("--alias") + 1], "demo")
        self.assertEqual(args[args.index("--mmproj") + 1], self.mmproj)
        self.assertEqual(args[-2:], ["--reasoning-budget", "0"])
        self.assertIn("--metrics", args)
        self.assertIn("--jinja", args)
        self.assertEqual(warnings, [])

    def test_dense_model_drops_ncpu_moe_with_warning(self):
        meta = {"parsed": True, "is_moe": False, "block_count": 32}
        with mock.patch.object(launcher.c, "gguf_info", return_value=meta):
            args, warnings = launcher.build_command(self.bin, self.model, n_cpu_moe=10, kv="q8_0")
        self.assertNotIn("--n-cpu-moe", args)
        self.assertTrue(any("Dense model" in w for w in warnings))

    def test_build_command_validation(self):
        with self.assertRaises(ValueError):
            launcher.build_command("", self.model)
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, os.path.join(self.tmp, "missing.gguf"))
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, os.path.join(self.tmp, "notmodel.bin"))
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, self.model, port=0)
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, self.model, ctx=10)
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, self.model, kv="q2_nope")
        with self.assertRaises(ValueError):
            launcher.build_command(self.bin, self.model, mmproj=os.path.join(self.tmp, "no.gguf"))

    def test_suggested_defaults_fit_budget(self):
        layers = [50 * 1048576] * 10  # 50 MB per layer, 40 layers in total below
        meta = fake_meta(block_count=10, layer_expert_bytes=layers, gpu_nonexpert_bytes=300 * 1048576,
                         kv_layer_count=10, head_count_kv=2, key_length=64, value_length=64)
        gpu = {"gpus": [{"mem_total_mb": 8192}]}
        sug = launcher.suggested_defaults(meta, gpu)
        self.assertEqual(sug["ctx"], 32768)
        self.assertGreaterEqual(sug["n_cpu_moe"], 0)
        self.assertLessEqual(sug["n_cpu_moe"], 10)
        est = launcher._estimate(meta, sug["ctx"], sug["kv"], sug["n_cpu_moe"])
        self.assertLessEqual(est, 8192 - 1200 + 1)
        dense = launcher.suggested_defaults(fake_meta(is_moe=False), gpu)
        self.assertEqual(dense["kv"], "q8_0")
        self.assertIsNone(dense["n_cpu_moe"])


class MiscTests(unittest.TestCase):
    def test_pretty_command(self):
        self.assertEqual(token_monitor._pretty_command(["llama-server", "-m", "C:\\a b\\m.gguf", "-c", "4096"]),
                         'llama-server -m "C:\\a b\\m.gguf" -c 4096')

    def test_label(self):
        self.assertTrue(advisor._label(100))
        self.assertTrue(advisor._label(0))


class HostGuardTests(unittest.TestCase):
    def test_loopback_always_allowed(self):
        for h in ("127.0.0.1:8090", "localhost", "[::1]:8090", ""):
            self.assertTrue(token_monitor.host_allowed(h, "127.0.0.1", False))

    def test_foreign_host_rejected_when_local_only(self):
        self.assertFalse(token_monitor.host_allowed("example.com", "127.0.0.1", False))
        self.assertFalse(token_monitor.host_allowed("192.168.1.5", "127.0.0.1", False))

    def test_private_ip_allowed_on_lan(self):
        self.assertTrue(token_monitor.host_allowed("192.168.1.5:8090", "0.0.0.0", True))
        self.assertTrue(token_monitor.host_allowed("10.0.0.7", "0.0.0.0", True))
        self.assertTrue(token_monitor.host_allowed("mybox.local", "0.0.0.0", True))

    def test_lookalike_hostname_rejected(self):
        # unanchored regex used to accept this
        self.assertFalse(token_monitor.host_allowed("192.168.1.1.evil.com", "0.0.0.0", True))
        self.assertFalse(token_monitor.host_allowed("10.0.0.1.attacker.net", "0.0.0.0", True))

    def test_loopback_helper(self):
        self.assertTrue(token_monitor._is_loopback("127.0.0.1"))
        self.assertTrue(token_monitor._is_loopback("::1"))
        self.assertFalse(token_monitor._is_loopback("192.168.1.5"))


class InsightTests(unittest.TestCase):
    def snap(self, **over):
        base = {
            "app": {"name": "Token Monitor", "version": "1.1.0"},
            "up": True,
            "worker": {"alias": "qwen4", "name": "Qwen4 35B", "ctx": 262144},
            "models": ["qwen4"],
            "gpu": {"available": True, "gpus": [{
                "name": "NVIDIA RTX 4060 Ti", "mem_total_mb": 16384, "mem_used_mb": 15000,
                "mem_free_mb": 1384, "util_pct": 40, "temp_c": 60, "power_w": 90, "power_limit_w": 165,
            }]},
            "ram": {"total_gb": 32, "used_gb": 12, "used_pct": 37},
            "disk": {"path": "C:\\", "total_gb": 500, "free_gb": 120, "used_pct": 76},
            "power_plan": "High performance",
            "router_ini": "C:\\llama\\router.ini",
            "advisor": {"score": 95, "label": "Great", "meta": {"quant": "Q4_K_M"},
                        "current": {"ctx": 262144, "kv_type": "q4_0", "n_cpu_moe": 22}},
            "system": {"cpu_name": "Ryzen 7 7700", "physical_cores": 8, "os": "Windows 10", "arch": "AMD64"},
        }
        base.update(over)
        return base

    def test_health_all_good(self):
        h = insight.health(self.snap())
        self.assertEqual(h["score"], 100)
        self.assertEqual(h["grade"], "Excellent")
        self.assertTrue(all(c["status"] == "ok" for c in h["checks"]))
        self.assertEqual(len({c["id"] for c in h["checks"]}), len(h["checks"]))

    def test_health_offline_and_tight_vram(self):
        snap = self.snap(up=False, worker=None, power_plan="Balanced")
        snap["gpu"]["gpus"][0]["mem_free_mb"] = 100
        snap["gpu"]["gpus"][0]["temp_c"] = 88
        h = insight.health(snap)
        by = {c["id"]: c for c in h["checks"]}
        self.assertEqual(by["server"]["status"], "bad")
        self.assertEqual(by["vram"]["status"], "bad")
        self.assertEqual(by["temp"]["status"], "bad")
        self.assertEqual(by["power"]["status"], "warn")
        self.assertLess(h["score"], 60)

    def test_health_degrades_without_gpu(self):
        h = insight.health(self.snap(gpu={"available": False, "gpus": []}))
        by = {c["id"]: c for c in h["checks"]}
        self.assertEqual(by["vram"]["status"], "info")
        self.assertEqual(h["score"], 100)

    def test_receipt_markdown_contains_the_facts(self):
        test = {"model": "qwen4", "tok_s": 23.9, "completion": 160, "seconds": 6.7,
                "prompt_tok_s": 120.5, "cold": False, "ts": 1766000000, "time": "12:30:00"}
        md = insight.receipt_markdown(test, self.snap())
        self.assertIn("23.9 tok/s", md)
        self.assertIn("qwen4", md)
        self.assertIn("262,144 context", md)
        self.assertIn("KV Q4_0", md)
        self.assertIn("Ryzen 7 7700", md)
        self.assertIn("Q4_K_M", md)
        self.assertIn("warm run", md)

    def test_receipt_svg_escapes_and_is_valid_shell(self):
        test = {"model": '<script>alert("x")</script>', "tok_s": 10, "ts": 1766000000}
        svg = insight.receipt_svg(test, self.snap())
        self.assertTrue(svg.startswith("<svg"))
        self.assertTrue(svg.rstrip().endswith("</svg>"))
        self.assertNotIn("<script>", svg)
        self.assertIn("&lt;script&gt;", svg)


class SetupTests(unittest.TestCase):
    def test_recommend_size_scales_with_hardware(self):
        small = setup_mod.recommend_size({"ram": {"total_gb": 8}})
        big = setup_mod.recommend_size({"gpu": {"available": True, "gpus": [{"mem_total_mb": 24576}]},
                                        "ram": {"total_gb": 64}})
        self.assertIn("3B", small["size_hint"])
        self.assertGreater(big["budget_gb"], small["budget_gb"])
        self.assertTrue(big["search_url"].startswith("https://huggingface.co/"))

    def test_detect_builds_steps_and_reads_app_config(self):
        snap = {
            "up": True, "root_url": "http://127.0.0.1:8080", "models": ["qwen4"],
            "launcher": {"binary": "C:\\llama\\llama-server.exe"},
            "gpu": {"available": True, "gpus": [{"mem_total_mb": 16384}]},
            "ram": {"total_gb": 32},
        }
        tmp = tempfile.mkdtemp(prefix="tm-setup-")
        try:
            cfg = Path(tmp) / ".config" / "opencode" / "opencode.json"
            cfg.parent.mkdir(parents=True)
            cfg.write_text('{"provider":{"local":{"options":{"baseURL":"http://127.0.0.1:8080/v1"}}}}', encoding="utf-8")
            out = setup_mod.detect(snap, home=tmp)
            self.assertEqual([s["status"] for s in out["steps"]], ["done", "done", "done", "done"])
            oc = [a for a in out["apps"] if a["id"] == "opencode"][0]
            self.assertTrue(oc["found"])
            self.assertTrue(oc["configured"])
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class FrontendBundleTests(unittest.TestCase):
    def test_single_file_has_no_external_app_code(self):
        html, csp, _ = webapp.build_single_html(token_monitor.STATIC_DIR)
        text = html.decode("utf-8")
        self.assertEqual(text.count("<script src="), 0)
        self.assertEqual(text.count('href="/css/app.css"'), 0)
        self.assertEqual(text.count("<script>"), 1)
        self.assertIn("mobile.js", text)
        self.assertIn("Token Monitor layout controls", text)
        self.assertIn(".dash-grid", text)  # CSS inlined

    def test_csp_hash_matches_inline_script(self):
        import base64
        import hashlib
        import re
        html, csp, _ = webapp.build_single_html(token_monitor.STATIC_DIR)
        text = html.decode("utf-8")
        script = re.search(r"<script>(.*?)</script>\s*</body>", text, re.S).group(1)
        digest = base64.b64encode(hashlib.sha256(script.encode("utf-8")).digest()).decode("ascii")
        self.assertIn("script-src 'sha256-" + digest + "'", csp)
        self.assertIn("default-src 'none'", csp)
        self.assertIn("frame-ancestors 'none'", csp)
        self.assertNotIn("script-src 'self'", csp)

    def test_bundle_script_escaping(self):
        tmp = Path(tempfile.mkdtemp(prefix="tm-bundle-"))
        try:
            (tmp / "css").mkdir()
            (tmp / "js").mkdir()
            (tmp / "index.html").write_text(
                '<link rel="stylesheet" href="/css/app.css"><body><script src="/js/core.js" defer></script>'
                '<script src="/js/app.js" defer></script></body>', encoding="utf-8")
            (tmp / "css" / "app.css").write_text("body{color:red}", encoding="utf-8")
            for name in webapp.JS_ORDER:
                (tmp / "js" / name).write_text("var x = '</script>';", encoding="utf-8")
            html, _, _ = webapp.build_single_html(tmp)
            text = html.decode("utf-8")
            self.assertNotIn("</script>';", text)
            self.assertIn(r"<\/script>", text)
            self.assertEqual(text.count("<script>"), 1)
        finally:
            shutil.rmtree(tmp, ignore_errors=True)


class WebSecurityHelperTests(unittest.TestCase):
    def test_origin_rules(self):
        self.assertTrue(webapp.origin_allowed(None, "127.0.0.1:8090"))
        self.assertTrue(webapp.origin_allowed("http://127.0.0.1:8090", "127.0.0.1:8090", "same-origin"))
        self.assertFalse(webapp.origin_allowed("http://evil.example", "127.0.0.1:8090"))
        self.assertFalse(webapp.origin_allowed("null", "127.0.0.1:8090"))
        self.assertFalse(webapp.origin_allowed("http://127.0.0.1:8090", "127.0.0.1:8090", "cross-site"))
        self.assertFalse(webapp.origin_allowed("https://127.0.0.1:9999", "127.0.0.1:8090"))

    def test_token_helpers_use_salted_hash_comparison(self):
        digest = webapp.token_digest("s3cret")
        self.assertNotIn("s3cret", digest)
        self.assertTrue(webapp.token_matches("s3cret", digest))
        self.assertFalse(webapp.token_matches("wrong", digest))
        self.assertTrue(webapp.digest_matches(digest, digest))
        self.assertFalse(webapp.digest_matches("", digest))

    def test_security_headers(self):
        h = webapp.security_headers("default-src 'none'")
        self.assertEqual(h["X-Frame-Options"], "DENY")
        self.assertEqual(h["X-Content-Type-Options"], "nosniff")
        self.assertEqual(h["Referrer-Policy"], "no-referrer")
        self.assertIn("camera=()", h["Permissions-Policy"])
        self.assertEqual(h["Content-Security-Policy"], "default-src 'none'")

    def test_session_store_expires_and_caps(self):
        store = webapp.SessionStore(ttl=60, max_sessions=2)
        a = store.create()
        b = store.create()
        self.assertTrue(store.valid(a))
        self.assertTrue(store.valid(b))
        c = store.create()
        self.assertFalse(store.valid(a))  # oldest session evicted
        self.assertTrue(store.valid(c))
        self.assertFalse(store.valid(""))
        self.assertFalse(store.valid("forged-session-id"))
        short = webapp.SessionStore(ttl=-1)
        self.assertFalse(short.valid(short.create()))

    def test_single_file_export_gets_csp_meta(self):
        html, csp, _ = webapp.build_single_html(token_monitor.STATIC_DIR)
        exported = webapp.with_csp_meta(html, csp)
        self.assertIn(b'<meta http-equiv="Content-Security-Policy" content="' + csp.encode("utf-8") + b'">', exported)
        self.assertTrue(exported.startswith(b"<!doctype html>"))

    def test_ipv6_host_guard(self):
        self.assertTrue(token_monitor.host_allowed("[::1]:8090", "127.0.0.1", False))
        self.assertFalse(token_monitor.host_allowed("[fd00::1]:8090", "127.0.0.1", False))
        self.assertTrue(token_monitor.host_allowed("[fd00::1]:8090", "0.0.0.0", True))


class HttpIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import threading
        import types
        from http.server import ThreadingHTTPServer
        cls.snap = {"ok": True}
        cls.fake = types.SimpleNamespace(bind_host="127.0.0.1", allow_lan=False, lan_actions=False,
                                         token_digest="", snapshot=lambda: cls.snap,
                                         sessions=webapp.SessionStore())
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), token_monitor.make_handler(cls.fake))
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.fake.token_digest = ""
        cls.httpd.shutdown()
        cls.httpd.server_close()

    def request(self, method, path, headers=None, body=None):
        import http.client
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=5)
        try:
            conn.request(method, path, body=body, headers=headers or {})
            res = conn.getresponse()
            data = res.read()
            return res.status, {k.lower(): v for k, v in res.getheaders()}, data
        finally:
            conn.close()

    def test_root_serves_one_file_with_security_headers(self):
        status, headers, data = self.request("GET", "/")
        self.assertEqual(status, 200)
        self.assertIn("text/html", headers["content-type"])
        self.assertIn("script-src 'sha256-", headers["content-security-policy"])
        self.assertEqual(headers["x-frame-options"], "DENY")
        self.assertIn(b"<script>", data)
        self.assertNotIn(b"<script src=", data)

    def test_root_gzip(self):
        import gzip
        status, headers, data = self.request("GET", "/", {"Accept-Encoding": "gzip"})
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("content-encoding"), "gzip")
        plain = gzip.decompress(data)
        self.assertIn(b"Token Monitor", plain)
        self.assertNotIn(b"<script src=", plain)

    def test_help_reports_single_file(self):
        import json
        status, _, data = self.request("GET", "/api/help")
        self.assertEqual(status, 200)
        info = json.loads(data)
        self.assertTrue(info["single_file"])
        self.assertFalse(info["auth_required"])

    def test_gzip_bytes_roundtrip_and_cache(self):
        import gzip
        gz, csp = webapp.get_bundle_gzip(token_monitor.STATIC_DIR)
        html, csp2 = webapp.get_bundle(token_monitor.STATIC_DIR)
        html_again, _ = webapp.get_bundle(token_monitor.STATIC_DIR)
        self.assertIs(html, html_again)  # served from cache, no rebuild
        self.assertEqual(csp, csp2)
        self.assertLess(len(gz), len(html))
        self.assertEqual(gzip.decompress(gz), html)

    def test_gzip_quality_negotiation(self):
        self.assertTrue(webapp.wants_gzip("gzip, deflate, br"))
        self.assertTrue(webapp.wants_gzip("br;q=1.0, gzip;q=0.5"))
        self.assertTrue(webapp.wants_gzip("*;q=0.5"))
        self.assertFalse(webapp.wants_gzip("gzip;q=0, identity"))
        self.assertFalse(webapp.wants_gzip("gzip;q=0, *;q=1"))
        self.assertFalse(webapp.wants_gzip("identity"))
        self.assertFalse(webapp.wants_gzip(""))

    def test_cross_origin_post_rejected(self):
        body = b"{}"
        hdr = {"Content-Type": "application/json", "Content-Length": str(len(body))}
        status, _, _ = self.request("POST", "/api/ping", {**hdr, "Origin": "http://evil.example"}, body)
        self.assertEqual(status, 403)
        status, _, _ = self.request("POST", "/api/ping", {**hdr, "Sec-Fetch-Site": "cross-site"}, body)
        self.assertEqual(status, 403)
        status, _, _ = self.request("POST", "/api/ping",
                                    {**hdr, "Origin": "http://127.0.0.1:%d" % self.port}, body)
        self.assertEqual(status, 200)

    def test_token_cookie_and_bearer(self):
        token = "s3cret-token"
        self.fake.token_digest = webapp.token_digest(token)
        self.fake.sessions = webapp.SessionStore()
        try:
            status, _, _ = self.request("GET", "/")
            self.assertEqual(status, 401)
            status, headers, _ = self.request("GET", "/?token=wrong")
            self.assertEqual(status, 401)
            status, headers, _ = self.request("GET", "/?token=" + token)
            self.assertEqual(status, 303)
            self.assertEqual(headers["location"], "/")
            cookie = headers["set-cookie"]
            self.assertIn("tm_session=", cookie)
            self.assertIn("HttpOnly", cookie)
            self.assertIn("SameSite=Strict", cookie)
            self.assertNotIn(self.fake.token_digest, cookie)
            sid = cookie.split(";", 1)[0]
            # a captured token digest is not a valid cookie (no pass-the-hash)
            status, _, _ = self.request("GET", "/", {"Cookie": "tm_token=" + self.fake.token_digest})
            self.assertEqual(status, 401)
            status, _, _ = self.request("GET", "/", {"Cookie": "tm_session=" + self.fake.token_digest})
            self.assertEqual(status, 401)
            status, _, _ = self.request("GET", "/", {"Cookie": "tm_session=forged"})
            self.assertEqual(status, 401)
            status, _, _ = self.request("GET", "/", {"Cookie": sid})
            self.assertEqual(status, 200)
            status, _, _ = self.request("GET", "/api/help", {"Authorization": "Bearer " + token})
            self.assertEqual(status, 200)
            status, _, _ = self.request("GET", "/api/help", {"X-Token": token})
            self.assertEqual(status, 200)
            status, _, _ = self.request("GET", "/api/help")
            self.assertEqual(status, 401)
        finally:
            self.fake.token_digest = ""

    def test_status_is_cached_and_gzip(self):
        import gzip
        import json
        raw, _ = webapp.status_payload(self.fake)
        raw2, _ = webapp.status_payload(self.fake)
        self.assertIs(raw, raw2)
        big = {"ok": True, "pad": "x" * 2000}
        self.fake.snapshot = lambda: big
        try:
            status, headers, data = self.request("GET", "/api/status", {"Accept-Encoding": "gzip"})
            self.assertEqual(status, 200)
            self.assertEqual(headers.get("content-encoding"), "gzip")
            plain = gzip.decompress(data)
            self.assertEqual(json.loads(plain.decode("utf-8")), big)
            status, _, data2 = self.request("GET", "/api/status")
            self.assertEqual(status, 200)
            self.assertEqual(data2, plain)
            ra, ga = webapp.status_payload(self.fake)
            rb, gb = webapp.status_payload(self.fake)
            self.assertIs(ra, rb)
            self.assertIs(ga, gb)
        finally:
            self.fake.snapshot = lambda: self.snap
            self.fake._status_bytes = None

    def test_receipt_svg_gets_locked_down_csp(self):
        self.fake.receipt = lambda index, fmt: ("<svg xmlns='http://www.w3.org/2000/svg'></svg>", "image/svg+xml; charset=utf-8")
        try:
            status, headers, data = self.request("GET", "/api/receipt?format=svg")
            self.assertEqual(status, 200)
            self.assertIn(b"<svg", data)
            self.assertIn("image/svg+xml", headers["content-type"])
            csp = headers.get("content-security-policy", "")
            self.assertIn("default-src 'none'", csp)
            self.assertIn("sandbox", csp)
            self.assertEqual(headers.get("x-content-type-options"), "nosniff")
            self.assertIn('filename="token-monitor-receipt.svg"', headers.get("content-disposition", ""))
        finally:
            del self.fake.receipt


if __name__ == "__main__":
    unittest.main()
