"""Run the pinned upstream extractor with a bounded OpenAI transport."""
from __future__ import annotations

import contextlib
import importlib.metadata
import json
import logging
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import time
from typing import Any

from source_guard import reviewed_imports, verify_source

OPENAI_ENDPOINT = "https://api.openai.com/v1"
MAX_GENERATION_SECONDS = 50.0
MAX_MODEL_CALLS = 2


class GenerationTimeout(RuntimeError):
    pass


class GenerationError(RuntimeError):
    pass


def generation_budget(timeout_ms: Any = 60_000) -> float:
    if isinstance(timeout_ms, bool) or not isinstance(timeout_ms, (int, float)) or not math.isfinite(timeout_ms) or not 100 <= timeout_ms <= 60_000:
        raise ValueError("timeout_ms must be a finite number between 100 and 60,000.")
    return max(0.05, min(MAX_GENERATION_SECONDS, timeout_ms / 1000 - 2))


def record_receipt(response: Any, receipt: dict[str, Any]) -> None:
    """Keep only allowlisted provider fields, never request bodies or headers."""
    receipt["llm_calls"] += 1
    actual = getattr(response, "model", None)
    if isinstance(actual, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}", actual) and not actual.startswith("sk-"):
        if actual not in receipt["actual_models"]:
            receipt["actual_models"].append(actual)
    usage = getattr(response, "usage", None)
    fields = ("prompt_tokens", "completion_tokens", "total_tokens")
    valid = {key: getattr(usage, key, None) for key in fields}
    valid = {key: value for key, value in valid.items() if isinstance(value, int) and not isinstance(value, bool) and value >= 0}
    if len(valid) != len(fields):
        receipt["usage_complete"] = False
    if valid:
        totals = receipt.setdefault("usage", {})
        for key, value in valid.items():
            totals[key] = totals.get(key, 0) + value


class BoundedOpenAI:
    """Replace the provider boundary, preserving upstream prompts and schemas."""

    def __init__(self, client: Any, model: str, deadline: float, clock=time.monotonic):
        self.client, self.model, self.deadline, self.clock = client, model, deadline, clock
        self.attempts = 0
        self.term_validator = None
        self.validated_terms = False
        self.receipt: dict[str, Any] = {"llm_calls": 0, "actual_models": [], "usage_complete": True}

    def factory(self, *, temperature: float = 0, max_tokens: int = 8192, model: str | None = None):
        if model is not None:
            raise GenerationError("The component requested an unsupported model override.")
        return {"max_tokens": min(max_tokens, 4096)}

    def invoke(self, options: dict[str, Any], messages: list[Any], schema: Any):
        remaining = self.deadline - self.clock()
        if remaining <= 0:
            raise GenerationTimeout("The generation deadline expired.")
        if self.attempts >= MAX_MODEL_CALLS:
            raise GenerationError("The component exceeded its two-call budget.")
        self.attempts += 1
        payload = []
        for message in messages:
            role = {"system": "system", "human": "user"}.get(getattr(message, "type", None))
            if role is None or not isinstance(message.content, str):
                raise GenerationError("The component returned an unsupported prompt shape.")
            payload.append({"role": role, "content": message.content})
        # Every request gets the remaining total budget; the SDK never retries.
        response = self.client.with_options(timeout=min(45.0, remaining), max_retries=0).chat.completions.create(
            model=self.model,
            messages=payload,
            max_completion_tokens=options["max_tokens"],
            response_format={"type": "json_schema", "json_schema": {"name": schema.__name__, "schema": schema.model_json_schema(), "strict": False}},
        )
        record_receipt(response, self.receipt)
        choices = getattr(response, "choices", [])
        if len(choices) != 1 or choices[0].finish_reason != "stop":
            raise GenerationError("The provider did not return one complete structured response.")
        message = choices[0].message
        if getattr(message, "refusal", None):
            raise GenerationError("The provider refused this generation.")
        content = getattr(message, "content", None)
        if not isinstance(content, str) or not content.strip():
            raise GenerationError("The provider returned no structured content.")
        try:
            result = schema.model_validate_json(content)
        except Exception:
            raise GenerationError("The provider returned invalid structured content.") from None
        if schema.__name__ == "RawTableTermsResult":
            if self.term_validator is None:
                raise GenerationError("The raw term validation boundary is unavailable.")
            self.term_validator(result)
            self.validated_terms = True
        if self.clock() > self.deadline:
            raise GenerationTimeout("The generation deadline expired.")
        return result


def validate_raw_terms(result: Any, specs: list[Any], normalize_label: Any) -> None:
    """Reject proposals that upstream sanitization would repair or complete."""
    allowed = {spec.source_column for spec in specs}
    assigned: set[str] = set()
    names: set[str] = set()
    if not result.terms:
        raise GenerationError("The model proposed no terms.")
    for term in result.terms:
        name = normalize_label(term.name, fallback="")
        if not name or name in names or not term.attributes:
            raise GenerationError("The model's term proposal requires deterministic fallback or repair.")
        names.add(name)
        for attribute in term.attributes:
            source = attribute.source_column.strip()
            if source not in allowed or source in assigned or not normalize_label(attribute.display_name, fallback=""):
                raise GenerationError("The model's field mapping requires deterministic fallback or repair.")
            assigned.add(source)
    if assigned != allowed:
        raise GenerationError("The model omitted field mappings; deterministic completion is not accepted.")


