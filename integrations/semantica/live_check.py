#!/usr/bin/env python3
"""Verify a genuine bridge with synthetic input; text calls require explicit opt-in."""
from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import sys
from urllib.error import HTTPError
from urllib.parse import urlencode, urlsplit
from urllib.request import Request, urlopen
from uuid import uuid4

PROTOCOL = "ontology-evaluation/v1"


def request(url: str, body: dict | None = None) -> dict:
    encoded = json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None
    req = Request(url, data=encoded, headers={"Content-Type": "application/json", "Accept": "application/json"})
    try:
        with urlopen(req, timeout=65) as response:
            return json.load(response)
    except HTTPError as error:
        # The bridge returns sanitized diagnostics, never a raw provider body.
        payload = json.load(error)
        raise RuntimeError(f"Bridge HTTP {error.code}: {payload.get('error', 'request failed')}") from None


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--url", required=True, help="Local bridge base URL")
    parser.add_argument("--mode", choices=("graph_to_ontology", "text_to_ontology"), default="graph_to_ontology")
    parser.add_argument("--provider", default="openai")
    parser.add_argument("--model")
    parser.add_argument("--allow-paid", action="store_true", help="Explicitly authorize one real text-generation request")
    parser.add_argument("--output", type=Path, help="Optional absolute path for the full synthetic-input response")
    args = parser.parse_args()
    url = urlsplit(args.url)
    if url.scheme not in {"http", "https"} or url.hostname not in {"127.0.0.1", "localhost", "::1"} or url.username or url.password or url.query or url.fragment:
        parser.error("Use a loopback HTTP(S) bridge URL without credentials or query parameters.")
    if args.mode == "text_to_ontology" and (not args.allow_paid or not args.model):
        parser.error("Text verification requires --allow-paid and an explicit --model; it may incur provider charges.")
    if args.output and not args.output.is_absolute():
        parser.error("--output must be an absolute path (prefer the system temporary directory).")
    params = {"mode": args.mode}
    health_query = {"mode": args.mode}
    if args.mode == "text_to_ontology":
        params["provider"] = args.provider
        health_query.update(provider=args.provider, model=args.model)
    base = args.url.rstrip("/")
    health = request(base + "/health?" + urlencode(health_query))
    assert health.get("protocol") == PROTOCOL
    assert health.get("configuration", {}).get("ready"), health.get("configuration", {}).get("reasons", "Bridge not ready")
    filename = "maintenance-graph.json" if args.mode == "graph_to_ontology" else "maintenance-text.txt"
    source = (Path(__file__).parent / "fixtures" / filename).read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    payload = {"protocol": PROTOCOL, "request_id": str(uuid4()), "input_hash": digest,
               "case": {"id": "synthetic-live-check", "title": "Synthetic maintenance ontology"},
               "documents": [{"id": "synthetic-document", "filename": filename, "sha256": digest, "text": source.decode("utf-8")}],
               "configuration": {"model_name": args.model, "params": params}}
    result = request(base + "/evaluate", payload)
    assert result.get("protocol") == PROTOCOL
    assert result.get("request_id") == payload["request_id"]
    assert result.get("input_hash") == digest
    candidates = next(item for item in result["artifacts"] if item["stage"] == "candidates")
    assert candidates["source_document_ids"] == ["synthetic-document"]
    ontology = json.loads(candidates["content"])
    assert isinstance(ontology.get("classes"), list) and len(ontology["classes"]) >= 2
    assert isinstance(ontology.get("properties"), list) and ontology["properties"]
    if args.mode == "graph_to_ontology":
        assert any(prop.get("name") == "repairsDevice" for prop in ontology["properties"])
    metadata = result["metadata"]
    assert metadata["mode"] == args.mode
    assert metadata["framework"] == "Semantica" and metadata["framework_version"]
    assert metadata["semantic_correctness_verified"] is False
    if args.mode == "text_to_ontology":
        assert metadata["provider"] == args.provider and metadata["model"] == args.model
        assert metadata["generation_timeout_ms"] < 60_000
        if args.provider == "openai":
            assert metadata["sdk_max_retries"] == 0
    if args.output:
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": "PASS REAL", "metadata": metadata,
                      "class_names": [item.get("name") for item in ontology["classes"]],
                      "property_names": [item.get("name") for item in ontology["properties"]],
                      "scope": "Real framework/provider generation and protocol checks; semantic correctness still requires review."}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    try:
        main()
    except (AssertionError, RuntimeError) as error:
        print(f"FAIL real verification: {error}", file=sys.stderr)
        raise SystemExit(1) from None
