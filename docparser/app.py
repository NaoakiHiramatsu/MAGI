"""magi-docparser: local-only document parsing service for MAGI (standard library HTTP server, JSON in/out).

POST /parse   {"filename": str, "content_base64": str}                      -> normalized document (parsers.py)
POST /select  {"proposal": str, "units": [str], "documents": [doc], "options": {...}} -> per-unit doc context
GET  /healthz

Files are processed in memory only and never stored. Intended to run on an internal Docker network that
only n8n can reach (no outbound internet).
"""
from __future__ import annotations

import base64
import binascii
import json
import logging
import os
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import limits
from parsers import parse_document
from selector import select

log = logging.getLogger("magi-docparser")


class Handler(BaseHTTPRequestHandler):
    server_version = "magi-docparser"
    sys_version = ""

    def log_message(self, fmt: str, *args) -> None:  # no request bodies / file names in logs
        log.info("%s %s", self.command, self.path)

    def _send(self, status: int, obj: dict) -> None:
        body = json.dumps(obj, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:  # noqa: N802
        if self.path == "/healthz":
            self._send(200, {"ok": True})
        else:
            self._send(404, {"error": "not found"})

    def _read_json(self) -> dict | None:
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length <= 0:
            self._send(400, {"error": "empty body"})
            return None
        if length > limits.MAX_REQUEST_BYTES:
            self._send(413, {"error": "request too large"})
            return None
        try:
            obj = json.loads(self.rfile.read(length).decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send(400, {"error": "invalid JSON"})
            return None
        if not isinstance(obj, dict):
            self._send(400, {"error": "JSON object expected"})
            return None
        return obj

    def do_POST(self) -> None:  # noqa: N802
        req = self._read_json()  # always consume the body before answering
        if req is None:
            return
        if self.path not in ("/parse", "/select"):
            self._send(404, {"error": "not found"})
            return
        try:
            if self.path == "/parse":
                raw = str(req.get("content_base64") or "")
                try:
                    data = base64.b64decode(raw, validate=True)
                except (binascii.Error, ValueError):
                    self._send(400, {"error": "content_base64 is not valid base64"})
                    return
                self._send(200, parse_document(str(req.get("filename") or ""), data))
            else:
                units = [str(u) for u in (req.get("units") or [])][:10]
                docs = req.get("documents") if isinstance(req.get("documents"), list) else []
                options = req.get("options") if isinstance(req.get("options"), dict) else {}
                self._send(200, select(str(req.get("proposal") or ""), units, docs, options))
        except Exception:  # noqa: BLE001
            log.exception("request failed")
            self._send(500, {"error": "internal error"})


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    host = os.environ.get("MAGI_DOC_HOST", "0.0.0.0")
    port = int(os.environ.get("MAGI_DOC_PORT", "8000"))
    srv = ThreadingHTTPServer((host, port), Handler)
    log.info("listening on %s:%s", host, port)
    srv.serve_forever()


if __name__ == "__main__":
    main()
