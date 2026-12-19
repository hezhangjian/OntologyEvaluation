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
    assert.equal(hasBoundConnector("http"), true);
    assert.equal(hasBoundConnector("dataarts"), true);
    assert.equal(hasBoundConnector(null), false);
    assert.equal(hasBoundConnector(undefined), false);

    assert.equal(formatConnectorLabel("autoontology"), "AutoOntology");
    assert.equal(formatConnectorLabel("dataarts"), "DataArts");
    assert.equal(formatConnectorLabel("semantica"), "Semantica");
    assert.equal(formatConnectorLabel("http", "staged"), "HTTP (staged)");
    assert.equal(formatConnectorLabel("http"), "HTTP");
    assert.equal(formatConnectorLabel(null, null, "External"), "External");
  });

  it("extracts endpoint summary across connector configurations", () => {
    assert.equal(
      resolvePlatformEndpointSummary({
        connectorId: "http",
        httpConfig: { baseUrl: "http://127.0.0.1:8080" },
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
    assert.equal(resolvePlatformEndpointSummary({}), "");
  });

  it("maps QA difficulty values to static i18n keys", () => {
    assert.equal(difficultyI18nKey("easy"), "datasets.difficultyEasy");
    assert.equal(difficultyI18nKey("medium"), "datasets.difficultyMedium");
    assert.equal(difficultyI18nKey("hard"), "datasets.difficultyHard");
    assert.equal(difficultyI18nKey(null), "datasets.difficultyNone");
  });
});
