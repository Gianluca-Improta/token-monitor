"""Single-file frontend assembly and HTTP security helpers for Token Monitor.

The UI is plain HTML, CSS and vanilla JavaScript with no third-party framework.
At runtime the server folds index.html, the stylesheet and the script files into
one HTML document, protects it with a hash-based Content-Security-Policy and
serves it compressed when the browser supports gzip.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import hmac
import json
import re
import secrets
import threading
import time
import urllib.parse
from pathlib import Path

JS_ORDER = (
    "core.js",
    "i18n.js",
    "charts.js",
    "views.js",
    "views2.js",
    "layout.js",
    "mobile.js",
    "app.js",
)

_STYLE_LINK = '<link rel="stylesheet" href="/css/app.css">'
_SCRIPT_TAG = re.compile(r'[ \t]*<script src="/js/[A-Za-z0-9_.-]+\.js" defer></script>[ \t]*\r?\n?')

BASE_SECURITY_HEADERS = {
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), serial=(), midi=()",
    "Cross-Origin-Opener-Policy": "same-origin",
    "Cross-Origin-Resource-Policy": "same-origin",
}


def security_headers(csp: str | None = None) -> dict[str, str]:
    """Headers sent on every response; pass csp for HTML documents."""
    headers = dict(BASE_SECURITY_HEADERS)
    if csp:
        headers["Content-Security-Policy"] = csp
    return headers


def _source_key(files):
    return tuple((str(f), f.stat().st_mtime_ns, f.stat().st_size) for f in files)


def build_single_html(static_dir):
    """Return (html_bytes, csp, source_key) with CSS and all JS inlined."""
    root = Path(static_dir)
    index = root / "index.html"
    css_file = root / "css" / "app.css"
    js_files = [root / "js" / name for name in JS_ORDER]
    files = [index, css_file, *js_files]
    key = _source_key(files)

    html = index.read_text(encoding="utf-8")
    if _STYLE_LINK not in html:
        raise ValueError("index.html is missing the stylesheet link")
    css = css_file.read_text(encoding="utf-8").replace("</style", "<\\/style")
    html = html.replace(_STYLE_LINK, "<style>\n" + css + "\n</style>", 1)

    parts = []
    for path in js_files:
        code = path.read_text(encoding="utf-8").replace("</script", "<\\/script")
        parts.append(f"/* ---- {path.name} ---- */\n{code}")
    script_text = "\n;\n".join(parts)
    # The CSP hash must cover the exact text content of the <script> element.
    inline_text = "\n" + script_text + "\n"
    html = _SCRIPT_TAG.sub("", html)
    if "</body>" not in html:
        raise ValueError("index.html is missing </body>")
    html = html.replace("</body>", "<script>" + inline_text + "</script>\n</body>", 1)

    digest = base64.b64encode(hashlib.sha256(inline_text.encode("utf-8")).digest()).decode("ascii")
    csp = (
        "default-src 'none'; "
        f"script-src 'sha256-{digest}'; "
        "style-src 'unsafe-inline'; "
        "img-src 'self' data:; "
        "connect-src 'self'; "
        "manifest-src 'self'; "
        "worker-src 'self'; "
        "base-uri 'none'; "
        "form-action 'none'; "
        "frame-ancestors 'none'; "
        "object-src 'none'"
    )
    return html.encode("utf-8"), csp, key


_cache_lock = threading.Lock()
_cache = {"key": None, "html": b"", "gz": b"", "csp": ""}


def get_bundle(static_dir):
    """Cached (html_bytes, csp); rebuilds automatically when a source file changes."""
    html, csp, _ = _get_cached(static_dir)
    return html, csp


def get_bundle_gzip(static_dir):
    """Cached gzip bytes of the single-file app (compressed once per source change)."""
    html, csp, gz = _get_cached(static_dir)
    return gz, csp


def _get_cached(static_dir):
    root = Path(static_dir)
    probe = [root / "index.html", root / "css" / "app.css"] + [root / "js" / name for name in JS_ORDER]
    try:
        stamp = _source_key(probe)
    except OSError:
        stamp = None
    with _cache_lock:
        if stamp is not None and _cache["key"] == stamp and _cache["html"]:
            return _cache["html"], _cache["csp"], _cache["gz"]
        html, csp, key = build_single_html(root)
        _cache.update(key=key, html=html, gz=gzip_bytes(html), csp=csp)
        return _cache["html"], _cache["csp"], _cache["gz"]


def wants_gzip(accept_encoding: str | None) -> bool:
    """True only when gzip is accepted with a non-zero quality; q=0 refuses it."""
    explicit = None
    wildcard = None
    for part in (accept_encoding or "").lower().split(","):
        token, _, params = part.strip().partition(";")
        token = token.strip()
        if token not in ("gzip", "x-gzip", "*"):
            continue
        q = 1.0
        for param in params.split(";"):
            name, _, value = param.strip().partition("=")
            if name.strip() == "q":
                try:
                    q = float(value.strip())
                except ValueError:
                    q = 0.0
        if token == "*":
            wildcard = q
        elif explicit is None or q > explicit:
            explicit = q
    if explicit is not None:
        return explicit > 0
    return bool(wildcard and wildcard > 0)


def gzip_bytes(data: bytes) -> bytes:
    return gzip.compress(data, compresslevel=5)


def status_payload(monitor):
    """Return (raw_json, gzip_bytes) for the current snapshot, cached per snapshot object."""
    snap = monitor.snapshot()
    lock = getattr(monitor, "_status_lock", None)

    def compute():
        cache = getattr(monitor, "_status_bytes", None)
        if not cache or cache.get("snap") is not snap:
            raw = json.dumps(snap, separators=(",", ":"), ensure_ascii=False).encode("utf-8")
            gz = gzip_bytes(raw) if len(raw) > 1200 else b""
            cache = {"snap": snap, "raw": raw, "gz": gz}
            try:
                monitor._status_bytes = cache
            except Exception:
                pass
        return cache["raw"], cache["gz"]

    if lock is not None:
        with lock:
            return compute()
    return compute()


SESSION_COOKIE = "tm_session"
SESSION_TTL = 30 * 24 * 3600


class SessionStore:
    """In-memory browser sessions: random cookie ids that map to an expiry.

    The access token itself is never stored in a cookie; a captured cookie
    only grants access until it expires or the server process restarts.
    """

    def __init__(self, ttl=SESSION_TTL, max_sessions=64):
        self._ttl = ttl
        self._max = max_sessions
        self._items = {}
        self._lock = threading.Lock()

    def create(self):
        sid = secrets.token_urlsafe(32)
        now = time.time()
        with self._lock:
            self._items = {k: v for k, v in self._items.items() if v > now}
            while len(self._items) >= self._max:
                oldest = next(iter(self._items))
                self._items.pop(oldest, None)
            self._items[sid] = now + self._ttl
        return sid

    def valid(self, sid):
        if not sid:
            return False
        now = time.time()
        with self._lock:
            expiry = self._items.get(sid)
            if expiry is None:
                return False
            if expiry <= now:
                self._items.pop(sid, None)
                return False
            return True


def session_cookie_header(sid: str, ttl: int = SESSION_TTL) -> str:
    return f"{SESSION_COOKIE}={sid}; Path=/; HttpOnly; SameSite=Strict; Max-Age={int(ttl)}"


def with_csp_meta(html: bytes, csp: str) -> bytes:
    """Insert a Content-Security-Policy meta tag into a standalone HTML document."""
    escaped = csp.replace("&", "&amp;").replace('"', "&quot;")
    tag = ('<meta http-equiv="Content-Security-Policy" content="' + escaped + '">').encode("utf-8")
    marker = b"<head>"
    idx = html.find(marker)
    if idx == -1:
        return html
    pos = idx + len(marker)
    return html[:pos] + b"\n" + tag + html[pos:]


def origin_allowed(origin: str | None, host_header: str | None, fetch_site: str | None = None) -> bool:
    """Strict same-origin check for POSTs (CSRF and cross-site request guard)."""
    if fetch_site and fetch_site.lower() not in ("same-origin", "none"):
        return False
    if not origin:
        return True
    if origin == "null":
        return False
    try:
        parts = urllib.parse.urlsplit(origin)
    except ValueError:
        return False
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return False
    return parts.netloc.lower() == (host_header or "").strip().lower()


def token_digest(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def digest_matches(candidate_digest: str | None, expected_digest: str) -> bool:
    if not candidate_digest or not expected_digest:
        return False
    return hmac.compare_digest(str(candidate_digest), expected_digest)


def token_matches(candidate: str | None, expected_digest: str) -> bool:
    if not candidate or not expected_digest:
        return False
    return hmac.compare_digest(token_digest(str(candidate)), expected_digest)


def parse_cookies(header: str | None) -> dict[str, str]:
    out: dict[str, str] = {}
    for part in (header or "").split(";"):
        if "=" in part:
            name, value = part.split("=", 1)
            out[name.strip()] = value.strip()
    return out


def unauthorized_html() -> bytes:
    return (
        "<!doctype html><html lang=\"en\"><meta charset=\"utf-8\">"
        "<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">"
        "<title>Token Monitor · access token needed</title>"
        "<body style=\"font:15px/1.6 system-ui,sans-serif;background:#070b14;color:#e9f0ff;padding:28px\">"
        "<h1 style=\"font-size:20px\">Access token needed</h1>"
        "<p>Open <span style=\"font-family:monospace\">http://&lt;this-pc&gt;:&lt;port&gt;/?token=&lt;your-token&gt;</span> "
        "once in this browser. Token Monitor sets a private cookie and removes the token from the address bar.</p>"
        "</body></html>"
    ).encode("utf-8")
