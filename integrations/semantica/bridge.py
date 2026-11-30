#!/usr/bin/env python3
"""Small, local HTTP bridge to the real Semantica Python API.

No mocked model, generated reference answer, automatic dependency install, or
Explorer mutation is used. See README.md for the versioned wire protocol.
"""
from __future__ import annotations

import argparse
import hashlib
import hmac
import importlib.metadata
import importlib.util
import json
import logging
import os
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from typing import Any
from urllib.parse import parse_qs, urlsplit

from model_runtime import GenerationTimeout, TextGenerationError, run_text_generation

PROTOCOL = "ontology-evaluation/v1"
BRIDGE_VERSION = "1.0.0"
REVIEWED_COMMIT = "084a6d440ed12efbd47e4951887bb43193e2cbaf"
MAX_REQUEST_BYTES = 1_000_000
MAX_DOCUMENT_CHARS = 100_000
MAX_ARTIFACT_CHARS = 250_000
WORK_LOCK = threading.Lock()
LOGGER = logging.getLogger("ontology-evaluation.semantica")


class InputError(ValueError):
    pass


class UnavailableError(RuntimeError):
    pass


def framework_version() -> str | None:
    try:
        return importlib.metadata.version("semantica")
    except importlib.metadata.PackageNotFoundError:
        return None


def graph_generator_class():
    try:
        from semantica.ontology import OntologyGenerator
    except ImportError as exc:
        raise UnavailableError("Semantica ontology module is unavailable; install requirements.txt in this environment.") from exc
    return OntologyGenerator


PROVIDER_SETTINGS = {
    "openai": ("openai", "OPENAI_API_KEY"),
    "anthropic": ("anthropic", "ANTHROPIC_API_KEY"),
    "gemini": ("google.genai", "GOOGLE_API_KEY"),
    "groq": ("groq", "GROQ_API_KEY"),
    "deepseek": ("openai", "DEEPSEEK_API_KEY"),
    "ollama": ("ollama", None),
}


def provider_ready(provider: str) -> bool:
    if provider not in PROVIDER_SETTINGS:
        return False
    module, key = PROVIDER_SETTINGS[provider]
    try:
        installed = importlib.util.find_spec(module) is not None
    except (ImportError, ModuleNotFoundError, ValueError):
        installed = False
    configured = bool(os.environ.get(key)) if key else bool(os.environ.get("SEMANTICA_PROVIDER") == "ollama")
    if provider == "gemini":
        configured = bool(os.environ.get("GOOGLE_API_KEY") or os.environ.get("GEMINI_API_KEY"))
    return installed and configured


def health(configuration: dict[str, str] | None = None) -> dict[str, Any]:
    version = framework_version()
    try:
        graph_generator_class()
        graph_ready = bool(version)
    except Exception:
        graph_ready = False
    provider = os.environ.get("SEMANTICA_PROVIDER", "")
    text_ready = provider_ready(provider) and bool(os.environ.get("SEMANTICA_MODEL", "").strip())
    result: dict[str, Any] = {
        "protocol": PROTOCOL,
        "ok": graph_ready,
        "bridge_version": BRIDGE_VERSION,
        "framework": {"name": "Semantica", "version": version},
        "capabilities": ["graph_to_ontology", "text_to_ontology"],
        "readiness": {"graph_to_ontology": graph_ready, "text_to_ontology": text_ready},
        "message": "Readiness checks installed dependencies and provider configuration only; a successful generation must be verified separately.",
    }
    if configuration is not None:
        unknown = set(configuration) - {"mode", "provider", "model"}
        if unknown:
            raise InputError("Unsupported health configuration keys.")
        mode = configuration.get("mode", "graph_to_ontology")
        if mode not in {"graph_to_ontology", "text_to_ontology"}:
            raise InputError("Unknown generation mode.")
        reasons = [] if graph_ready else ["Semantica ontology module is unavailable."]
        selected_provider = None
        selected_model = None
        if mode == "text_to_ontology":
            selected_provider = configuration.get("provider") or provider
            selected_model = configuration.get("model") or os.environ.get("SEMANTICA_MODEL", "")
            checked_string(selected_provider, "provider", 80, empty=True)
            checked_string(selected_model, "model", 200, empty=True)
            if selected_provider not in PROVIDER_SETTINGS:
                reasons.append("Select a supported model provider.")
            elif not provider_ready(selected_provider):
                reasons.append("Provider SDK or required credentials are unavailable.")
            if not selected_model.strip():
                reasons.append("Specify a model name.")
        result["configuration"] = {"mode": mode, "provider": selected_provider, "model": selected_model, "ready": not reasons, "reasons": reasons}
        result["readiness"][mode] = not reasons
    return result


