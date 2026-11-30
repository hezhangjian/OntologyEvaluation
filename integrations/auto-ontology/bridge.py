#!/usr/bin/env python3
"""Evaluate the real NVIDIA Auto Ontology single-table extraction component."""
from __future__ import annotations

import argparse
import hashlib
import hmac
import importlib.util
import json
import logging
import os
import re
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlsplit

from model_runtime import GenerationError, GenerationTimeout, generation_budget, run_generation
from source_guard import ENTRYPOINT, FRAMEWORK_VERSION, SCOPE, UPSTREAM_COMMIT, verify_source

PROTOCOL = "ontology-evaluation/v1"
BRIDGE_VERSION = "1.0.0"
MAX_REQUEST_BYTES = 1_000_000
MAX_DOCUMENT_CHARS = 100_000
MAX_ARTIFACT_CHARS = 250_000
WORK_LOCK = threading.Lock()
LOGGER = logging.getLogger("ontology-evaluation.auto-ontology")


class InputError(ValueError):
    pass


class UnavailableError(RuntimeError):
    pass


def checked_string(value: Any, name: str, limit: int, *, empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise InputError(f"{name} must be a string of at most {limit} characters.")
    return value


def object_keys(value: Any, allowed: set[str], name: str) -> dict[str, Any]:
    if not isinstance(value, dict) or set(value) - allowed:
        raise InputError(f"{name} must be an object with only the documented fields.")
    return value


def reject_constant(_value: str):
    raise InputError("JSON must not contain non-finite numbers.")


def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise InputError("JSON object keys must be unique.")
        result[key] = value
    return result


def parse_json(text: str) -> Any:
    try:
        return json.loads(text, object_pairs_hook=unique_pairs, parse_constant=reject_constant)
    except (json.JSONDecodeError, UnicodeError):
        raise InputError("Provide valid JSON without a leading BOM.") from None


def schema_input(document: dict[str, Any]) -> dict[str, Any]:
    root = object_keys(parse_json(document["text"]), {"table"}, "Schema root")
    table = object_keys(root.get("table"), {"name", "description", "columns"}, "table")
    checked_string(table.get("name"), "table.name", 200)
    checked_string(table.get("description"), "table.description", 10_000)
    columns = table.get("columns")
    if not isinstance(columns, list) or not 1 <= len(columns) <= 16:
        raise InputError("Provide one table with 1 to 16 columns.")
    seen = set()
    normalized = []
    for raw in columns:
        column = object_keys(raw, {"name", "data_type", "description"}, "column")
        name = checked_string(column.get("name"), "column.name", 200)
        if name != name.strip():
            raise InputError("Column names must not contain leading or trailing whitespace; correct the source JSON.")
        if name.strip() in seen:
            raise InputError("Column names must be unique after trimming whitespace.")
        seen.add(name.strip())
        data_type = checked_string(column.get("data_type"), "column.data_type", 100)
        description = checked_string(column.get("description", ""), "column.description", 4_000, empty=True)
        normalized.append({"name": name, "data_type": data_type, "description": description})
    return {"name": table["name"], "description": table["description"], "columns": normalized}


def checked_model(value: Any, *, empty: bool = False) -> str:
    value = checked_string(value, "model", 200, empty=empty)
    if (value and not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:-]{0,199}", value)) or value.startswith("sk-"):
        raise InputError("Use an official OpenAI model ID without a provider prefix or credential.")
    return value


def health(configuration: dict[str, str] | None = None) -> dict[str, Any]:
    config = object_keys(configuration or {}, {"mode", "provider", "model"}, "Health configuration")
    mode, provider = config.get("mode", "schema_to_terms"), config.get("provider", "openai")
    if mode != "schema_to_terms" or provider != "openai":
        raise InputError("This bridge supports only schema_to_terms with provider openai.")
    model = checked_model(config.get("model", os.environ.get("AUTO_ONTOLOGY_MODEL", "")), empty=True)
    reasons = []
    try:
        verify_source()
    except ValueError:
        reasons.append("The pinned Auto Ontology component source is unavailable or changed.")
    for module in ("openai", "httpx", "pydantic", "langchain_core", "langchain_postgres", "pandas", "psycopg", "sqlalchemy", "requests"):
        try:
            available = importlib.util.find_spec(module) is not None
        except (ValueError, ImportError):
            available = False
        if not available:
            reasons.append(f"Required component dependency is unavailable: {module}.")
    source_ready = not reasons
    if not os.environ.get("OPENAI_API_KEY", "").strip():
        reasons.append("Configure OPENAI_API_KEY in the bridge process.")
    if not model:
        reasons.append("Specify an OpenAI model ID.")
    return {
        "protocol": PROTOCOL, "ok": source_ready, "bridge_version": BRIDGE_VERSION,
        "framework": {"name": "AutoOntology", "version": FRAMEWORK_VERSION, "commit": UPSTREAM_COMMIT},
        "capabilities": ["schema_to_terms"], "readiness": {"schema_to_terms": not reasons},
        "configuration": {"mode": mode, "provider": provider, "model": model, "ready": not reasons, "reasons": reasons},
        "scope": SCOPE, "entrypoint": ENTRYPOINT,
        "message": "Readiness checks local source, dependencies and configuration only; no model request is made. Scope: one table's terms and column mappings.",
    }


def validate_request(payload: Any):
    root = object_keys(payload, {"protocol", "request_id", "input_hash", "case", "documents", "configuration"}, "Request")
    if root.get("protocol") != PROTOCOL:
        raise InputError(f"Expected protocol {PROTOCOL}.")
    checked_string(root.get("request_id"), "request_id", 200)
    checked_string(root.get("input_hash"), "input_hash", 128)
    if not isinstance(root.get("case"), dict):
        raise InputError("case must be an object.")
    documents = root.get("documents")
    if not isinstance(documents, list) or len(documents) != 1 or not isinstance(documents[0], dict):
        raise InputError("Provide exactly one JSON schema document; documents are never merged.")
    document = documents[0]
    checked_string(document.get("id"), "document.id", 200)
    filename = checked_string(document.get("filename"), "document.filename", 500)
    if not filename.lower().endswith(".json"):
        raise InputError("Single-table term extraction requires a .json file.")
    text = checked_string(document.get("text"), "document.text", MAX_DOCUMENT_CHARS)
    if document.get("sha256") != hashlib.sha256(text.encode("utf-8")).hexdigest():
        raise InputError("Document text does not match its SHA-256; send original UTF-8 text.")
    config = object_keys(root.get("configuration") or {}, {"model_name", "params"}, "configuration")
    params = object_keys(config.get("params", {}), {"mode", "provider", "timeout_ms"}, "configuration.params")
    if params.get("mode", "schema_to_terms") != "schema_to_terms" or params.get("provider", "openai") != "openai":
        raise InputError("This bridge supports only schema_to_terms with provider openai.")
    timeout_ms = params.get("timeout_ms", 60_000)
    try:
        generation_budget(timeout_ms)
    except ValueError as error:
        raise InputError(str(error)) from None
    model = checked_model(config.get("model_name") or os.environ.get("AUTO_ONTOLOGY_MODEL", ""))
    return document, schema_input(document), model, timeout_ms


def evaluate(payload: Any) -> dict[str, Any]:
    document, table, model, timeout_ms = validate_request(payload)
    status = health({"mode": "schema_to_terms", "provider": "openai", "model": model})
    if not status["configuration"]["ready"]:
        raise UnavailableError("The pinned component, dependencies or OpenAI configuration are unavailable; inspect bridge health.")
    started = time.monotonic()
    result, receipt = run_generation(table=table, model=model, timeout_ms=timeout_ms)
    content = json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False)
    if len(content) > MAX_ARTIFACT_CHARS:
        raise GenerationError("The generated component output exceeds the artifact limit.")
    secret = os.environ.get("OPENAI_API_KEY", "")
    if secret and secret in content:
        raise GenerationError("The component output contained credential material.")
    return {
        "protocol": PROTOCOL, "request_id": payload["request_id"], "input_hash": payload["input_hash"],
        "artifacts": [{
            "stage": "candidates", "title": "Auto Ontology · 单表术语与字段映射", "format": "json", "content": content,
            "explanation": "调用固定版本 NVIDIA Auto Ontology 官方 extract_term，保留原生 TableTermsResult。仅生成单表术语与字段映射；未执行完整语义编译、跨表关系推断、OWL 生成或查询验证。",
            "source_document_ids": [document["id"]], "source_location": document["filename"],
        }],
        "metadata": {
            **receipt, "framework": "AutoOntology", "framework_version": FRAMEWORK_VERSION,
            "upstream_commit": UPSTREAM_COMMIT, "bridge_version": BRIDGE_VERSION,
            "scope": SCOPE, "entrypoint": ENTRYPOINT, "mode": "schema_to_terms", "provider": "openai", "model": model,
            "elapsed_ms": round((time.monotonic() - started) * 1000), "semantic_correctness_verified": False,
        },
    }


