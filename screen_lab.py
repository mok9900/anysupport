"""Local-only, independent WebRTC signaling; not an AnySupport implementation."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import json
import os
import secrets
import threading
import time

sessions = {}
lock = threading.Lock()
TTL = 300
MAX_SESSIONS = 20


def clean(now):
    for code in list(sessions):
        if sessions[code]["expires"] <= now:
            del sessions[code]


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(8)

    def log_message(self, *args):
        pass

    def send(self, status, data, content_type="application/json"):
        body = json.dumps(data).encode() if content_type == "application/json" else data
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "DENY")
        self.send_header("Referrer-Policy", "no-referrer")
        self.send_header("Content-Security-Policy", "default-src 'self'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; media-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if self.path == "/":
            return self.send(200, Path(__file__).with_name("screen_lab.html").read_bytes(),
                             "text/html; charset=utf-8")
        if self.path == "/health":
            return self.send(200, {"status": "ok", "mode": "independent-screen-lab"})
        self.send(404, {"error": "not found"})

    def do_POST(self):
        if self.path not in ("/api/create", "/api/join", "/api/poll", "/api/signal", "/api/stop"):
            return self.send(404, {"error": "not found"})
        token = os.environ.get("SCREEN_LAB_TOKEN", "")
        header = self.headers.get("Authorization", "")
        if len(token) < 32 or not secrets.compare_digest(header.encode(), ("Bearer " + token).encode()):
            return self.send(401, {"error": "unauthorized"})
        try:
            size = int(self.headers.get("Content-Length", "0"))
            if not 0 <= size <= 65536:
                return self.send(413, {"error": "size"})
            data = json.loads(self.rfile.read(size) or b"{}")
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.send(400, {"error": "invalid request"})
        with lock:
            now = time.monotonic()
            clean(now)
            if self.path == "/api/create":
                if len(sessions) >= MAX_SESSIONS:
                    return self.send(429, {"error": "capacity"})
                code = f"{secrets.randbelow(1000000):06d}"
                while code in sessions:
                    code = f"{secrets.randbelow(1000000):06d}"
                key = secrets.token_urlsafe(32)
                sessions[code] = {"operator": key, "customer": None, "offer": None,
                                  "answer": None, "expires": now + TTL}
                return self.send(201, {"code": code, "key": key, "expires_in": TTL})
            code = data.get("code")
            if not isinstance(code, str) or len(code) != 6 or not code.isascii() or not code.isdigit():
                return self.send(400, {"error": "invalid code"})
            session = sessions.get(code)
            if session is None:
                return self.send(404, {"error": "session unavailable"})
            if self.path == "/api/join":
                if session["customer"] is not None:
                    return self.send(409, {"error": "already joined"})
                key = secrets.token_urlsafe(32)
                session["customer"] = key
                return self.send(200, {"code": code, "key": key})
            key = data.get("key")
            if not isinstance(key, str):
                return self.send(403, {"error": "invalid session key"})
            role = next((r for r in ("operator", "customer") if session[r] and
                         secrets.compare_digest(session[r].encode(), key.encode())), None)
            if role is None:
                return self.send(403, {"error": "invalid session key"})
            if self.path == "/api/stop":
                del sessions[code]
                return self.send(200, {"stopped": True})
            if self.path == "/api/poll":
                return self.send(200, {"joined": session["customer"] is not None,
                                       "signal": session["offer" if role == "operator" else "answer"],
                                       "expires_in": max(0, int(session["expires"] - now))})
            kind = "offer" if role == "customer" else "answer"
            signal = data.get("signal")
            if (not isinstance(signal, dict) or signal.get("type") != kind
                or not isinstance(signal.get("sdp"), str) or len(signal["sdp"]) > 60000):
                return self.send(400, {"error": "invalid signal"})
            if (session["customer"] is None or session[kind] is not None
                    or (kind == "answer" and session["offer"] is None)):
                return self.send(409, {"error": "invalid session state"})
            session[kind] = {"type": kind, "sdp": signal["sdp"]}
            return self.send(200, {"accepted": True})


if __name__ == "__main__":
    if len(os.environ.get("SCREEN_LAB_TOKEN", "")) < 32:
        raise SystemExit("Set a random SCREEN_LAB_TOKEN of at least 32 characters")
    ThreadingHTTPServer(("127.0.0.1", 8081), Handler).serve_forever()