def checked_string(value: Any, name: str, limit: int, *, empty: bool = False) -> str:
    if not isinstance(value, str) or len(value) > limit or (not empty and not value.strip()):
        raise InputError(f"{name} must be a string of at most {limit} characters.")
    return value


def validate_request(payload: Any) -> tuple[list[dict[str, str]], dict[str, Any], str]:
    if not isinstance(payload, dict) or payload.get("protocol") != PROTOCOL:
        raise InputError(f"Expected protocol {PROTOCOL}.")
    checked_string(payload.get("request_id"), "request_id", 200)
    checked_string(payload.get("input_hash"), "input_hash", 128)
    if not isinstance(payload.get("case"), dict):
        raise InputError("case must be an object.")
    checked_string(payload["case"].get("title"), "case.title", 200)
    documents = payload.get("documents")
    if not isinstance(documents, list) or not 1 <= len(documents) <= 100:
        raise InputError("Provide 1 to 100 frozen input documents.")
    seen: set[str] = set()
    total = 0
    for doc in documents:
        if not isinstance(doc, dict):
            raise InputError("Each document must be an object.")
        doc_id = checked_string(doc.get("id"), "document.id", 200)
        if doc_id in seen:
            raise InputError("Document IDs must be unique.")
        seen.add(doc_id)
        checked_string(doc.get("filename"), "document.filename", 500)
        text = checked_string(doc.get("text"), "document.text", MAX_DOCUMENT_CHARS, empty=True)
        total += len(text)
        digest = hashlib.sha256(text.encode("utf-8")).hexdigest()
        if doc.get("sha256") != digest:
            raise InputError("Document text does not match its SHA-256. Send original UTF-8 bytes without normalization.")
    if total > MAX_DOCUMENT_CHARS:
        raise InputError("Combined input exceeds 100,000 characters.")
    configuration = payload.get("configuration") or {}
    if not isinstance(configuration, dict) or not isinstance(configuration.get("params", {}), dict):
        raise InputError("configuration.params must be an object.")
    params = configuration.get("params", {})
    unknown = set(params) - {"mode", "min_occurrences", "base_uri", "provider", "timeout_ms"}
    if unknown:
        raise InputError("Unsupported Semantica configuration keys: " + ", ".join(sorted(unknown)))
    mode = params.get("mode", "graph_to_ontology")
    if mode not in {"graph_to_ontology", "text_to_ontology"}:
        raise InputError("mode must be graph_to_ontology or text_to_ontology.")
    return documents, configuration, mode


