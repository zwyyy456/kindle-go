#!/usr/bin/env python3
"""
Kindle WeRead Beauty - Local Reverse Proxy & Font Server
Zero external dependencies (Python 3 standard library only).

Runs directly on a jailbroken Kindle (KPW1 / Kindle 7 / KPW2-5) OR on a Mac/PC
on the same Wi-Fi (--lan) so even unjailbroken Kindles can use local fonts and
modern TLS offload.

Features:
  - Reverse-proxies https://weread.qq.com (defaulting / -> /wrwebsimplenjlogic/login)
    and https://cdn.weread.qq.com so legacy KPW1 WebKit never hits TLS/CORS errors.
  - Injects weread-beauty-core.js into HTML pages cleanly.
  - Auto-discovers .ttf/.otf fonts in <base_dir>/fonts/ and serves them same-origin.
  - Persists typography settings to <base_dir>/settings.json.
  - Exposes /__wb__/eips-refresh to trigger hardware e-ink full refresh on Kindle.
"""

import argparse
import gzip
import hashlib
import http.server
import json
import os
import re
import socketserver
import ssl
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request

VERSION = "1.0.0"
UPSTREAM_ORIGIN = "https://weread.qq.com"
CDN_ORIGIN = "https://cdn.weread.qq.com"
KINDLE_EINK_UA = (
    "Mozilla/5.0 (X11; U; Linux armv7l like Android; en-us) "
    "AppleWebKit/531.2+ (KHTML, like Gecko) Version/5.0 Safari/533.2+ Kindle/3.0+"
)

HOP_BY_HOP_HEADERS = set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailers",
    "transfer-encoding",
    "upgrade",
    "content-length",
    "content-encoding",
    "content-security-policy",
    "content-security-policy-report-only",
    "strict-transport-security",
    "x-frame-options",
])


class Config:
    base_dir = os.path.dirname(os.path.abspath(__file__))
    fonts_dir = ""
    settings_path = ""
    core_js_path = ""
    ssl_context = None
    verify_ssl = True
    force_eink_ua = True


def build_ssl_context(verify=True):
    if verify:
        ctx = ssl.create_default_context()
        return ctx
    ctx = ssl.create_default_context()
    ctx.check_hostname = False
    ctx.verify_mode = ssl.CERT_NONE
    return ctx


def resolve_core_js(base_dir, explicit_path=""):
    candidates = []
    if explicit_path:
        candidates.append(explicit_path)
    candidates.append(os.path.join(base_dir, "weread-beauty-core.js"))
    candidates.append(os.path.join(base_dir, "..", "..", "core", "weread-beauty-core.js"))
    for p in candidates:
        ap = os.path.abspath(p)
        if os.path.isfile(ap):
            return ap
    return os.path.join(base_dir, "weread-beauty-core.js")


def list_local_fonts(fonts_dir):
    results = []
    if not os.path.isdir(fonts_dir):
        return results
    try:
        names = sorted(os.listdir(fonts_dir))
    except OSError:
        return results

    for fname in names:
        if fname.startswith("."):
            continue
        low = fname.lower()
        if not (low.endswith(".ttf") or low.endswith(".otf")):
            continue
        full = os.path.join(fonts_dir, fname)
        if not os.path.isfile(full):
            continue
        ext = "otf" if low.endswith(".otf") else "ttf"
        display_name = os.path.splitext(fname)[0]
        results.append({
            "name": display_name,
            "file": fname,
            "ext": ext,
            "url": "/__wb__/fonts/" + urllib.parse.quote(fname),
        })
    return results


def ink_fonts(fonts_dir):
    # Only prepared web fonts belong on the positioned ink glyph layer.
    directory = os.path.join(fonts_dir, "ink")
    if not os.path.isdir(directory) or os.path.islink(directory):
        return {}
    files = {}
    for name in sorted(os.listdir(directory)):
        if not re.fullmatch(r"[\w -]{1,48}\.woff", name):
            continue
        path = os.path.join(directory, name)
        if os.path.islink(path) or not os.path.isfile(path):
            continue
        stat = os.stat(path)
        if not 0 < stat.st_size <= 64 * 1024 * 1024:
            continue
        url = "/__wb__/ink-fonts/" + urllib.parse.quote(name) + "?v=" + str(stat.st_mtime_ns)
        files[url] = (name[:-5], path)
    return files


