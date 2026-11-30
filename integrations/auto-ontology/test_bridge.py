"""Offline boundary tests; no provider request or database is used."""
from __future__ import annotations

from contextlib import contextmanager
import copy
import importlib
import hashlib
import json
import os
import py_compile
from pathlib import Path
import subprocess
import sys
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import Mock, patch

import bridge
import model_runtime as runtime
import source_guard
from source_guard import UPSTREAM_COMMIT, verify_source


def fixture_payload():
    text = (Path(__file__).parent / "fixtures/sales-order-schema.json").read_text()
    return {
        "protocol": bridge.PROTOCOL, "request_id": "run-member", "input_hash": "frozen-input",
        "case": {"id": "case", "title": "Sales orders"},
        "documents": [{"id": "document", "filename": "schema.json", "text": text, "sha256": hashlib.sha256(text.encode()).hexdigest()}],
        "configuration": {"model_name": "test-model", "params": {"mode": "schema_to_terms", "provider": "openai"}},
    }


def with_schema(value):
    payload = fixture_payload()
    text = json.dumps(value, ensure_ascii=False)
    payload["documents"][0].update(text=text, sha256=hashlib.sha256(text.encode()).hexdigest())
    return payload


def response(*, content='{"terms":[]}', refusal=None, finish="stop", model="actual-model", usage=None):
    return SimpleNamespace(model=model, usage=usage, choices=[SimpleNamespace(finish_reason=finish, message=SimpleNamespace(content=content, refusal=refusal))])


class Schema:
    @staticmethod
    def model_json_schema():
        return {"type": "object"}

    @staticmethod
    def model_validate_json(content):
        return json.loads(content)


def transport_for(responses, *, clock=lambda: 0):
    client = Mock()
    client.with_options.return_value = client
    client.chat.completions.create.side_effect = responses
    return runtime.BoundedOpenAI(client, "test-model", 50, clock=clock), client


MESSAGES = [SimpleNamespace(type="system", content="Official prompt"), SimpleNamespace(type="human", content="Table schema")]


