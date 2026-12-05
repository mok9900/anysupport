"""Regression tests for the independent lab, never the vendor protocol."""
import concurrent.futures
import json
import os
import threading
import time
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer

import lab_server


class LabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        import secrets
        cls.token = secrets.token_hex(32)
        os.environ["LAB_TOKEN"] = cls.token
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), lab_server.Handler)
        cls.base = "http://127.0.0.1:%d" % cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(5)
        os.environ.pop("LAB_TOKEN", None)

    def setUp(self):
        with lab_server.lock:
            lab_server.sessions.clear()

    def request(self, path, payload=None, auth=True, raw=None):
        headers = {"Content-Type": "application/json"}
        if auth:
            headers["Authorization"] = "Bearer " + self.token
        data = raw if raw is not None else (
            json.dumps(payload).encode() if payload is not None else None
        )
        req = urllib.request.Request(self.base + path, data=data, headers=headers)
        try:
            response = urllib.request.urlopen(req, timeout=5)
        except urllib.error.HTTPError as exc:
            response = exc
        with response:
            return response.code, json.load(response)

    def issue(self):
        status, data = self.request("/lab/issue", {})
        self.assertEqual(status, 201)
        self.assertRegex(data["test_code"], r"^[0-9]{6}$")
        self.assertEqual(data["expires_in"], 60)
        return data["test_code"]

    def test_health_and_unknown_routes(self):
        self.assertEqual(self.request("/health")[0], 200)
        self.assertEqual(self.request("/unknown")[0], 404)
        self.assertEqual(self.request("/unknown", {})[0], 404)

    def test_unauthorized_requests(self):
        self.assertEqual(self.request("/lab/issue", {}, auth=False)[0], 401)
        self.assertEqual(self.request("/lab/verify", {}, auth=False)[0], 401)

    def test_malformed_body(self):
        for body in (b"[1]", b"{", b"null", b"1"):
            with self.subTest(body=body):
                self.assertEqual(self.request("/lab/issue", raw=body)[0], 400)
        self.assertEqual(self.request("/lab/issue", raw=b" " * 1025)[0], 413)

    def test_verify_rejects_non_string(self):
        for value in (None, 123456, [], {}):
            with self.subTest(value=value):
                self.assertEqual(
                    self.request("/lab/verify", {"test_code": value})[0], 400
                )

    def test_expired_code(self):
        code = self.issue()
        with lab_server.lock:
            lab_server.sessions[code] = time.monotonic() - 1
        self.assertEqual(self.request("/lab/verify", {"test_code": code}),
                         (200, {"valid": False}))

    def test_concurrent_replay(self):
        code = self.issue()
        def verify(_):
            return self.request("/lab/verify", {"test_code": code})
        with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
            results = list(pool.map(verify, range(5)))
        self.assertEqual(sum(result == (200, {"valid": True}) for result in results), 1)
        self.assertEqual(sum(result == (200, {"valid": False}) for result in results), 4)

    def test_capacity_and_expiration_cleanup(self):
        now = time.monotonic()
        with lab_server.lock:
            lab_server.sessions.update({f"{i:06d}": now + 60 for i in range(100)})
        self.assertEqual(self.request("/lab/issue", {})[0], 429)
        with lab_server.lock:
            lab_server.sessions["000000"] = now - 1
        self.issue()


if __name__ == "__main__":
    unittest.main()