def ink_preamble(fonts_dir):
    faces = [{"name": value[0], "url": url} for url, value in ink_fonts(fonts_dir).items()]
    preamble = ("window.__WB_INK_FONTS__=" + json.dumps(faces) + ";\n").encode("ascii")
    directory = os.path.join(fonts_dir, "ink")
    path = os.path.join(directory, "fzys-v1.table")
    if not os.path.islink(directory) and not os.path.islink(path) and os.path.isfile(path):
        with open(path, "rb") as src:
            table = src.read(62977)
        # Pin the generated table to the same reference as prepare_ink_font.py.
        if hashlib.sha256(table).hexdigest() == "cc81d9e4a52e96f6da6cbd8e8cc25e90452bf8281e0f0ab45b3b48b1ef19cf3e":
            preamble += b'window.__WB_INK_SYSTEM__="' + table + b'";\n'
    return preamble


def ink_font_data(fonts_dir, url):
    item = ink_fonts(fonts_dir).get(url)
    if not item:
        return None
    with open(item[1], "rb") as src:
        data = src.read(64 * 1024 * 1024 + 1)
    return data if data.startswith(b"wOFF") and len(data) <= 64 * 1024 * 1024 else None


def rewrite_cookie_header(raw_cookie):
    parts = [p.strip() for p in raw_cookie.split(";")]
    out = []
    for p in parts:
        low = p.lower()
        if low == "secure":
            continue
        if low.startswith("domain="):
            continue
        if low.startswith("samesite=none"):
            out.append("SameSite=Lax")
            continue
        if p:
            out.append(p)
    return "; ".join(out)


def rewrite_location_header(loc):
    if not loc:
        return loc
    for prefix in (
        "https://weread.qq.com",
        "http://weread.qq.com",
        "https://ink.weread.qq.com",
        "http://ink.weread.qq.com",
    ):
        if loc.startswith(prefix):
            rest = loc[len(prefix):]
            return rest if rest else "/"
    return loc


def rewrite_html_and_inject(html_text):
    # Rewrite CDN and main domain URLs so KPW1 WebKit loads everything over local HTTP
    html_text = html_text.replace("https://cdn.weread.qq.com/", "/__wb__/cdn/")
    html_text = html_text.replace("//cdn.weread.qq.com/", "/__wb__/cdn/")
    html_text = html_text.replace("https://weread.qq.com/", "/")
    html_text = html_text.replace("https://ink.weread.qq.com/", "/")

    inject_tag = '\n<script type="text/javascript" src="/__wb__/core.js"></script>\n'
    if re.search(r"</body>", html_text, flags=re.IGNORECASE):
        html_text = re.sub(
            r"</body>",
            inject_tag + "</body>",
            html_text,
            count=1,
            flags=re.IGNORECASE,
        )
    else:
        html_text += inject_tag
    return html_text


def rewrite_css_urls(css_text):
    css_text = css_text.replace("https://cdn.weread.qq.com/", "/__wb__/cdn/")
    css_text = css_text.replace("//cdn.weread.qq.com/", "/__wb__/cdn/")
    return css_text


class ThreadingHTTPServer(socketserver.ThreadingMixIn, http.server.HTTPServer):
    daemon_threads = True
    allow_reuse_address = True


