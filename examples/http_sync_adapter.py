#!/usr/bin/env python3
"""Minimal Sync HTTP Connector adapter example (zero third-party dependencies).

Usage:
  python3 examples/http_sync_adapter.py --port 18080
Then register a Platform bound to Connector 'http' with:
  httpConfig: { "protocol": "sync", "baseUrl": "http://127.0.0.1:18080" }
"""

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
import time


def run_before_modeling(documents: list[dict], question: str) -> str:
    # Replace with your system's baseline (pre-modeling) QA call.
    return f"Baseline answer without ontology for: {question}"


def build_sample_turtle(documents: list[dict]) -> str:
    # Replace with your platform's exported OWL/Turtle/JSON-LD ontology artifact.
    lines = [
        "@prefix : <http://example.org/sync-adapter#> .",
        "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
        "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
        ':DomainArtifact a owl:Class ; rdfs:label "Domain Artifact" ; rdfs:comment "Root modeled concept" .',
    ]
    for idx, doc in enumerate(documents[:8], start=1):
        file_name = str(doc.get("fileName") or doc.get("filename") or f"Source{idx}")
        raw_name = file_name.rsplit(".", 1)[0]
        safe = "".join(ch if ch.isalnum() or ch == "_" else "_" for ch in raw_name) or f"Source{idx}"
        if safe[0].isdigit():
            safe = f"_{safe}"
        lines.append(
            f':{safe} a owl:Class ; rdfs:subClassOf :DomainArtifact ; rdfs:label "{safe}" ; rdfs:comment "Derived from {file_name}" .'
        )
    return "\n".join(lines) + "\n"


def run_after_modeling(documents: list[dict], question: str) -> str:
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
        documents = body.get("documents") or body.get("files", [])
        questions = body.get("qaCases") or body.get("questions", [])

        answers = []
        for q in questions:
            t0 = time.perf_counter()
            before_ans = run_before_modeling(documents, q["question"])
            before_ms = round((time.perf_counter() - t0) * 1000, 1)

            t1 = time.perf_counter()
            after_ans = run_after_modeling(documents, q["question"])
            after_ms = round((time.perf_counter() - t1) * 1000, 1)

            answers.append(
                {
                    "qaPairId": q["id"],
                    "beforeAnswer": before_ans,
                    "afterAnswer": after_ans,
                    "beforeLatencyMs": before_ms,
                    "afterLatencyMs": after_ms,
                }
            )
        self._send_json(
            200,
            {
                "modelingSummary": f"Processed {len(documents)} source document(s)",
                "ontologyFileName": "sync-model.ttl",
                "ontologyText": build_sample_turtle(documents),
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
    print(f"Sync HTTP Connector adapter listening on http://{args.host}:{args.port}")
    HTTPServer((args.host, args.port), SyncAdapterHandler).serve_forever()
