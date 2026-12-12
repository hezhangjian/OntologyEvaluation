#!/usr/bin/env python3
"""Minimal Staged HTTP adapter example (/before -> /model -> /after).

Usage:
  python3 examples/http_staged_adapter.py --port 18081
Then register a Platform with mode 'http_staged' and baseUrl 'http://127.0.0.1:18081'.
"""

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import uuid

SESSIONS: dict[str, list[dict]] = {}


class StagedAdapterHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path.startswith("/health"):
            self._send_json(200, {"ok": True})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))

        if self.path.startswith("/before"):
            questions = body.get("questions", [])
            self._send_json(
                200,
                {
                    "answers": [
                        {"questionId": q["id"], "answer": "Pre-modeling baseline"}
                        for q in questions
                    ]
                },
            )
            return

        if self.path.startswith("/model"):
            session_id = f"ont_{uuid.uuid4().hex[:8]}"
            SESSIONS[session_id] = body.get("files", [])
            self._send_json(
                200,
                {
                    "sessionId": session_id,
                    "modelingSummary": f"Built ontology session {session_id}",
                },
            )
            return

        if self.path.startswith("/after"):
            session_id = body.get("sessionId")
            questions = body.get("questions", [])
            _files = SESSIONS.get(session_id, body.get("files", []))
            self._send_json(
                200,
                {
                    "answers": [
                        {"questionId": q["id"], "answer": "Post-modeling answer"}
                        for q in questions
                    ]
                },
            )
            return

        self._send_json(404, {"error": "Not found"})

    def _send_json(self, status: int, payload: dict) -> None:
        raw = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=18081)
    args = parser.parse_args()
    print(f"Staged HTTP adapter listening on http://{args.host}:{args.port}")
    HTTPServer((args.host, args.port), StagedAdapterHandler).serve_forever()
