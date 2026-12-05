from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json, secrets, time, threading, os

# Independent lab protocol. Not an AnySupport implementation.
sessions = {}
lock = threading.Lock()
class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass
    def reply(self, status, data):
        body = json.dumps(data).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)
    def do_GET(self):
        if self.path == "/health":
            return self.reply(200, {"status":"ok","mode":"synthetic-lab"})
        self.reply(404, {"error":"unknown endpoint"})
    def do_POST(self):
        if self.path not in ("/lab/issue", "/lab/verify"):
            return self.reply(404, {"error":"unknown endpoint"})
        if not secrets.compare_digest(self.headers.get("Authorization",""), "Bearer "+os.environ["LAB_TOKEN"]):
            return self.reply(401, {"error":"unauthorized"})
        try:
            size = int(self.headers.get("Content-Length","0"))
            if not 0 <= size <= 1024:
                return self.reply(413, {"error":"size"})
            data = json.loads(self.rfile.read(size) or b"{}")
            if not isinstance(data, dict):
                raise ValueError()
        except (ValueError, UnicodeError):
            return self.reply(400, {"error":"invalid JSON"})
        with lock:
            now = time.monotonic()
            for k in list(sessions):
                if sessions[k] <= now:
                    del sessions[k]
            if self.path == "/lab/issue":
                if len(sessions) >= 100:
                    return self.reply(429, {"error":"capacity"})
                code = f"{secrets.randbelow(1000000):06d}"
                while code in sessions:
                    code = f"{secrets.randbelow(1000000):06d}"
                sessions[code] = now + 60
                return self.reply(201, {"test_code":code,"expires_in":60})
            code = data.get("test_code")
            if not isinstance(code,str):
                return self.reply(400, {"error":"invalid test code"})
            valid = sessions.pop(code, None) is not None
            return self.reply(200, {"valid":valid})
if __name__ == "__main__":
    if len(os.environ.get("LAB_TOKEN","")) < 32:
        raise SystemExit("Set a random LAB_TOKEN of at least 32 characters")
    ThreadingHTTPServer(("127.0.0.1",8080), Handler).serve_forever()