class InputTests(unittest.TestCase):
    def test_fixture_and_optional_description(self):
        document, table, model, timeout = bridge.validate_request(fixture_payload())
        self.assertEqual(table["name"], "sales_orders")
        self.assertEqual((document["id"], model, timeout), ("document", "test-model", 60_000))
        del table["columns"][0]["description"]
        self.assertEqual(bridge.validate_request(with_schema({"table": table}))[1]["columns"][0]["description"], "")

    def test_exactly_one_document_and_original_hash(self):
        payload = fixture_payload()
        payload["documents"].append(copy.deepcopy(payload["documents"][0]))
        with self.assertRaisesRegex(bridge.InputError, "exactly one"):
            bridge.validate_request(payload)
        payload = fixture_payload()
        payload["documents"][0]["text"] += " "
        with self.assertRaisesRegex(bridge.InputError, "SHA-256"):
            bridge.validate_request(payload)
        payload = fixture_payload(); payload["documents"][0]["filename"] = "schema.txt"
        with self.assertRaisesRegex(bridge.InputError, ".json file"):
            bridge.validate_request(payload)

    def test_column_counts_and_duplicate_names(self):
        table = json.loads(fixture_payload()["documents"][0]["text"])["table"]
        for count in (0, 17):
            item = copy.deepcopy(table)
            item["columns"] = [{"name": f"c{index}", "data_type": "text"} for index in range(count)]
            with self.assertRaisesRegex(bridge.InputError, "1 to 16"):
                bridge.validate_request(with_schema({"table": item}))
        table["columns"][1]["name"] = "order_id"
        with self.assertRaisesRegex(bridge.InputError, "unique"):
            bridge.validate_request(with_schema({"table": table}))
        table["columns"][1]["name"] = " order_id "
        with self.assertRaisesRegex(bridge.InputError, "leading or trailing"):
            bridge.validate_request(with_schema({"table": table}))

    def test_extra_fields_and_non_string_fields(self):
        root = json.loads(fixture_payload()["documents"][0]["text"])
        invalid = []
        item = copy.deepcopy(root); item["relations"] = []; invalid.append(item)
        item = copy.deepcopy(root); item["table"]["foreign_keys"] = []; invalid.append(item)
        item = copy.deepcopy(root); item["table"]["columns"][0]["expected"] = "answer"; invalid.append(item)
        item = copy.deepcopy(root); item["table"]["description"] = " "; invalid.append(item)
        item = copy.deepcopy(root); item["table"]["columns"][0]["description"] = None; invalid.append(item)
        item = copy.deepcopy(root); item["table"]["columns"][0]["data_type"] = 1; invalid.append(item)
        for item in invalid:
            with self.subTest(item=item), self.assertRaises(bridge.InputError):
                bridge.validate_request(with_schema(item))

    def test_lengths_are_rejected_without_truncation(self):
        root = json.loads(fixture_payload()["documents"][0]["text"])
        for target, field, limit in ((root["table"], "name", 200), (root["table"], "description", 10_000), (root["table"]["columns"][0], "name", 200), (root["table"]["columns"][0], "data_type", 100), (root["table"]["columns"][0], "description", 4_000)):
            previous = target[field]
            target[field] = "x" * (limit + 1)
            with self.assertRaises(bridge.InputError):
                bridge.validate_request(with_schema(root))
            target[field] = previous

    def test_invalid_json_bom_duplicate_keys_and_nonfinite(self):
        for text in ("{", "\ufeff{}", '{"table":1,"table":2}', '{"table":NaN}'):
            with self.subTest(text=text), self.assertRaises(bridge.InputError):
                bridge.parse_json(text)

    def test_provider_endpoint_injection_and_timeout(self):
        for extra in ({"provider": "anthropic"}, {"mode": "full_compile"}, {"endpoint": "https://example.invalid"}, {"timeout_ms": True}, {"timeout_ms": float("nan")}, {"timeout_ms": 99}, {"timeout_ms": 60_001}):
            payload = fixture_payload()
            payload["configuration"]["params"].update(extra)
            with self.subTest(extra=extra), self.assertRaises(bridge.InputError):
                bridge.validate_request(payload)
        for model in ("openai/test", "sk-do-not-forward", "", "model with spaces"):
            payload = fixture_payload(); payload["configuration"]["model_name"] = model
            with patch.dict(os.environ, {}, clear=True), self.assertRaises(bridge.InputError):
                bridge.validate_request(payload)


