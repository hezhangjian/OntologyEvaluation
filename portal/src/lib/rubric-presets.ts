export interface RubricPreset {
  id: string;
  labelKey:
    | "rubrics.exactNumeric"
    | "rubrics.multiHop"
    | "rubrics.rootCause"
    | "rubrics.strictFactual";
  rubric: string;
}

export const RUBRIC_PRESETS: readonly RubricPreset[] = [
  {
    id: "exact_numeric",
    labelKey: "rubrics.exactNumeric",
    rubric:
      "Numeric values must match within ±0.5% tolerance; accept equivalent units, currency formats, or thousand separators.",
  },
  {
    id: "multi_hop",
    labelKey: "rubrics.multiHop",
    rubric:
      "Must identify both the final target entity and the key intermediate link(s); give partial credit if the final answer is right without supporting provenance.",
  },
  {
    id: "root_cause",
    labelKey: "rubrics.rootCause",
    rubric:
      "Must state the primary root cause and specific affected equipment/entity IDs; mark wrong if fabricated causes are introduced.",
  },
  {
    id: "strict_factual",
    labelKey: "rubrics.strictFactual",
    rubric:
      "Accept semantically equivalent phrasing, but mark wrong if the answer introduces unsupported entities, contradicts ground truth, or omits a required constraint.",
  },
];
