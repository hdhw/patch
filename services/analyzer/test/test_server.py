"""python -m unittest discover services/analyzer/test (needs semgrep on PATH, or SEMGREP_BIN)"""
import json
import os
import re
import sys
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path

os.environ["ANALYZER_TOKEN"] = "test-token-0123456789"
HERE = Path(__file__).parent
sys.path.insert(0, str(HERE.parent))
import server  # noqa: E402


class AnalyzerTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = server.ThreadingHTTPServer(("127.0.0.1", 0), server.Handler)
        threading.Thread(target=cls.http.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()

    def post(self, body, token="test-token-0123456789"):
        req = urllib.request.Request(f"http://127.0.0.1:{self.http.server_port}/scan", json.dumps(body).encode(), {"authorization": f"Bearer {token}"})
        try:
            with urllib.request.urlopen(req, timeout=170) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            with e:
                return e.code, json.load(e)

    def test_rules_match_the_annotated_lines_and_nothing_else(self):
        # Hostile paths: they come back unchanged and never reach the file system.
        files = [{"path": f"../../{p.name}", "content": p.read_text(encoding="utf-8")} for p in sorted((HERE / "fixtures").iterdir())]
        status, body = self.post({"files": files})
        self.assertEqual(status, 200)
        want = {(f["path"], i + 2, m[1]) for f in files for i, line in enumerate(f["content"].split("\n")) if (m := re.search(r"ruleid: ([\w-]+)", line))}
        got = {(r["path"], r["startLine"], r["rule"]) for r in body["results"]}
        self.assertEqual(got, want)
        for r in body["results"]:
            self.assertGreater(len(r["message"].split("\n")), 1, r["rule"])

    def test_refuses_bad_requests(self):
        self.assertEqual(self.post({"files": []}, "wrong")[0], 401)
        self.assertEqual(self.post({"files": [{"path": 1}]})[0], 400)
        self.assertEqual(self.post({"files": []}), (200, {"results": []}))


if __name__ == "__main__":
    unittest.main()