class TransportTests(unittest.TestCase):
    def test_two_responses_accumulate_actual_receipts_and_preserve_prompt(self):
        usage = SimpleNamespace(prompt_tokens=10, completion_tokens=3, total_tokens=13)
        transport, client = transport_for([response(usage=usage), response(content='{"synonyms":[]}', usage=usage, model="actual-model-2")])
        for tokens in (4096, 1024):
            transport.invoke(transport.factory(max_tokens=tokens), MESSAGES, Schema)
        self.assertEqual(transport.receipt["llm_calls"], 2)
        self.assertEqual(transport.receipt["usage"], {"prompt_tokens": 20, "completion_tokens": 6, "total_tokens": 26})
        self.assertEqual(transport.receipt["actual_models"], ["actual-model", "actual-model-2"])
        call = client.chat.completions.create.call_args.kwargs
        self.assertEqual(call["messages"], [{"role": "system", "content": "Official prompt"}, {"role": "user", "content": "Table schema"}])
        self.assertEqual(call["max_completion_tokens"], 1024)
        self.assertNotIn("temperature", call)
        self.assertEqual(client.with_options.call_args.kwargs["max_retries"], 0)
        with self.assertRaisesRegex(runtime.GenerationError, "two-call"):
            transport.invoke({}, MESSAGES, Schema)
        self.assertEqual(client.chat.completions.create.call_count, 2)

    def test_refusal_truncation_invalid_and_empty_content_fail(self):
        for output in (response(refusal="provider refusal"), response(finish="length"), response(content=None), response(content="{")):
            transport, client = transport_for([output])
            with self.subTest(output=output), self.assertRaises(runtime.GenerationError):
                transport.invoke(transport.factory(), MESSAGES, Schema)
            self.assertEqual(client.chat.completions.create.call_count, 1)

    def test_provider_failure_is_not_retried(self):
        transport, client = transport_for([RuntimeError("private provider body")])
        with self.assertRaises(RuntimeError):
            transport.invoke(transport.factory(), MESSAGES, Schema)
        self.assertEqual(client.chat.completions.create.call_count, 1)

    def test_remaining_budget_and_expired_deadline(self):
        transport, client = transport_for([response()], clock=lambda: 47)
        transport.invoke(transport.factory(), MESSAGES, Schema)
        self.assertEqual(client.with_options.call_args.kwargs["timeout"], 3)
        transport.clock = lambda: 50
        with self.assertRaises(runtime.GenerationTimeout):
            transport.invoke(transport.factory(), MESSAGES, Schema)
        self.assertEqual(client.chat.completions.create.call_count, 1)

    def test_missing_usage_is_not_invented_and_models_are_allowlisted(self):
        transport, _ = transport_for([response(model="sk-private-value")])
        transport.invoke(transport.factory(), MESSAGES, Schema)
        self.assertFalse(transport.receipt["usage_complete"])
        self.assertNotIn("usage", transport.receipt)
        self.assertEqual(transport.receipt["actual_models"], [])

    def test_upstream_fallback_or_missing_calls_cannot_succeed(self):
        for fallback, calls in (("no structured result", 2), (None, 0)):
            native = SimpleNamespace(fallback_reason=fallback, terms=[{}], model_dump=lambda **_: {"terms": [{}], "fallback_reason": fallback})
            extractor = SimpleNamespace(get_llm_client=object(), invoke_with_structured_output=object(), extract_term=Mock(return_value=native))
            deterministic = SimpleNamespace(column_attribute_specs=Mock(return_value=["native-spec"]))
            transport, _ = transport_for([]); transport.receipt["llm_calls"] = calls
            original = extractor.get_llm_client
            with self.assertRaises(runtime.GenerationError):
                runtime.extract_with_transport({"columns": []}, transport, extractor, deterministic)
            self.assertIs(extractor.get_llm_client, original)

    def test_partial_upstream_fallback_is_rejected_before_sanitization(self):
        specs = [SimpleNamespace(source_column="order_id"), SimpleNamespace(source_column="order_date")]
        normalize = lambda name, fallback: name if name and name[0].isupper() else fallback
        valid = SimpleNamespace(terms=[SimpleNamespace(name="Sales Order", attributes=[SimpleNamespace(source_column="order_id", display_name="Order ID"), SimpleNamespace(source_column="order_date", display_name="Order Date")])])
        runtime.validate_raw_terms(valid, specs, normalize)
        invalid = []
        item = copy.deepcopy(valid); item.terms[0].name = ""; invalid.append(item)
        item = copy.deepcopy(valid); item.terms[0].attributes = []; invalid.append(item)
        item = copy.deepcopy(valid); item.terms[0].attributes.pop(); invalid.append(item)
        item = copy.deepcopy(valid); item.terms[0].attributes[0].display_name = "unknown"; invalid.append(item)
        item = copy.deepcopy(valid); item.terms[0].attributes[1].source_column = "order_id"; invalid.append(item)
        item = copy.deepcopy(valid); item.terms[0].attributes[1].source_column = "invented"; invalid.append(item)
        for item in invalid:
            with self.subTest(item=item), self.assertRaises(runtime.GenerationError):
                runtime.validate_raw_terms(item, specs, normalize)

    def test_native_result_is_preserved_and_injection_is_restored(self):
        output = {"terms": [{"name": "Sales Order", "attributes": [{"source_column": "order_id", "display_name": "Order ID"}], "synonyms": []}], "fallback_reason": None}
        native = SimpleNamespace(fallback_reason=None, terms=output["terms"], model_dump=lambda **_: output)
        extractor = SimpleNamespace(get_llm_client=object(), invoke_with_structured_output=object(), extract_term=Mock(return_value=native))
        deterministic = SimpleNamespace(column_attribute_specs=Mock(return_value=["native-spec"]))
        transport, _ = transport_for([]); transport.receipt["llm_calls"] = 2; transport.validated_terms = True
        original = extractor.invoke_with_structured_output
        self.assertEqual(runtime.extract_with_transport({"columns": []}, transport, extractor, deterministic), output)
        self.assertIs(extractor.invoke_with_structured_output, original)
        self.assertEqual(extractor.extract_term.call_args.args, ({"columns": []}, {}, ["native-spec"]))