def graph_input(documents: list[dict[str, str]]) -> dict[str, list]:
    combined: dict[str, list] = {"entities": [], "relationships": []}
    identifiers: set[str] = set()
    for doc in documents:
        try:
            # Integrity validation uses the original text; only parsing ignores a leading BOM.
            data = json.loads(doc["text"].removeprefix("\ufeff"))
        except json.JSONDecodeError as exc:
            raise InputError("graph_to_ontology requires every document to contain a JSON object with entities and relationships; no text is silently dropped.") from exc
        if not isinstance(data, dict) or set(data) - {"entities", "relationships", "metadata"}:
            raise InputError("Graph input must contain entities/relationships and optional metadata only.")
        entities, relationships = data.get("entities"), data.get("relationships")
        if not isinstance(entities, list) or not isinstance(relationships, list):
            raise InputError("Both entities and relationships must be arrays.")
        for entity in entities:
            if not isinstance(entity, dict):
                raise InputError("Every entity must be an object.")
            identity = checked_string(entity.get("id"), "entity.id", 500)
            checked_string(entity.get("type"), "entity.type", 200)
            if identity in identifiers:
                raise InputError("Entity IDs must be unique across input documents.")
            identifiers.add(identity)
        for relation in relationships:
            if not isinstance(relation, dict):
                raise InputError("Every relationship must be an object.")
            checked_string(relation.get("type"), "relationship.type", 200)
            checked_string(relation.get("source"), "relationship.source", 500)
            checked_string(relation.get("target"), "relationship.target", 500)
        combined["entities"].extend(entities)
        combined["relationships"].extend(relationships)
    if not combined["entities"]:
        raise InputError("Provide at least one entity; an empty model is not a successful generation.")
    if len(combined["entities"]) > 5000 or len(combined["relationships"]) > 10000:
        raise InputError("Graph input exceeds 5,000 entities or 10,000 relationships.")
    for relation in combined["relationships"]:
        if relation["source"] not in identifiers or relation["target"] not in identifiers:
            raise InputError("Every relationship endpoint must reference an input entity ID.")
    return combined


def artifact(stage: str, title: str, content: str, explanation: str, ids: list[str], fmt: str = "json") -> dict[str, Any]:
    if len(content) > MAX_ARTIFACT_CHARS:
        raise InputError("A generated artifact exceeds 250,000 characters; reduce the input size.")
    return {"stage": stage, "title": title, "format": fmt, "content": content, "explanation": explanation, "source_document_ids": ids, "source_location": "Frozen input documents submitted for this comparison."}


def evaluate(payload: Any) -> dict[str, Any]:
    documents, configuration, mode = validate_request(payload)
    version = framework_version()
    if not version:
        raise UnavailableError("Semantica is not installed in the bridge environment.")
    params = configuration.get("params", {})
    base_uri = params.get("base_uri", "https://example.org/ontology-evaluation/")
    checked_string(base_uri, "base_uri", 1000)
    if not base_uri.startswith(("https://", "http://", "urn:")):
        raise InputError("base_uri must be an HTTP(S) IRI or URN.")
    ids = [doc["id"] for doc in documents]
    started = time.monotonic()
    provider = None
    model = None
    receipt: dict[str, Any] = {}
    if mode == "graph_to_ontology":
        data = graph_input(documents)
        minimum = params.get("min_occurrences", 1)
        if isinstance(minimum, bool) or not isinstance(minimum, int) or not 1 <= minimum <= 1000:
            raise InputError("min_occurrences must be an integer from 1 to 1000.")
        generator = graph_generator_class()(base_uri=base_uri, min_occurrences=minimum)
        # Structural generation only. Do not claim that optional Java reasoners
        # ran or that this proves semantic validity.
        ontology = generator.generate_ontology(data, name=payload["case"].get("title") or "EvaluationOntology", validate=False)
        input_artifact = artifact("parsing", "Semantica 输入图", json.dumps(data, ensure_ascii=False, indent=2), "将本轮各份结构化 JSON 图合并后传给 Semantica；这是图到本体模式，没有执行文档抽取。", ids)
        explanation = "由官方 OntologyGenerator.generate_ontology 生成的原始结果；未使用 LLM，未执行可选的符号推理验证。"
    else:
        provider = params.get("provider") or os.environ.get("SEMANTICA_PROVIDER")
        model = configuration.get("model_name") or os.environ.get("SEMANTICA_MODEL")
        if not isinstance(provider, str) or not provider_ready(provider):
            raise UnavailableError("Text mode requires an installed provider SDK and configured provider credentials (or explicitly configured Ollama).")
        checked_string(model, "model_name or SEMANTICA_MODEL", 200)
        text = "\n\n".join(f"Document: {doc['filename']}\n{doc['text']}" for doc in documents)
        try:
            ontology, receipt = run_text_generation(text=text, provider=provider, model=model, base_uri=base_uri, name=payload["case"].get("title") or "EvaluationOntology", timeout_ms=params.get("timeout_ms", 60_000))
        except ValueError as exc:
            raise InputError(str(exc)) from exc
        input_artifact = artifact("parsing", "Semantica 输入文本", text, "按冻结资料顺序拼接并提交给配置的模型；这是输入整理记录，不代表已验证抽取正确。", ids, "text")
        explanation = "由官方 OntologyEngine.from_text 生成的规范化本体结果；不是完整原始模型响应，尚需按共同规则及人工复核验证。"
    if not isinstance(ontology, dict) or not isinstance(ontology.get("classes"), list) or not isinstance(ontology.get("properties"), list):
        raise RuntimeError("Semantica returned an unexpected ontology shape.")
    if not ontology["classes"]:
        raise InputError("Semantica returned no classes; check the input, thresholds or model response. No successful model was recorded.")
    output = json.dumps(ontology, ensure_ascii=False, indent=2, default=str)
    return {
        "protocol": PROTOCOL,
        "request_id": payload["request_id"],
        "input_hash": payload["input_hash"],
        "artifacts": [input_artifact, artifact("candidates", "Semantica 本体生成结果", output, explanation, ids)],
        "metadata": {
            "framework": "Semantica", "framework_version": version,
            "bridge_version": BRIDGE_VERSION, "reviewed_upstream_commit": REVIEWED_COMMIT,
            "mode": mode, "provider": provider, "model": model, **receipt,
            "elapsed_ms": round((time.monotonic() - started) * 1000),
            "source_document_count": len(documents), "input_hash": payload["input_hash"],
            "semantic_correctness_verified": False,
        },
    }


