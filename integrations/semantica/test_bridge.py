"""Input integrity tests plus an explicitly real, non-LLM Semantica check."""
from __future__ import annotations

import copy
import hashlib
import json
import os
from pathlib import Path
import unittest
from unittest.mock import patch

import bridge


def fixture_payload() -> dict:
    source = (Path(__file__).parent / "fixtures" / "maintenance-graph.json").read_bytes()
    digest = hashlib.sha256(source).hexdigest()
    return {
        "protocol": bridge.PROTOCOL,
        "request_id": "synthetic-real-semantica-test",
        "input_hash": digest,
        "case": {"id": "synthetic-case", "title": "Synthetic maintenance model"},
        "documents": [{"id": "synthetic-doc", "filename": "maintenance-graph.json", "sha256": digest, "text": source.decode("utf-8")}],
        "configuration": {"model_name": None, "params": {"mode": "graph_to_ontology"}},
    }


class BridgeInputTests(unittest.TestCase):
    def test_tampered_source_is_rejected(self):
        payload = fixture_payload()
        payload["documents"][0]["text"] += "changed"
        with self.assertRaisesRegex(bridge.InputError, "SHA-256"):
            bridge.validate_request(payload)

    def test_utf8_bom_preserves_integrity_and_parses_graph_without_mutating_input(self):
        payload = fixture_payload()
        document = payload["documents"][0]
        document["text"] = "\ufeff" + document["text"]
        document["sha256"] = hashlib.sha256(document["text"].encode("utf-8")).hexdigest()
        original = copy.deepcopy(payload)
        documents, _, mode = bridge.validate_request(payload)
        self.assertEqual(mode, "graph_to_ontology")
        graph = bridge.graph_input(documents)
        self.assertGreaterEqual(len(graph["entities"]), 2)
        self.assertTrue(any(item["type"] == "repairsDevice" for item in graph["relationships"]))
        self.assertEqual(payload, original)

    def test_removed_bom_cannot_bypass_original_file_integrity(self):
        payload = fixture_payload()
        document = payload["documents"][0]
        document["sha256"] = hashlib.sha256(("\ufeff" + document["text"]).encode("utf-8")).hexdigest()
        with self.assertRaisesRegex(bridge.InputError, "SHA-256"):
            bridge.validate_request(payload)

    def test_graph_mode_never_drops_non_graph_documents(self):
        documents = fixture_payload()["documents"]
        documents.append({"id": "plain", "text": "Unparsed source document"})
        with self.assertRaisesRegex(bridge.InputError, "every document"):
            bridge.graph_input(documents)

    def test_graph_endpoint_references_must_exist(self):
        payload = fixture_payload()
        graph = json.loads(payload["documents"][0]["text"])
        graph["relationships"][0]["target"] = "missing-device"
        with self.assertRaisesRegex(bridge.InputError, "endpoint"):
            bridge.graph_input([{"text": json.dumps(graph)}])

    def test_unknown_configuration_does_not_silently_change_the_experiment(self):
        payload = fixture_payload()
        payload["configuration"]["params"]["imaginary_option"] = True
        with self.assertRaisesRegex(bridge.InputError, "Unsupported"):
            bridge.validate_request(payload)

    def test_health_query_checks_overrides_without_calling_the_model(self):
        # Synthetic presence-only credentials never reach a model request.
        with patch.dict(os.environ, {"OPENAI_API_KEY": "synthetic-not-valid"}, clear=True), patch("bridge.provider_ready", side_effect=lambda provider: provider == "openai"):
            default = bridge.health()
            self.assertNotIn("configuration", default)
            self.assertFalse(default["readiness"]["text_to_ontology"])
            selected = bridge.health({"mode": "text_to_ontology", "provider": "openai", "model": "synthetic-model"})
            self.assertEqual(selected["configuration"], {"mode": "text_to_ontology", "provider": "openai", "model": "synthetic-model", "ready": True, "reasons": []})
            self.assertTrue(selected["readiness"]["text_to_ontology"])
            self.assertNotIn("synthetic-not-valid", json.dumps(selected))
            self.assertFalse(bridge.health()["readiness"]["text_to_ontology"])

    def test_health_defaults_and_missing_provider_configuration(self):
        with patch.dict(os.environ, {"SEMANTICA_PROVIDER": "openai", "SEMANTICA_MODEL": "default-model"}, clear=True), patch("bridge.provider_ready", side_effect=lambda provider: provider == "openai"):
            self.assertEqual(bridge.health({"mode": "text_to_ontology"})["configuration"]["model"], "default-model")
            override = bridge.health({"mode": "text_to_ontology", "provider": "missing-provider", "model": "override-model"})
            self.assertFalse(override["configuration"]["ready"])
            self.assertTrue(override["configuration"]["reasons"])
            graph = bridge.health({"mode": "graph_to_ontology"})["configuration"]
            self.assertTrue(graph["ready"])
            self.assertIsNone(graph["provider"])
            self.assertIsNone(graph["model"])
        with patch.dict(os.environ, {}, clear=True):
            self.assertFalse(bridge.health({"mode": "text_to_ontology", "provider": "openai"})["configuration"]["ready"])
        with self.assertRaises(bridge.InputError):
            bridge.health({"mode": "unknown"})
        with self.assertRaises(bridge.InputError):
            bridge.health({"api_key": "forbidden"})

    def test_text_readiness_requires_explicit_configuration(self):
        with patch.dict(os.environ, {}, clear=True):
            status = bridge.health()
            self.assertFalse(status["readiness"]["text_to_ontology"])
            payload = fixture_payload()
            payload["configuration"] = {"model_name": "synthetic-not-called", "params": {"mode": "text_to_ontology", "provider": "openai"}}
            with self.assertRaises(bridge.UnavailableError):
                bridge.evaluate(payload)


@unittest.skipUnless(bridge.framework_version(), "Real Semantica package is not installed; this is not a live integration pass.")
class RealSemanticaTests(unittest.TestCase):
    def test_official_generator_produces_a_model_from_the_shared_graph(self):
        payload = fixture_payload()
        original = copy.deepcopy(payload)
        with patch.dict(os.environ, {"SEMANTICA_DISABLE_PROGRESS": "1"}):
            result = bridge.evaluate(payload)
        self.assertEqual(payload, original)
        self.assertEqual(result["metadata"]["framework"], "Semantica")
        self.assertEqual(result["metadata"]["framework_version"], bridge.framework_version())
        self.assertEqual(result["metadata"]["mode"], "graph_to_ontology")
        self.assertIsNone(result["metadata"]["provider"])
        self.assertFalse(result["metadata"]["semantic_correctness_verified"])
        self.assertEqual(result["input_hash"], payload["input_hash"])
        output = next(item for item in result["artifacts"] if item["stage"] == "candidates")
        ontology = json.loads(output["content"])
        self.assertGreaterEqual(len(ontology["classes"]), 2)
        self.assertTrue(any(item.get("name") == "repairsDevice" for item in ontology["properties"]))
        self.assertEqual(output["source_document_ids"], ["synthetic-doc"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
