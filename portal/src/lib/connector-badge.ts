import type { ConnectorId, Platform } from "@ontology-evaluation/api/types";

export function hasBoundConnector(
  connectorId?: ConnectorId | null,
): boolean {
  return Boolean(connectorId);
}

export function formatConnectorLabel(
  connectorId?: ConnectorId | null,
  manualFallback = "Manual",
): string {
  switch (connectorId) {
    case "autoontology":
      return "AutoOntology";
    case "dataarts":
      return "DataArts";
    case "semantica":
      return "Semantica";
    default:
      return manualFallback;
  }
}

export function resolvePlatformEndpointSummary(
  platform: Pick<
    Platform,
    | "connectorId"
    | "autoOntologyConfig"
    | "dataArtsConfig"
    | "semanticaConfig"
  >,
): string {
  return (
    platform.autoOntologyConfig?.baseUrl ||
    platform.semanticaConfig?.baseUrl ||
    platform.dataArtsConfig?.endpoint ||
    ""
  );
}

export function difficultyI18nKey(
  difficulty?: string | null,
):
  | "datasets.difficultyEasy"
  | "datasets.difficultyMedium"
  | "datasets.difficultyHard"
  | "datasets.difficultyNone" {
  if (difficulty === "easy") return "datasets.difficultyEasy";
  if (difficulty === "medium") return "datasets.difficultyMedium";
  if (difficulty === "hard") return "datasets.difficultyHard";
  return "datasets.difficultyNone";
}