class Handler(BaseHTTPRequestHandler):
    server_version = "OntologyEvaluationSemanticaBridge/1.0"

    def log_message(self, fmt: str, *args: Any) -> None:
        # Health queries contain configuration; never log arbitrary query values.
        LOGGER.info("%s %s", getattr(self, "command", "?"), urlsplit(getattr(self, "path", "/")).path)

    def reply(self, code: int, body: dict[str, Any]) -> None:
        content = json.dumps(body, ensure_ascii=False, default=str).encode("utf-8")
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(content)))
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()
        try:
            self.wfile.write(content)
        except (BrokenPipeError, ConnectionResetError):
            LOGGER.info("Client disconnected; no response delivered.")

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
            configuration = {key: values[0] for key, values in query.items()} if route.query else None
            self.reply(200, health(configuration))
        except InputError as exc:
            self.reply(422, {"protocol": PROTOCOL, "error": str(exc)})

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
            payload = json.loads(self.rfile.read(size))
            result = evaluate(payload)
            self.reply(200, result)
        except (InputError, json.JSONDecodeError, UnicodeDecodeError) as exc:
            self.reply(422, {"protocol": PROTOCOL, "error": str(exc)})
        except UnavailableError as exc:
            self.reply(503, {"protocol": PROTOCOL, "error": str(exc)})
        except GenerationTimeout as exc:
            self.reply(504, {"protocol": PROTOCOL, "error": str(exc)})
        except TextGenerationError as exc:
            self.reply(502, {"protocol": PROTOCOL, "error": str(exc)})
        except Exception as exc:
            # Provider exceptions may contain request data or credentials. Keep
            # those out of HTTP responses and normal logs.
            LOGGER.error("Generation failed: %s", type(exc).__name__)
            self.reply(500, {"protocol": PROTOCOL, "error": "Semantica generation failed; inspect the configured provider and installed framework."})
        finally:
            WORK_LOCK.release()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    if args.host not in {"127.0.0.1", "localhost", "::1"} and not os.environ.get("OE_BRIDGE_TOKEN"):
        parser.error("Set OE_BRIDGE_TOKEN before binding beyond loopback.")
    os.environ.setdefault("SEMANTICA_DISABLE_PROGRESS", "1")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    readiness = health()
    LOGGER.info("Semantica bridge: version=%s graph_ready=%s text_ready=%s", framework_version(), readiness["readiness"]["graph_to_ontology"], readiness["readiness"]["text_to_ontology"])
    server = ThreadingHTTPServer((args.host, args.port), Handler)
    try:
        LOGGER.info("Listening on http://%s:%s", args.host, args.port)
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