def extract_with_transport(table: dict[str, Any], transport: BoundedOpenAI, extractor: Any, deterministic: Any) -> dict[str, Any]:
    """Use native deterministic mapping and native extraction without DB calls."""
    specs = deterministic.column_attribute_specs(table["columns"], [])
    original_factory = extractor.get_llm_client
    original_invoke = extractor.invoke_with_structured_output
    original_validator = transport.term_validator
    try:
        transport.term_validator = lambda result: validate_raw_terms(result, specs, extractor._normalize_label)
        extractor.get_llm_client = transport.factory
        extractor.invoke_with_structured_output = transport.invoke
        result = extractor.extract_term(table, {}, specs)
    finally:
        extractor.get_llm_client = original_factory
        extractor.invoke_with_structured_output = original_invoke
        transport.term_validator = original_validator
    if result.fallback_reason is not None or not result.terms:
        raise GenerationError("The upstream component returned a fallback instead of generated terms.")
    if transport.receipt["llm_calls"] != MAX_MODEL_CALLS or not transport.validated_terms:
        raise GenerationError("The upstream component did not complete both model calls.")
    transport.receipt["deterministic_completion_allowed"] = False
    return result.model_dump(mode="json")


def generate_in_worker(payload: dict[str, Any]) -> dict[str, Any]:
    deadline = time.monotonic() + payload["budget_seconds"]
    # Import the installed SDK before exposing any upstream package modules.
    import httpx
    from openai import OpenAI

    root = verify_source()
    with reviewed_imports(root) as source_imports:
        from auto_ontology.semantic import deterministic, term_extractor
        source_imports.validate_loaded()

        # Environment endpoint overrides and proxies cannot reroute this API key.
        http = httpx.Client(follow_redirects=False, trust_env=False, timeout=httpx.Timeout(45, connect=5))
        client = OpenAI(api_key=os.environ["OPENAI_API_KEY"], base_url=OPENAI_ENDPOINT, max_retries=0, http_client=http)
        transport = BoundedOpenAI(client, payload["model"], deadline)
        try:
            result = extract_with_transport(payload["table"], transport, term_extractor, deterministic)
            receipt = {**transport.receipt, "provider_sdk_version": importlib.metadata.version("openai")}
            output = {"result": result, "receipt": receipt}
            if os.environ["OPENAI_API_KEY"] in json.dumps(output, ensure_ascii=False):
                raise GenerationError("The generation result contained credential material.")
            return output
        finally:
            client.close()


def safe_failure(error: BaseException) -> dict[str, Any]:
    failure: dict[str, Any] = {"type": "generation_failed"}
    seen: set[int] = set()
    current: BaseException | None = error
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        status = getattr(current, "status_code", None)
        if isinstance(status, int) and not isinstance(status, bool) and 100 <= status <= 599:
            failure["provider_status"] = status
        if isinstance(current, GenerationTimeout) or "timeout" in type(current).__name__.lower():
            failure["timeout"] = True
        current = current.__cause__ or current.__context__
    return failure


def child_environment() -> dict[str, str]:
    return {
        "PATH": os.defpath,
        "OPENAI_API_KEY": os.environ.get("OPENAI_API_KEY", ""),
        "AUTO_ONTOLOGY_SOURCE": os.environ.get("AUTO_ONTOLOGY_SOURCE", ""),
        "PYTHONNOUSERSITE": "1", "PYTHONDONTWRITEBYTECODE": "1", "PYTHON_DOTENV_DISABLED": "1",
    }


def run_generation(*, table: dict[str, Any], model: str, timeout_ms: Any = 60_000) -> tuple[dict[str, Any], dict[str, Any]]:
    budget = generation_budget(timeout_ms)
    payload = {"table": table, "model": model, "budget_seconds": budget}
    try:
        process = subprocess.run(
            [sys.executable, "-B", str(Path(__file__).resolve())], input=json.dumps(payload, ensure_ascii=False),
            text=True, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, env=child_environment(),
            timeout=budget, check=False,
        )
    except subprocess.TimeoutExpired:
        raise GenerationTimeout("Generation exceeded its local deadline; the local worker stopped. The provider may still be processing an accepted request; verify before retrying.") from None
    try:
        output = json.loads(process.stdout)
    except (ValueError, TypeError):
        raise GenerationError("The generation worker did not return a valid result.") from None
    if process.returncode or not isinstance(output, dict) or not isinstance(output.get("result"), dict):
        failure = output.get("error", {}) if isinstance(output, dict) else {}
        if isinstance(failure, dict) and failure.get("timeout"):
            raise GenerationTimeout("The provider request timed out; automatic retries are disabled.")
        status = failure.get("provider_status") if isinstance(failure, dict) else None
        suffix = f" (provider HTTP {status})" if isinstance(status, int) and not isinstance(status, bool) and 100 <= status <= 599 else ""
        raise GenerationError(f"Auto Ontology generation failed{suffix}; verify the model, credentials and component dependencies.")
    receipt = output.get("receipt")
    if not isinstance(receipt, dict) or receipt.get("llm_calls") != 2 or output["result"].get("fallback_reason") is not None or not output["result"].get("terms"):
        raise GenerationError("The generation receipt did not confirm two successful calls without fallback.")
    receipt.update(generation_timeout_ms=round(budget * 1000), sdk_max_retries=0)
    return output["result"], receipt


def main() -> None:
    logging.disable(logging.CRITICAL)
    try:
        payload = json.load(sys.stdin)
        with contextlib.redirect_stdout(sys.stderr):
            output = generate_in_worker(payload)
        sys.stdout.write(json.dumps(output, ensure_ascii=False))
    except Exception as error:
        sys.stdout.write(json.dumps({"error": safe_failure(error)}))
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
