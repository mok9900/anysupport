import json
import os
import secrets
import threading
import time
import unittest
from urllib.request import Request, urlopen
from urllib.error import HTTPError
from http.server import ThreadingHTTPServer
import screen_lab


class ScreenLabTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.token = secrets.token_hex(32)
        os.environ["SCREEN_LAB_TOKEN"] = cls.token
        cls.server = ThreadingHTTPServer(("127.0.0.1", 0), screen_lab.Handler)
        cls.base = "http://127.0.0.1:%d" % cls.server.server_port
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(5)
        os.environ.pop("SCREEN_LAB_TOKEN", None)

    def setUp(self):
        with screen_lab.lock:
            screen_lab.sessions.clear()

    def call(self, path, data, authenticated=True):
        headers = {"Content-Type": "application/json"}
        if authenticated:
            headers["Authorization"] = "Bearer " + self.token
        req = Request(self.base + "/api/" + path, data=json.dumps(data).encode(), headers=headers)
        try:
            response = urlopen(req, timeout=3)
        except HTTPError as exc:
            response = exc
        with response:
            return response.code, json.load(response)

    def create(self):
        status, data = self.call("create", {})
        self.assertEqual(status, 201)
        self.assertRegex(data["code"], r"^[0-9]{6}$")
        return {"code": data["code"], "key": data["key"]}

    def test_interface_served(self):
        with urlopen(self.base + "/", timeout=3) as response:
            self.assertEqual(response.status, 200)
            self.assertIn(b"getDisplayMedia", response.read())

    def test_auth_required(self):
        self.assertEqual(self.call("create", {}, False)[0], 401)

    def test_pair_and_consent_signal(self):
        operator = self.create()
        self.assertFalse(self.call("poll", operator)[1]["joined"])
        status, customer = self.call("join", {"code": operator["code"]})
        self.assertEqual(status, 200)
        self.assertEqual(self.call("join", {"code": operator["code"]})[0], 409)
        self.assertTrue(self.call("poll", operator)[1]["joined"])
        self.assertIsNone(self.call("poll", operator)[1]["signal"])
        self.assertEqual(self.call("poll", {"code": operator["code"], "key": "invalid"})[0], 403)
        offer = {"type": "offer", "sdp": "synthetic-offer"}
        answer = {"type": "answer", "sdp": "synthetic-answer"}
        self.assertEqual(self.call("signal", {**operator, "signal": answer})[0], 409)
        self.assertEqual(self.call("signal", {**operator, "signal": offer})[0], 400)
        self.assertEqual(self.call("signal", {**customer, "signal": offer})[0], 200)
        self.assertEqual(self.call("poll", operator)[1]["signal"], offer)
        self.assertEqual(self.call("signal", {**customer, "signal": offer})[0], 409)
        self.assertEqual(self.call("signal", {**operator, "signal": answer})[0], 200)
        self.assertEqual(self.call("poll", customer)[1]["signal"], answer)
        self.assertEqual(self.call("stop", customer)[0], 200)
        self.assertEqual(self.call("poll", operator)[0], 404)

    def test_expiration(self):
        operator = self.create()
        with screen_lab.lock:
            screen_lab.sessions[operator["code"]]["expires"] = time.monotonic() - 1
        self.assertEqual(self.call("poll", operator)[0], 404)


if __name__ == "__main__":
    unittest.main()
