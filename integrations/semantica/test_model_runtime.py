"""Offline budget/configuration checks; no model output is represented as real."""
from __future__ import annotations

import copy
import json
import os
import subprocess
import unittest
from unittest.mock import patch

import httpx
import model_runtime


class RuntimeTests(unittest.TestCase):
    def test_deadlines_leave_room_before_node_timeout(self):
        self.assertEqual(model_runtime.generation_budget(), (50, 45))
        for timeout in (100, 1000, 10_000, 60_000, 90_000):
            wall, sdk = model_runtime.generation_budget(timeout)
            self.assertLess(wall, min(timeout / 1000, 60))
            self.assertLessEqual(sdk, wall)
        for value in (True, "60000", float("nan"), float("inf")):
            with self.assertRaises(ValueError):
                model_runtime.generation_budget(value)

    def test_real_sdk_client_is_unpooled_bounded_and_never_called(self):
        payload = {"provider": "openai", "model": "synthetic-not-called", "base_uri": "https://example.org/test/", "sdk_timeout_seconds": 45}
        with patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-not-valid", "OPENAI_BASE_URL": "http://127.0.0.1:1/v1"}, clear=True):
            engine, client, receipt = model_runtime.prepare_text_engine(payload)
            try:
                self.assertIs(engine.llm.provider.client, client)
                self.assertEqual(engine.llm.provider.base_url, "http://127.0.0.1:1/v1")
                self.assertEqual(engine.llm.model, "synthetic-not-called")
                self.assertEqual(client.max_retries, 0)
                self.assertEqual(client.timeout.read, 45)
                self.assertEqual(client.timeout.connect, 5)
                self.assertEqual(receipt["provider_sdk_version"], "2.7.1")
                self.assertNotIn("actual_model", receipt)
                self.assertNotIn("usage", receipt)
            finally:
                client.close()

    def test_receipt_uses_only_reported_model_and_numeric_usage(self):
        body = {"model": "reported-model-version", "usage": {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19, "private_field": "not-preserved"}, "choices": [{"message": {"content": "not-preserved"}}]}
        receipt = {}
        model_runtime.capture_receipt(httpx.Response(200, json=body), receipt)
        self.assertEqual(receipt, {"actual_model": "reported-model-version", "usage": {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19}})
        before = copy.deepcopy(receipt)
        model_runtime.capture_receipt(httpx.Response(400, json={"error": "private-message"}), receipt)
        self.assertEqual(receipt, before)
        self.assertNotIn("not-preserved", json.dumps(receipt))

    def test_receipt_reports_only_the_sdk_controls_actually_applied(self):
        payload = {"text": "synthetic", "model": "synthetic-not-called", "base_uri": "https://example.org/test/", "name": "Synthetic"}
        worker_result = subprocess.CompletedProcess([], 0, json.dumps({"ontology": {}, "receipt": {}}))
        for provider in ("openai", "anthropic"):
            with self.subTest(provider=provider), patch("model_runtime.subprocess.run", return_value=worker_result):
                _, receipt = model_runtime.run_text_generation(provider=provider, **payload)
            self.assertEqual(receipt["generation_timeout_ms"], 50_000)
            if provider == "openai":
                self.assertEqual(receipt["sdk_timeout_ms"], 45_000)
                self.assertEqual(receipt["sdk_max_retries"], 0)
            else:
                self.assertNotIn("sdk_timeout_ms", receipt)
                self.assertNotIn("sdk_max_retries", receipt)

    def test_failure_messages_never_include_provider_body(self):
        error = RuntimeError("private-provider-message")
        error.status_code = 400
        self.assertEqual(model_runtime.safe_failure(error), {"type": "RuntimeError", "provider_status": 400})
        payload = {"text": "synthetic", "provider": "openai", "model": "synthetic-not-called", "base_uri": "https://example.org/test/", "name": "Synthetic"}
        with patch("model_runtime.subprocess.run", side_effect=subprocess.TimeoutExpired("worker", 50)):
            with self.assertRaisesRegex(model_runtime.GenerationTimeout, "local worker stopped"):
                model_runtime.run_text_generation(**payload)
        failure = subprocess.CompletedProcess([], 1, json.dumps({"error": {"provider_status": 400}}))
        with patch("model_runtime.subprocess.run", return_value=failure):
            with self.assertRaisesRegex(model_runtime.TextGenerationError, "HTTP 400"):
                model_runtime.run_text_generation(**payload)


if __name__ == "__main__":
    unittest.main(verbosity=2)
