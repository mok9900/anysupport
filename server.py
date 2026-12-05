"""Independent connectivity lab; not an AnySupport authentication server."""
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
import secrets
import hmac
import time

class Handler(BaseHTTPRequestHandler):
    protocol_version = "HTTP/1.1"
    def log_message(self, *args):
        pass
    def respond(self, status, payload):
        data = json.dumps(payload).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Connection", "close")
        self.end_headers()
        self.wfile.write(data)
        self.close_connection = True
    def do_GET(self):
        if self.path == "/health" or self.path == "/":
            self.respond(200, {"status": "ok", "service": "independent-connectivity-lab", "authentication": False})
        else:
            self.respond(404, {"error": "unsupported"})
    def do_POST(self):
        # Deliberately do not read, store, or log submitted data.
        self.respond(405, {"error": "authentication unavailable"})
    def do_PUT(self):
        self.do_POST()
    def do_PATCH(self):
        self.do_POST()
    def do_DELETE(self):
        self.do_POST()

if __name__ == "__main__":
    ThreadingHTTPServer(("127.0.0.1", int(os.environ.get("PORT", "8080"))), Handler).serve_forever()