class SourceImportTests(unittest.TestCase):
    @contextmanager
    def source_fixture(self):
        saved = {name: module for name, module in sys.modules.items() if name == "auto_ontology" or name.startswith("auto_ontology.")}
        for name in saved:
            del sys.modules[name]
        try:
            with tempfile.TemporaryDirectory(prefix="oe-autoontology-import-") as directory:
                root = Path(directory)
                files = {
                    "auto_ontology/__init__.py": b"",
                    "auto_ontology/semantic/__init__.py": b"",
                    "auto_ontology/semantic/deterministic.py": b"VALUE = 'reviewed'\n",
                    "auto_ontology/semantic/term_extractor.py": b"VALUE = 'reviewed'\n",
                    "pyproject.toml": b"# Offline import fixture\n",
                }
                digest = hashlib.sha256()
                for name, content in files.items():
                    (root / name).parent.mkdir(parents=True, exist_ok=True)
                    (root / name).write_bytes(content)
                    digest.update(name.encode() + b"\0" + content + b"\0")
                with patch.object(source_guard, "SOURCE_FILES", tuple(files)), patch.object(source_guard, "SOURCE_DIGEST", digest.hexdigest()):
                    yield root
        finally:
            for name in tuple(sys.modules):
                if name == "auto_ontology" or name.startswith("auto_ontology."):
                    del sys.modules[name]
            sys.modules.update(saved)

    def test_same_name_package_cannot_shadow_reviewed_file(self):
        with self.source_fixture() as root:
            shadow = root / "auto_ontology/semantic/term_extractor/__init__.py"
            shadow.parent.mkdir()
            shadow.write_text("raise RuntimeError('Unreviewed package executed')\n")
            original_path = list(sys.path)
            with source_guard.reviewed_imports(root):
                module = importlib.import_module("auto_ontology.semantic.term_extractor")
                self.assertEqual(module.VALUE, "reviewed")
                self.assertEqual(Path(module.__file__), (root / "auto_ontology/semantic/term_extractor.py").resolve())
            self.assertEqual(sys.path, original_path)

    def test_verified_bytes_ignore_existing_bytecode_and_later_file_changes(self):
        with self.source_fixture() as root:
            filename = root / "auto_ontology/semantic/term_extractor.py"
            reviewed = filename.read_bytes()
            modified = reviewed.replace(b"reviewed", b"injected")
            filename.write_bytes(modified)
            os.utime(filename, (1_700_000_000, 1_700_000_000))
            py_compile.compile(str(filename), doraise=True)
            filename.write_bytes(reviewed)
            os.utime(filename, (1_700_000_000, 1_700_000_000))
            with source_guard.reviewed_imports(root):
                # A post-verification edit must not change the bytes being executed.
                filename.write_bytes(modified)
                module = importlib.import_module("auto_ontology.semantic.term_extractor")
                self.assertEqual(module.VALUE, "reviewed")

    def test_unknown_upstream_module_cannot_fall_through_to_other_finders(self):
        with self.source_fixture() as root:
            (root / "auto_ontology/semantic/unreviewed.py").write_text("raise RuntimeError('Unreviewed module executed')\n")
            with source_guard.reviewed_imports(root), self.assertRaisesRegex(ImportError, "unreviewed upstream module"):
                importlib.import_module("auto_ontology.semantic.unreviewed")

    def test_preloaded_module_from_other_location_is_rejected(self):
        with self.source_fixture() as root:
            module = ModuleType("auto_ontology")
            module.__file__ = "/unreviewed/auto_ontology/__init__.py"
            sys.modules[module.__name__] = module
            with self.assertRaisesRegex(ImportError, "outside the reviewed"):
                with source_guard.reviewed_imports(root):
                    self.fail("An unreviewed package must fail before generation.")

    def test_worker_imports_installed_sdk_without_source_root_shadowing(self):
        with self.source_fixture() as root, tempfile.TemporaryDirectory(prefix="oe-autoontology-sdk-") as sdk_directory:
            sdk = Path(sdk_directory)
            (root / "openai.py").write_text("raise RuntimeError('Source OpenAI shadow executed')\n")
            (root / "httpx.py").write_text("raise RuntimeError('Source HTTP shadow executed')\n")
            (sdk / "httpx.py").write_text("class Client:\n    def __init__(self, **kwargs): self.options = kwargs\nclass Timeout:\n    def __init__(self, *args, **kwargs): pass\n")
            (sdk / "openai.py").write_text("last_options = None\nclass OpenAI:\n    def __init__(self, **kwargs):\n        global last_options\n        last_options = kwargs\n    def close(self): pass\n")
            saved = {name: sys.modules.pop(name) for name in ("httpx", "openai") if name in sys.modules}
            try:
                def extract(table, transport, extractor, deterministic):
                    self.assertEqual((extractor.VALUE, deterministic.VALUE), ("reviewed", "reviewed"))
                    transport.receipt["llm_calls"] = 2
                    return {"terms": [{"name": "Order"}], "fallback_reason": None}

                with patch.object(sys, "path", [str(sdk), *sys.path]), patch.dict(os.environ, {"AUTO_ONTOLOGY_SOURCE": str(root), "OPENAI_API_KEY": "unit-test-only"}, clear=True), patch.object(runtime, "extract_with_transport", side_effect=extract), patch.object(runtime.importlib.metadata, "version", return_value="offline-sdk"):
                    output = runtime.generate_in_worker({"table": {}, "model": "test-model", "budget_seconds": 50})
                options = sys.modules["openai"].last_options
                self.assertEqual(options["base_url"], runtime.OPENAI_ENDPOINT)
                self.assertEqual(options["max_retries"], 0)
                self.assertFalse(options["http_client"].options["trust_env"])
                self.assertFalse(options["http_client"].options["follow_redirects"])
                self.assertEqual(output["receipt"]["llm_calls"], 2)
            finally:
                for name in ("httpx", "openai"):
                    sys.modules.pop(name, None)
                sys.modules.update(saved)