class Handler(BaseHTTPRequestHandler):
    def log_message(self, _format: str, *args: Any) -> None:
        return

    def reply(self, status: int, payload: dict[str, Any]) -> None:
        content = json.dumps(payload, ensure_ascii=False, allow_nan=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def authorized(self) -> bool:
        token = os.environ.get("OE_BRIDGE_TOKEN")
        if token and not hmac.compare_digest(self.headers.get("Authorization", ""), f"Bearer {token}"):
            self.reply(401, {"protocol": PROTOCOL, "error": "Invalid bridge credentials."})
            return False
        return True

    def do_GET(self) -> None:
        if not self.authorized():
            return
        route = urlsplit(self.path)
        if route.path != "/health":
            self.reply(404, {"protocol": PROTOCOL, "error": "Unknown endpoint."})
            return
        try:
            query = parse_qs(route.query, keep_blank_values=True)
            if any(len(values) != 1 for values in query.values()):
                raise InputError("Health parameters must not repeat.")
            self.reply(200, health({key: values[0] for key, values in query.items()}))
        except InputError as error:
            self.reply(422, {"protocol": PROTOCOL, "error": str(error)})

    def do_POST(self) -> None:
        if not self.authorized():
            return
        if self.path != "/evaluate":
            self.reply(404, {"protocol": PROTOCOL, "error": "Unknown endpoint."})
            return
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            size = 0
        if not 0 < size <= MAX_REQUEST_BYTES:
            self.reply(413, {"protocol": PROTOCOL, "error": "Expected Content-Length between 1 and 1,000,000 bytes."})
            return
        if not WORK_LOCK.acquire(blocking=False):
            self.reply(503, {"protocol": PROTOCOL, "error": "Bridge is busy with another generation."})
            return
        try:
            self.connection.settimeout(15)
            payload = parse_json(self.rfile.read(size).decode("utf-8"))
            self.reply(200, evaluate(payload))
        except (InputError, UnicodeError) as error:
            message = str(error) if isinstance(error, InputError) else "Request must contain valid UTF-8 JSON."
            self.reply(422, {"protocol": PROTOCOL, "error": message})
        except UnavailableError as error:
            self.reply(503, {"protocol": PROTOCOL, "error": str(error)})
        except GenerationTimeout as error:
            self.reply(504, {"protocol": PROTOCOL, "error": str(error)})
        except GenerationError as error:
            self.reply(502, {"protocol": PROTOCOL, "error": str(error)})
        except Exception:
            LOGGER.error("Component generation failed.")
            self.reply(500, {"protocol": PROTOCOL, "error": "Component generation failed; inspect local configuration and dependencies."})
        finally:
            WORK_LOCK.release()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8766)
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not os.environ.get("OE_BRIDGE_TOKEN"):
        parser.error("Set OE_BRIDGE_TOKEN before binding beyond loopback.")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    LOGGER.info("AutoOntology component bridge: version=%s scope=%s port=%s", FRAMEWORK_VERSION, SCOPE, args.port)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
