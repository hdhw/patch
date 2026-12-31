"""Runs Semgrep on files sent over HTTP. It only parses them: nothing from a repository is ever executed."""
import hmac
import json
import os
import signal
import subprocess
import sys
import tempfile
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path, PurePosixPath

TOKEN = os.environ.get("ANALYZER_TOKEN", "")
SEMGREP = os.environ.get("SEMGREP_BIN", "semgrep")
RULES = Path(__file__).parent / "rules"
MAX_BODY, MAX_FILES, SCAN_SECONDS = 48 * 1024 * 1024, 1000, 150
SLOTS = threading.BoundedSemaphore(int(os.environ.get("ANALYZER_CONCURRENCY", "2")))
SEVERITIES = {"critical", "high", "medium", "low", "info"}


def scan(files):
    with tempfile.TemporaryDirectory(prefix="scan-") as tmp:
        names = {}
        for i, f in enumerate(files):
            # The given path is only used for its extension, so it cannot point outside the directory.
            ext = PurePosixPath(f["path"]).suffix[:12]
            name = f"f{i}{ext if ext[1:].isalnum() else ''}"
            names[name] = f["path"]
            (Path(tmp) / name).write_text(f["content"], encoding="utf-8", errors="replace", newline="")
        cmd = [SEMGREP, "scan", "--config", str(RULES), "--json", "--quiet", "--metrics=off", "--disable-version-check", "--no-git-ignore",
               "--timeout", "8", "--timeout-threshold", "2", "--max-target-bytes", "1000000", "--max-memory", "1500", "--jobs", "2", "."]
        env = {k: v for k, v in os.environ.items() if k in ("PATH", "SYSTEMROOT", "LANG")}
        # Semgrep starts child processes. A group of its own lets all of them be stopped together.
        proc = subprocess.Popen(cmd, cwd=tmp, env={**env, "HOME": tmp, "USERPROFILE": tmp, "TMPDIR": tmp, "PYTHONUTF8": "1"},
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=os.name == "posix")
        try:
            out, err = proc.communicate(timeout=SCAN_SECONDS)
        except subprocess.TimeoutExpired:
            os.killpg(proc.pid, signal.SIGKILL) if os.name == "posix" else proc.kill()
            proc.communicate()
            raise
        if proc.returncode not in (0, 1):
            raise RuntimeError(f"semgrep exited with {proc.returncode}: {err.decode(errors='replace')[-500:]}")
        results = []
        for r in json.loads(out)["results"]:
            meta = r["extra"].get("metadata", {})
            severity = meta.get("severity", "medium")
            results.append({
                "rule": r["check_id"].split(".")[-1], "path": names[Path(r["path"]).name], "startLine": r["start"]["line"], "endLine": r["end"]["line"],
                "message": r["extra"]["message"].strip(), "severity": severity if severity in SEVERITIES else "medium", "category": meta.get("category", "security"), "cwe": meta.get("cwe"),
            })
        return results


class Handler(BaseHTTPRequestHandler):
    server_version, sys_version, timeout = "analyzer", "", 60

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):
        self.reply(200, {"ok": True}) if self.path == "/healthz" else self.reply(404, {"error": "not found"})

    def do_POST(self):
        self.close_connection = True
        if self.path != "/scan":
            return self.reply(404, {"error": "not found"})
        if not hmac.compare_digest(self.headers.get("authorization", "").encode(), f"Bearer {TOKEN}".encode()):
            return self.reply(401, {"error": "unauthorized"})
        length = self.headers.get("content-length", "")
        if not length.isdigit() or int(length) > MAX_BODY:
            return self.reply(413, {"error": "too large"})
        try:
            files = json.loads(self.rfile.read(int(length)))["files"]
            if not isinstance(files, list) or len(files) > MAX_FILES or not all(isinstance(f["path"], str) and isinstance(f["content"], str) for f in files):
                raise ValueError
        except (ValueError, KeyError, TypeError):
            return self.reply(400, {"error": "expected {files: [{path, content}]}"})
        if not SLOTS.acquire(timeout=120):
            return self.reply(503, {"error": "busy"})
        try:
            self.reply(200, {"results": scan(files) if files else []})
        except Exception as e:
            print(f"scan failed: {e}", file=sys.stderr, flush=True)
            self.reply(500, {"error": "scan failed"})
        finally:
            SLOTS.release()

    def log_message(self, *_):
        pass


if __name__ == "__main__":
    if len(TOKEN) < 16:
        sys.exit("ANALYZER_TOKEN must have at least 16 characters")
    server = ThreadingHTTPServer((os.environ.get("ANALYZER_HOST", "0.0.0.0"), int(os.environ.get("ANALYZER_PORT", "8080"))), Handler)
    signal.signal(signal.SIGTERM, lambda *_: threading.Thread(target=server.shutdown).start())
    print("analyzer ready", flush=True)
    server.serve_forever()
