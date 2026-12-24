import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  difficultyI18nKey,
  formatConnectorLabel,
  hasBoundConnector,
  resolvePlatformEndpointSummary,
} from "./connector-badge.ts";

describe("connector-badge", () => {
  it("detects bound connectors and formats connector labels", () => {
    assert.equal(hasBoundConnector("autoontology"), true);
    assert.equal(hasBoundConnector("dataarts"), true);
    assert.equal(hasBoundConnector(null), false);
    assert.equal(hasBoundConnector(undefined), false);

    assert.equal(formatConnectorLabel("autoontology"), "AutoOntology");
    assert.equal(formatConnectorLabel("dataarts"), "DataArts");
    assert.equal(formatConnectorLabel("semantica"), "Semantica");
    assert.equal(formatConnectorLabel("llm-prompt"), "LLM Prompt");
    assert.equal(formatConnectorLabel(null, "External"), "External");
  });

  it("extracts endpoint summary across connector configurations", () => {
    assert.equal(
      resolvePlatformEndpointSummary({
        connectorId: "autoontology",
        autoOntologyConfig: { baseUrl: "http://127.0.0.1:8080" },
      }),
      "http://127.0.0.1:8080",
    );
    assert.equal(
      resolvePlatformEndpointSummary({
        connectorId: "dataarts",
        dataArtsConfig: { endpoint: "https://dataarts.example.com" },
      }),
      "https://dataarts.example.com",
    );
    assert.equal(
      resolvePlatformEndpointSummary({
        connectorId: "llm-prompt",
        llmPromptConfig: {
          baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
          model: "doubao-seed-1-6",
        },
      }),
      "doubao-seed-1-6 (https://ark.cn-beijing.volces.com/api/v3)",
    );
    assert.equal(resolvePlatformEndpointSummary({}), "");
  });

  it("maps QA difficulty values to static i18n keys", () => {
    assert.equal(difficultyI18nKey("easy"), "datasets.difficultyEasy");
    assert.equal(difficultyI18nKey("medium"), "datasets.difficultyMedium");
    assert.equal(difficultyI18nKey("hard"), "datasets.difficultyHard");
    assert.equal(difficultyI18nKey(null), "datasets.difficultyNone");
  });
});
