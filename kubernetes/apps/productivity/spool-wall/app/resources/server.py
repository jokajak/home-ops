"""Spool Wall: a read-only wall of your Spoolman spools, small enough to take in at a glance.

Serves the page files beside it and one JSON endpoint that reads the spool list
from Spoolman. It never writes to Spoolman. Standard library only.

Settings (environment variables):
  SPOOLMAN_URL   where this server reaches Spoolman, e.g. http://spoolman:8000 (required)
  SPOOLMAN_LINK  where your browser reaches Spoolman, for the "Open in Spoolman"
                 links; defaults to SPOOLMAN_URL
  BASE_PATH      set to e.g. /wall to serve under a sub-path of another site
  PORT           defaults to 8080
"""

from __future__ import annotations

import json
import logging
import os
import signal
import sys
import threading
import time
import urllib.request
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

HERE = Path(__file__).absolute().parent  # not resolve(): Kubernetes swaps the folder behind a mounted ConfigMap
FILES = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/wall.js": ("wall.js", "text/javascript; charset=utf-8"),
    "/app.js": ("app.js", "text/javascript; charset=utf-8"),
    "/icon.svg": ("icon.svg", "image/svg+xml"),
}
CACHE_SECONDS = 5
TIMEOUT_SECONDS = 10

log = logging.getLogger("spool-wall")


def http_url(name: str, value: str) -> str:
    """Return the address without a trailing slash, or exit if it isn't one."""
    value = value.strip().rstrip("/")
    parts = urlsplit(value)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        sys.exit(f"{name} must be an http:// or https:// address, got {value!r}")
    return value


def trim(spool: dict) -> dict:
    """Keep only what the wall shows, and settle Spoolman's optional fields."""
    filament = spool.get("filament") or {}
    hexes = filament.get("multi_color_hexes") or filament.get("color_hex") or ""
    return {
        "id": spool["id"],
        "filament": filament.get("id"),
        "name": filament.get("name") or "",
        "vendor": (filament.get("vendor") or {}).get("name") or "",
        "material": filament.get("material") or "",
        "colors": [c.strip().lstrip("#") for c in hexes.split(",") if c.strip()],
        "direction": filament.get("multi_color_direction"),
        "remaining": spool.get("remaining_weight"),
        "full": spool.get("initial_weight") or filament.get("weight"),
        "location": spool.get("location") or "",
        "archived": bool(spool.get("archived")),
        "last_used": spool.get("last_used"),
    }


class Spoolman:
    """Reads the spool list, at most once every CACHE_SECONDS however many pages are open."""

    def __init__(self, url: str) -> None:
        self.url = f"{url}/api/v1/spool?allow_archived=true"
        self.lock = threading.Lock()
        self.read_at = float("-inf")
        self.spools: list[dict] = []

    def list(self) -> list[dict]:
        with self.lock:
            if time.monotonic() - self.read_at >= CACHE_SECONDS:
                with urllib.request.urlopen(self.url, timeout=TIMEOUT_SECONDS) as response:
                    self.spools = [trim(spool) for spool in json.load(response)]
                self.read_at = time.monotonic()
            return self.spools


def make_handler(spoolman: Spoolman, link: str, base: str) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"

        def do_GET(self) -> None:  # noqa: N802 (name set by http.server)
            path = urlsplit(self.path).path
            if path == "/healthz":
                self.reply(HTTPStatus.OK, b"ok", "text/plain")
            elif base and path == base:
                self.reply(HTTPStatus.MOVED_PERMANENTLY, b"", "text/plain", {"Location": f"{base}/"})
            elif not path.startswith(f"{base}/"):
                self.reply(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")
            elif (path := path[len(base) :]) == "/api/spools":
                self.spools()
            elif path in FILES:
                name, kind = FILES[path]
                self.reply(HTTPStatus.OK, (HERE / name).read_bytes(), kind)
            else:
                self.reply(HTTPStatus.NOT_FOUND, b"Not found", "text/plain")

        do_HEAD = do_GET  # noqa: N815

        def spools(self) -> None:
            try:
                status, body = HTTPStatus.OK, {"link": link, "spools": spoolman.list()}
            except (OSError, ValueError, KeyError, TypeError) as error:
                # URLError and timeouts are OSErrors; the rest is an answer that isn't Spoolman's.
                log.warning("Couldn't read %s: %s", spoolman.url, error)
                status, body = HTTPStatus.BAD_GATEWAY, {"error": "Spoolman can't be reached"}
            self.reply(status, json.dumps(body).encode(), "application/json")

        def reply(self, status: HTTPStatus, body: bytes, kind: str, extra: dict | None = None) -> None:
            self.send_response(status)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-cache")
            self.send_header("X-Content-Type-Options", "nosniff")
            self.send_header(
                "Content-Security-Policy",
                "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; "
                "base-uri 'none'; form-action 'none'",
            )
            for name, value in (extra or {}).items():
                self.send_header(name, value)
            self.end_headers()
            if self.command != "HEAD":
                self.wfile.write(body)

        def log_message(self, *_args: object) -> None:
            """Stay quiet: every open page asks every few seconds."""

    return Handler


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    url = http_url("SPOOLMAN_URL", os.environ.get("SPOOLMAN_URL", ""))
    link = http_url("SPOOLMAN_LINK", os.environ.get("SPOOLMAN_LINK") or url)
    base = "/" + os.environ.get("BASE_PATH", "").strip("/ ")
    port = int(os.environ.get("PORT") or 8080)
    server = ThreadingHTTPServer(("", port), make_handler(Spoolman(url), link, base.rstrip("/")))
    server.daemon_threads = True
    # As process 1 in a container, Python ignores the stop signal unless told otherwise.
    signal.signal(signal.SIGTERM, lambda *_: sys.exit(0))
    log.info("Spool Wall on port %s, reading %s", port, url)
    server.serve_forever()


if __name__ == "__main__":
    main()