class WeReadProxyHandler(http.server.BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt, *args):
        sys.stderr.write("[wb] " + (fmt % args) + "\n")

    def send_json(self, code, obj):
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def send_bytes(self, code, data, content_type, cache="no-store"):
        self.send_response(code)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", cache)
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.handle_all("GET")

    def do_POST(self):
        self.handle_all("POST")

    def do_HEAD(self):
        self.handle_all("HEAD")

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Content-Length", "0")
        self.end_headers()

    def handle_all(self, method):
        parsed = urllib.parse.urlsplit(self.path)
        path = parsed.path or "/"

        # --- Internal /__wb__ endpoints ---
        if path == "/__wb__/health":
            self.send_json(200, {"ok": True, "version": VERSION})
            return

        if path == "/__wb__/core.js":
            try:
                with open(Config.core_js_path, "rb") as f:
                    core_bytes = f.read()
                preamble = b'window.__WB_HAS_SERVER__=true;window.__WB_SERVER_PREFIX__="/__wb__";\n'
                self.send_bytes(200, preamble + ink_preamble(Config.fonts_dir) + core_bytes, "application/javascript; charset=utf-8")
            except OSError as exc:
                self.send_bytes(500, ("/* core.js missing: %s */" % exc).encode("utf-8"), "application/javascript; charset=utf-8")
            return

        if path.startswith("/__wb__/ink-fonts/"):
            data = ink_font_data(Config.fonts_dir, self.path)
            if data is None:
                self.send_json(404, {"error": "font not found"})
            else:
                self.send_bytes(200, data, "font/woff", cache="private, max-age=86400")
            return

        if path == "/__wb__/fonts.json":
            self.send_json(200, {"fonts": list_local_fonts(Config.fonts_dir)})
            return

        if path.startswith("/__wb__/fonts/"):
            raw_name = urllib.parse.unquote(path[len("/__wb__/fonts/"):])
            safe_name = os.path.basename(raw_name)
            if not safe_name or safe_name != raw_name:
                self.send_json(400, {"error": "invalid font name"})
                return
            fpath = os.path.join(Config.fonts_dir, safe_name)
            if not os.path.isfile(fpath):
                self.send_json(404, {"error": "font not found"})
                return
            ctype = "font/otf" if safe_name.lower().endswith(".otf") else "font/ttf"
            try:
                with open(fpath, "rb") as f:
                    data = f.read()
                self.send_bytes(200, data, ctype, cache="public, max-age=86400")
            except OSError:
                self.send_json(500, {"error": "read failed"})
            return

        if path == "/__wb__/settings":
            if method == "GET":
                if os.path.isfile(Config.settings_path):
                    try:
                        with open(Config.settings_path, "r", encoding="utf-8") as f:
                            self.send_json(200, json.load(f))
                            return
                    except Exception:
                        pass
                self.send_json(200, {})
                return
            if method == "POST":
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(min(length, 65536)) if length > 0 else b"{}"
                try:
                    obj = json.loads(raw.decode("utf-8"))
                    if not isinstance(obj, dict):
                        raise ValueError("object expected")
                    tmp = Config.settings_path + ".tmp"
                    with open(tmp, "w", encoding="utf-8") as f:
                        json.dump(obj, f, ensure_ascii=False, indent=2)
                    os.replace(tmp, Config.settings_path)
                    self.send_json(200, {"ok": True})
                except Exception as exc:
                    self.send_json(400, {"error": str(exc)})
                return

        if path == "/__wb__/eips-refresh":
            did_eips = False
            if os.path.exists("/usr/sbin/eips"):
                try:
                    subprocess.Popen(
                        ["/usr/sbin/eips", "-f", ""],
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
                    did_eips = True
                except Exception:
                    did_eips = False
            self.send_json(200, {"ok": True, "eips": did_eips})
            return

        if path.startswith("/__wb__/cdn/"):
            cdn_sub = path[len("/__wb__/cdn"):]
            if parsed.query:
                cdn_sub += "?" + parsed.query
            self.proxy_request(method, CDN_ORIGIN + cdn_sub, is_cdn=True)
            return

        # Root redirects straight to WeRead E-Ink HTML login/reader
        if path == "/":
            self.send_response(302)
            self.send_header("Location", "/wrwebsimplenjlogic/login")
            self.send_header("Content-Length", "0")
            self.end_headers()
            return

        upstream_url = UPSTREAM_ORIGIN + self.path
        self.proxy_request(method, upstream_url, is_cdn=False)

    def proxy_request(self, method, upstream_url, is_cdn=False):
        req_body = None
        if method in ("POST", "PUT", "PATCH"):
            length = int(self.headers.get("Content-Length", "0") or "0")
            if length > 0:
                req_body = self.rfile.read(length)

        headers = {}
        for k, v in self.headers.items():
            kl = k.lower()
            if kl in ("host", "accept-encoding", "connection", "proxy-connection", "content-length"):
                continue
            if kl == "referer":
                v = re.sub(r"^https?://[^/]+", UPSTREAM_ORIGIN, v)
            elif kl == "origin":
                v = UPSTREAM_ORIGIN
            headers[k] = v

        # Use Kindle E-Ink UA for /wrwebsimplenjlogic so KPW5 & desktop also get HTML DOM mode
        if Config.force_eink_ua and not is_cdn and "/web/" not in upstream_url:
            headers["User-Agent"] = KINDLE_EINK_UA

        headers["Accept-Encoding"] = "gzip, identity"

        class NoRedirect(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, req, fp, code, msg, hdrs, newurl):
                return None

        opener = urllib.request.build_opener(
            NoRedirect(),
            urllib.request.HTTPSHandler(context=Config.ssl_context),
        )
        req = urllib.request.Request(upstream_url, data=req_body, headers=headers, method=method)

        try:
            resp = opener.open(req, timeout=20)
            status = resp.getcode()
            resp_headers = resp.headers
            raw_data = resp.read() if method != "HEAD" else b""
        except urllib.error.HTTPError as err:
            status = err.code
            resp_headers = err.headers
            raw_data = err.read() if method != "HEAD" else b""
        except ssl.SSLError as ssl_err:
            # On very old Kindle Linux images with outdated CA roots, retry once without strict CA check
            if Config.verify_ssl:
                self.log_message("SSL verify failed (%s); falling back to unverified SSL context for legacy Kindle CA store", ssl_err)
                Config.verify_ssl = False
                Config.ssl_context = build_ssl_context(verify=False)
                self.proxy_request(method, upstream_url, is_cdn=is_cdn)
                return
            self.send_bytes(502, ("SSL error: %s" % ssl_err).encode("utf-8"), "text/plain; charset=utf-8")
            return
        except Exception as exc:
            self.send_bytes(502, ("Proxy error: %s" % exc).encode("utf-8"), "text/plain; charset=utf-8")
            return

        if (resp_headers.get("Content-Encoding") or "").lower() == "gzip" and raw_data:
            try:
                raw_data = gzip.decompress(raw_data)
            except Exception:
                pass

        ctype = resp_headers.get("Content-Type") or "application/octet-stream"
        out_data = raw_data

        if not is_cdn and "text/html" in ctype.lower() and raw_data:
            try:
                text = raw_data.decode("utf-8", errors="replace")
                text = rewrite_html_and_inject(text)
                out_data = text.encode("utf-8")
                ctype = "text/html; charset=utf-8"
            except Exception:
                out_data = raw_data
        elif "text/css" in ctype.lower() and raw_data:
            try:
                text = raw_data.decode("utf-8", errors="replace")
                text = rewrite_css_urls(text)
                out_data = text.encode("utf-8")
            except Exception:
                out_data = raw_data

        self.send_response(status)
        for k, v in resp_headers.items():
            kl = k.lower()
            if kl in HOP_BY_HOP_HEADERS:
                continue
            if kl == "set-cookie":
                continue
            if kl == "location":
                self.send_header("Location", rewrite_location_header(v))
                continue
            if kl == "content-type":
                continue
            self.send_header(k, v)

        # Preserve multiple Set-Cookie headers cleanly
        if hasattr(resp_headers, "get_all"):
            cookies = resp_headers.get_all("Set-Cookie") or []
            for ck in cookies:
                self.send_header("Set-Cookie", rewrite_cookie_header(ck))

        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(out_data)))
        self.end_headers()
        if method != "HEAD" and out_data:
            self.wfile.write(out_data)


