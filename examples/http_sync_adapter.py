#!/usr/bin/env python3
"""Minimal Sync HTTP adapter example (zero third-party dependencies).

Usage:
  python3 examples/http_sync_adapter.py --port 18080
Then register a Platform with mode 'http_sync' and baseUrl 'http://127.0.0.1:18080'.
"""

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json


def run_before_modeling(files: list[dict], question: str) -> str:
    # Replace with your system's baseline (pre-modeling) QA call.
    return f"Baseline answer without ontology for: {question}"


def run_after_modeling(files: list[dict], question: str) -> str:
    # Replace with your system's ontology modeling + ontology-backed QA call.
    return f"Ontology-backed answer for: {question}"


class SyncAdapterHandler(BaseHTTPRequestHandler):
    def do_GET(self) -> None:
        if self.path.startswith("/health"):
            self._send_json(200, {"ok": True})
            return
        self._send_json(404, {"error": "Not found"})

    def do_POST(self) -> None:
        if not self.path.startswith("/evaluate"):
            self._send_json(404, {"error": "Not found"})
            return

        length = int(self.headers.get("Content-Length", "0"))
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        files = body.get("files", [])
        questions = body.get("questions", [])

        answers = [
            {
                "questionId": q["id"],
                "beforeAnswer": run_before_modeling(files, q["question"]),
                "afterAnswer": run_after_modeling(files, q["question"]),
            }
            for q in questions
        ]
        self._send_json(
            200,
            {
                "modelingSummary": f"Processed {len(files)} source file(s)",
                "answers": answers,
            },
        )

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
    parser.add_argument("--port", type=int, default=18080)
    args = parser.parse_args()
    print(f"Sync HTTP adapter listening on http://{args.host}:{args.port}")
    HTTPServer((args.host, args.port), SyncAdapterHandler).serve_forever()