class WorkerTests(unittest.TestCase):
    def test_hard_deadline_reaps_a_real_local_worker(self):
        with tempfile.TemporaryDirectory(prefix="oe-autoontology-timeout-") as directory:
            worker = Path(directory) / "worker.py"
            pidfile = Path(directory) / "pid"
            worker.write_text(f"import os, pathlib, time\npathlib.Path({str(pidfile)!r}).write_text(str(os.getpid()))\ntime.sleep(10)\n")
            with patch.object(runtime, "__file__", str(worker)), patch.dict(os.environ, {}, clear=True):
                with self.assertRaises(runtime.GenerationTimeout):
                    runtime.run_generation(table={}, model="test-model", timeout_ms=2500)
            self.assertTrue(pidfile.exists())
            pid = int(pidfile.read_text())
            with self.assertRaises(ProcessLookupError):
                os.kill(pid, 0)

    def test_local_timeout_becomes_safe_failure(self):
        with patch.object(runtime.subprocess, "run", side_effect=subprocess.TimeoutExpired("worker", 0.05)) as run:
            with self.assertRaises(runtime.GenerationTimeout):
                runtime.run_generation(table={}, model="test-model", timeout_ms=100)
        self.assertEqual(run.call_count, 1)
        self.assertEqual(run.call_args.kwargs["timeout"], 0.05)

    def test_worker_error_body_and_environment_are_not_forwarded(self):
        failed = SimpleNamespace(returncode=1, stdout=json.dumps({"error": {"provider_status": 401, "message": "sk-private credential and prompt"}}))
        with patch.object(runtime.subprocess, "run", return_value=failed), self.assertRaises(runtime.GenerationError) as caught:
            runtime.run_generation(table={}, model="test-model")
        self.assertIn("401", str(caught.exception))
        self.assertNotIn("sk-private", str(caught.exception))
        with patch.dict(os.environ, {"OPENAI_API_KEY": "unit-test-only", "AUTO_ONTOLOGY_SOURCE": "/tmp/reviewed", "OPENAI_BASE_URL": "https://example.invalid", "HTTPS_PROXY": "proxy", "POSTGRES_PASSWORD": "private-db"}, clear=True):
            child = runtime.child_environment()
        self.assertEqual(child["OPENAI_API_KEY"], "unit-test-only")
        self.assertNotIn("OPENAI_BASE_URL", child)
        self.assertNotIn("HTTPS_PROXY", child)
        self.assertNotIn("POSTGRES_PASSWORD", child)
        self.assertEqual(child["PYTHON_DOTENV_DISABLED"], "1")

    def test_missing_source_is_rejected_without_loading_environment_files(self):
        with self.assertRaises(ValueError):
            verify_source("/not-a-reviewed-checkout")

    def test_evaluation_receipt_and_sources_preserve_native_result(self):
        native = {"terms": [{"name": "Sales Order", "attributes": []}], "fallback_reason": None}
        receipt = {"llm_calls": 2, "actual_models": ["actual-model"], "usage": {"total_tokens": 30}}
        with patch.object(bridge, "health", return_value={"configuration": {"ready": True}}), patch.object(bridge, "run_generation", return_value=(native, receipt)), patch.dict(os.environ, {}, clear=True):
            output = bridge.evaluate(fixture_payload())
        self.assertEqual(output["request_id"], "run-member")
        self.assertEqual(output["input_hash"], "frozen-input")
        self.assertEqual(output["artifacts"][0]["source_document_ids"], ["document"])
        self.assertEqual(json.loads(output["artifacts"][0]["content"]), native)
        self.assertEqual(output["metadata"]["framework"], "AutoOntology")
        self.assertEqual(output["metadata"]["scope"], "single_table_terms")
        self.assertEqual(output["metadata"]["upstream_commit"], UPSTREAM_COMMIT)
        self.assertEqual(output["metadata"]["usage"], {"total_tokens": 30})

    def test_health_is_configuration_only_and_preserves_overrides(self):
        with patch.object(bridge, "verify_source"), patch.object(bridge.importlib.util, "find_spec", return_value=object()), patch.dict(os.environ, {"OPENAI_API_KEY": "unit-test-only", "AUTO_ONTOLOGY_MODEL": "default-model"}, clear=True):
            health = bridge.health({"mode": "schema_to_terms", "provider": "openai", "model": "selected-model"})
        self.assertTrue(health["configuration"]["ready"])
        self.assertEqual(health["configuration"]["model"], "selected-model")
        self.assertEqual(health["framework"]["name"], "AutoOntology")


if __name__ == "__main__":
    unittest.main()
