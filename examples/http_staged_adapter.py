#!/usr/bin/env python3
"""Minimal Staged HTTP Connector adapter example (/before -> /model -> /after).

Usage:
  python3 examples/http_staged_adapter.py --port 18081
Then register a Platform bound to Connector 'http' with:
  httpConfig: { "protocol": "staged", "baseUrl": "http://127.0.0.1:18081" }
"""

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import time
import uuid

SESSIONS: dict[str, list[dict]] = {}

SAMPLE_ONTOLOGY_TTL = """@prefix : <http://example.org/generated#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

:DomainEntity a owl:Class ; rdfs:label "Domain Entity" ; rdfs:comment "Root generated concept." .
:BusinessRecord a owl:Class ; rdfs:subClassOf :DomainEntity ; rdfs:label "Business Record" ; rdfs:comment "Operational record." .
"""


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
            t0 = time.perf_counter()
            questions = body.get("qaCases") or body.get("questions", [])
            elapsed_ms = max(1, round((time.perf_counter() - t0) * 1000))
            self._send_json(
                200,
                {
                    "answers": [
                        {
                            "qaPairId": q["id"],
                            "answer": "Pre-modeling baseline",
                            "latencyMs": elapsed_ms,
                        }
                        for q in questions
                    ]
                },
            )
            return

        if self.path.startswith("/model"):
            session_id = f"ont_{uuid.uuid4().hex[:8]}"
            documents = body.get("documents") or body.get("files", [])
            SESSIONS[session_id] = documents
            self._send_json(
                200,
                {
                    "sessionId": session_id,
                    "modelingSummary": f"Built ontology session {session_id}",
                    "ontologyFileName": "generated-ontology.ttl",
                    "ontologyText": SAMPLE_ONTOLOGY_TTL,
                },
            )
            return

        if self.path.startswith("/after"):
            t0 = time.perf_counter()
            session_id = body.get("sessionId")
            questions = body.get("qaCases") or body.get("questions", [])
            _docs = SESSIONS.get(session_id, body.get("documents") or body.get("files", []))
            elapsed_ms = max(1, round((time.perf_counter() - t0) * 1000))
            self._send_json(
                200,
                {
                    "answers": [
                        {
                            "qaPairId": q["id"],
                            "answer": "Post-modeling answer",
                            "latencyMs": elapsed_ms,
                        }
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
    print(f"Staged HTTP Connector adapter listening on http://{args.host}:{args.port}")
    HTTPServer((args.host, args.port), StagedAdapterHandler).serve_forever()
