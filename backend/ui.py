"""Serve only a fixed, in-memory Vite build on a private loopback origin."""
from contextlib import contextmanager
from html.parser import HTMLParser
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import secrets
import threading

TYPES = {".html": "text/html; charset=utf-8", ".js": "text/javascript",
         ".ico": "image/x-icon",
         ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png",
         ".woff2": "font/woff2", ".webp": "image/webp", ".jpg": "image/jpeg"}
POLICY = ("default-src 'none'; script-src 'self'; img-src 'self' data:; "
          "style-src 'self' 'unsafe-inline'; font-src 'self'; base-uri 'none'; "
          "frame-ancestors 'none'; form-action 'none'")


def bundle(root):
    files = {}
    base = root.resolve(strict=True)
    if base != root.absolute():
        raise ValueError("Invalid dist path")
    for path in [base / "index.html", *(base / "assets").rglob("*")]:
        if path.is_file() and path.suffix in TYPES and (path.suffix != ".html" or path.parent == base):
            if path.resolve(strict=True) != path:
                raise ValueError("Invalid UI asset")
            files[path.relative_to(base).as_posix()] = TYPES[path.suffix], path.read_bytes()
    return files


def verify_build(root):
    files = bundle(root / "dist")
    icons = []

    class Head(HTMLParser):
        def handle_starttag(self, tag, attrs):
            link = dict(attrs)
            if tag == "link" and link.get("rel") == "icon":
                icons.append(link.get("href", "").removeprefix("./"))

    Head().feed(files["index.html"][1].decode("utf-8"))
    expected = (root / "assets/icons/universe-box.ico").read_bytes()
    if len(icons) != 1 or files.get(icons[0]) != (TYPES[".ico"], expected):
        raise ValueError("Missing or stale favicon in dist")


@contextmanager
def serve(root):
    files = bundle(root)
    files["bootstrap.html"] = TYPES[".html"], b"<!doctype html><title>Universe Box</title>"
    prefix = "/" + secrets.token_hex(24) + "/"

    class Local(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            key = self.path[len(prefix):]
            if self.headers.get("Host") != host or not self.path.startswith(prefix) or key not in files:
                self.send_error(404)
                return
            mime, data = files[key]
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Content-Security-Policy", POLICY)
            self.send_header("Referrer-Policy", "no-referrer")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)

    with ThreadingHTTPServer(("127.0.0.1", 0), Local) as server:
        host = f"127.0.0.1:{server.server_port}"
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield f"http://{host}{prefix}index.html"
        finally:
            server.shutdown()
            thread.join()

