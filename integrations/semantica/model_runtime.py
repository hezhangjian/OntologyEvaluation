"""Bound real text generation without changing the installed Semantica package."""
from __future__ import annotations

import contextlib
import json
import importlib.metadata
import math
import os
from pathlib import Path
import re
import subprocess
import sys
from typing import Any

MAX_GENERATION_SECONDS = 50.0


class GenerationTimeout(RuntimeError):
    pass


class TextGenerationError(RuntimeError):
    pass


def generation_budget(timeout_ms: Any = 60_000) -> tuple[float, float]:
    if isinstance(timeout_ms, bool) or not isinstance(timeout_ms, (int, float)) or not math.isfinite(timeout_ms):
        raise ValueError("timeout_ms must be a finite number.")
    # Leave time for HTTP serialization before the Node adapter's deadline.
    wall = max(0.05, min(MAX_GENERATION_SECONDS, min(60_000, max(100, timeout_ms)) / 1000 - 2))
    return wall, max(0.05, wall - 5)


def capture_receipt(response: Any, receipt: dict[str, Any]) -> None:
    """Keep only provider-returned model and numeric usage, never headers/prompts."""
    if not response.is_success:
        return
    try:
        data = json.loads(response.read())
        if not isinstance(data, dict):
            return
        actual = data.get("model")
        if isinstance(actual, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._:/-]{0,199}", actual) and not actual.startswith("sk-"):
            receipt["actual_model"] = actual
        usage = data.get("usage")
        if isinstance(usage, dict):
            recorded = {
                name: usage[name] for name in ("prompt_tokens", "completion_tokens", "total_tokens")
                if isinstance(usage.get(name), int) and not isinstance(usage[name], bool) and usage[name] >= 0
            }
            if recorded:
                receipt["usage"] = recorded
    except (ValueError, TypeError):
        # Missing diagnostics must not replace a valid framework result.
        pass


def prepare_text_engine(payload: dict[str, Any]) -> tuple[Any, Any, dict[str, Any]]:
    import httpx
    from semantica.ontology import OntologyEngine

    provider = payload["provider"]
    receipt: dict[str, Any] = {}
    engine = OntologyEngine(provider=None, model=payload["model"], base_uri=payload["base_uri"])
    options: dict[str, Any] = {"use_pool": False}
    if provider == "openai" and os.environ.get("OPENAI_BASE_URL"):
        # Pass the endpoint through Semantica too, so its JSON-mode capability
        # handling agrees with the SDK's environment-derived endpoint.
        options["base_url"] = os.environ["OPENAI_BASE_URL"]
    engine.llm.set_provider(provider, model=payload["model"], **options)
    implementation = engine.llm.provider
    original_client = getattr(implementation, "client", None)
    client = original_client
    if provider in {"openai", "deepseek", "groq"}:
        if original_client is None or not hasattr(original_client, "with_options"):
            raise TextGenerationError("The selected provider SDK does not support bounded client options.")
        timeout = httpx.Timeout(payload["sdk_timeout_seconds"], connect=min(5, payload["sdk_timeout_seconds"]))
        transport = httpx.Client(timeout=timeout, follow_redirects=False, event_hooks={"response": [lambda response: capture_receipt(response, receipt)]})
        client = original_client.with_options(timeout=timeout, max_retries=0, http_client=transport)
        original_client.close()
        implementation.client = client
    if provider == "openai":
        receipt["provider_sdk_version"] = importlib.metadata.version("openai")
    return engine, client, receipt


def generate_in_worker(payload: dict[str, Any]) -> dict[str, Any]:
    engine, client, receipt = prepare_text_engine(payload)
    try:
        # Omitting provider here preserves the explicitly configured, unpooled
        # instance; passing it again would make from_text replace that instance.
        ontology = engine.from_text(payload["text"], base_uri=payload["base_uri"], name=payload["name"])
        return {"ontology": ontology, "receipt": receipt}
    finally:
        if client is not None and hasattr(client, "close"):
            client.close()


def safe_failure(error: BaseException) -> dict[str, Any]:
    """Provider messages may contain private input; report only type/status."""
    current: BaseException | None = error
    seen: set[int] = set()
    failure: dict[str, Any] = {"type": type(error).__name__}
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        status = getattr(current, "status_code", None)
        if isinstance(status, int) and 100 <= status <= 599:
            failure["provider_status"] = status
        if "timeout" in type(current).__name__.lower():
            failure["timeout"] = True
        current = current.__cause__ or current.__context__
    return failure


def run_text_generation(*, text: str, provider: str, model: str, base_uri: str, name: str, timeout_ms: Any = 60_000) -> tuple[dict[str, Any], dict[str, Any]]:
    wall, sdk = generation_budget(timeout_ms)
    payload = {"text": text, "provider": provider, "model": model, "base_uri": base_uri, "name": name, "sdk_timeout_seconds": sdk}
    try:
        result = subprocess.run(
            [sys.executable, "-B", str(Path(__file__).resolve())],
            input=json.dumps(payload, ensure_ascii=False), text=True, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, timeout=wall, check=False,
        )
    except subprocess.TimeoutExpired:
        # subprocess.run kills and waits for the child, releasing local work.
        # The remote provider may still be executing an already accepted call.
        raise GenerationTimeout("Text generation exceeded its local deadline; the local worker stopped. The provider may still be processing the request; check before retrying.") from None
    try:
        output = json.loads(result.stdout)
    except (ValueError, TypeError):
        raise TextGenerationError("The text-generation worker did not return a valid result.") from None
    if result.returncode or not isinstance(output, dict) or "ontology" not in output:
        failure = output.get("error", {}) if isinstance(output, dict) else {}
        if failure.get("timeout"):
            raise GenerationTimeout("The provider request timed out; automatic retries are disabled. Check the remote request before retrying.")
        status = failure.get("provider_status")
        suffix = f" (provider HTTP {status})" if isinstance(status, int) else ""
        raise TextGenerationError(f"Semantica text generation failed{suffix}; check the selected model, endpoint and provider SDK.")
    receipt = output.get("receipt") if isinstance(output.get("receipt"), dict) else {}
    receipt["generation_timeout_ms"] = round(wall * 1000)
    if provider in {"openai", "deepseek", "groq"}:
        receipt.update(sdk_timeout_ms=round(sdk * 1000), sdk_max_retries=0)
    return output["ontology"], receipt


def main() -> None:
    try:
        payload = json.load(sys.stdin)
        with contextlib.redirect_stdout(sys.stderr):
            result = generate_in_worker(payload)
        sys.stdout.write(json.dumps(result, ensure_ascii=False, default=str))
    except Exception as error:
        sys.stdout.write(json.dumps({"error": safe_failure(error)}))
        raise SystemExit(1) from None


if __name__ == "__main__":
    main()
