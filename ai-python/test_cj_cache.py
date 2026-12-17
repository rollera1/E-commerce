import os
import tempfile
import time
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from unittest.mock import Mock, patch

from cj_cache import Cache
from providers import ExternalError, Supplier, call

SETTINGS = dict(CJ_ENABLED="true", CJ_API_KEY="synthetic")
AUTH = dict(code=200, data=dict(accessToken="synthetic-token", accessTokenExpiryDate="2099-01-01T00:00:00Z"))
PAGE = dict(code=200, data=dict(content=[]))


class TransportTests(unittest.TestCase):
    def test_diagnostics(self):
        from urllib.error import URLError
        from http.client import IncompleteRead
        for error, name in [(URLError(TimeoutError()),"TIMEOUT"),(URLError("private"),"CONNECT_ERROR"),
                            (IncompleteRead(b"private"),"TRUNCATED_RESPONSE"),
                            (ConnectionResetError(),"CONNECTION_LOST"),(ValueError(),"INVALID_RESPONSE")]:
            with patch("providers.build_opener") as client:
                client.return_value.open.side_effect = error
                with self.assertRaisesRegex(ExternalError, "^"+name+"$"):
                    call("https://example.invalid", {})

    def test_timeout(self):
        with patch("providers.build_opener") as client:
            client.return_value.open.side_effect = TimeoutError()
            with self.assertRaisesRegex(ExternalError, "^TIMEOUT$"):
                call("https://example.invalid", {})

    def test_stop(self):
        for code in (1600201, 1600014, 1600200):
            transport = Mock(return_value=dict(code=code))
            source = Supplier(SETTINGS, transport)
            with self.assertRaisesRegex(ExternalError, f"^CJ_{code}$"):
                source.search("lamp")
            with self.assertRaisesRegex(ExternalError, "CJ_COOLDOWN"):
                source.search("lamp")
            self.assertEqual(transport.call_count, 1)

    @unittest.skipUnless(os.name == "nt", "Windows DPAPI")
    def test_concurrent_workers(self):
        with tempfile.TemporaryDirectory() as root:
            cache = Cache("synthetic", Path(root))
            calls = []
            def transport(url, headers, body):
                calls.append(time.monotonic())
                if body:
                    return AUTH
                self.assertEqual(headers["CJ-Access-Token"], "synthetic-token")
                return PAGE

            with patch("providers.Cache", return_value=cache):
                workers = [Supplier(dict(SETTINGS, shared_cache=True), transport) for _ in range(2)]
                with ThreadPoolExecutor(2) as pool:
                    self.assertEqual(list(pool.map(lambda w: w.search("lamp"), workers)), [[], []])
                self.assertEqual(len(calls), 3)
                self.assertTrue(all(b-a >= 1 for a,b in zip(calls, calls[1:])))
                self.assertNotIn(b"synthetic-token", cache.path.read_bytes())
                cache.path.write_bytes(b"invalid")
                with self.assertRaisesRegex(ExternalError, "CJ_CACHE"):
                    workers[0].search("lamp")
                self.assertEqual(len(calls), 3)