def main():
    parser = argparse.ArgumentParser(description="Kindle WeRead Beauty local proxy & font server")
    parser.add_argument("--host", default="127.0.0.1", help="Bind host (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8795, help="Bind port (default: 8795)")
    parser.add_argument("--lan", action="store_true", help="Bind 0.0.0.0 for LAN access from Kindle")
    parser.add_argument("--base-dir", default=os.path.dirname(os.path.abspath(__file__)), help="Directory containing fonts/ and settings.json")
    parser.add_argument("--core-js", default="", help="Path to weread-beauty-core.js")
    parser.add_argument("--no-verify-ssl", action="store_true", help="Disable upstream TLS CA verification (for legacy Kindle CA stores)")
    args = parser.parse_args()

    host = "0.0.0.0" if args.lan else args.host
    Config.base_dir = os.path.abspath(args.base_dir)
    Config.fonts_dir = os.path.join(Config.base_dir, "fonts")
    Config.settings_path = os.path.join(Config.base_dir, "settings.json")
    Config.core_js_path = resolve_core_js(Config.base_dir, args.core_js)
    Config.verify_ssl = not args.no_verify_ssl
    Config.ssl_context = build_ssl_context(verify=Config.verify_ssl)

    os.makedirs(Config.fonts_dir, exist_ok=True)

    server = ThreadingHTTPServer((host, args.port), WeReadProxyHandler)
    sys.stderr.write(
        "[wb] Kindle WeRead Beauty server v%s listening on http://%s:%d (fonts: %d)\n"
        % (VERSION, host, args.port, len(list_local_fonts(Config.fonts_dir)))
    )
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
