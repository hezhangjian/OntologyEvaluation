import type { ReportComparison } from "@ontology-evaluation/api/types";
import { formatPct, formatSignedPct } from "./format-pure.ts";

function escapeMd(value: string | null | undefined): string {
  return (value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

export function buildComparisonMarkdown(
  comparison: ReportComparison,
  rowsOverride?: ReportComparison["rows"],
): string {
  const cols = comparison.reports ?? [];
  const rows = rowsOverride ?? comparison.rows ?? [];
  const names = cols.map((c) =>
    c.isBaseline
      ? `${escapeMd(c.name)} (Baseline)`
      : escapeMd(c.name ?? c.reportId ?? ""),
  );

  const hasOntologyQuality = cols.some(
    (c) =>
      c.ontologyQualityScore !== null && c.ontologyQualityScore !== undefined,
  );
  const hasLatency = cols.some(
    (c) =>
      c.summary?.avgAfterLatencyMs !== null &&
      c.summary?.avgAfterLatencyMs !== undefined,
  );
  const hasMcNemar = cols.some(
    (c) =>
      c.summary?.mcnemarPValue !== null &&
      c.summary?.mcnemarPValue !== undefined,
  );

  const lines: string[] = [
    "# OntologyEvaluation — Multi-Report Comparison",
    "",
    "## Executive Scorecard",
    "",
    `| Metric | ${names.join(" | ")} |`,
    `| --- | ${cols.map(() => "---").join(" | ")} |`,
    `| Platform | ${cols.map((c) => escapeMd(c.platformName) || "—").join(" | ")} |`,
    `| Dataset | ${cols.map((c) => `${escapeMd(c.datasetName) || "—"} (${c.summary?.totalQuestions ?? 0})`).join(" | ")} |`,
    `| After Modeling Accuracy | ${cols.map((c) => `${formatPct(c.summary?.afterAccuracy)}${c.isBaseline ? "" : ` (${formatSignedPct(c.afterAccuracyVsBaseline)})`}`).join(" | ")} |`,
    `| Before Modeling Accuracy | ${cols.map((c) => formatPct(c.summary?.beforeAccuracy)).join(" | ")} |`,
    `| Modeling Uplift (Δ) | ${cols.map((c) => formatSignedPct(c.summary?.accuracyDelta)).join(" | ")} |`,
  ];

  if (hasMcNemar) {
    lines.push(
      `| Exact McNemar p-value | ${cols
        .map((c) => {
          const p = c.summary?.mcnemarPValue;
          if (p === null || p === undefined) return "—";
          const txt = p < 0.001 ? "< 0.001" : p.toFixed(4);
          return c.summary?.isStatisticallySignificant
            ? `\`p=${txt}\` *`
            : `\`p=${txt}\``;
        })
        .join(" | ")} |`,
    );
  }

  if (hasOntologyQuality) {
    lines.push(
      `| Ontology Structural Quality | ${cols
        .map((c) =>
          c.ontologyQualityScore != null
            ? `**${c.ontologyQualityScore}/100** (${c.ontologyClassCount ?? 0} cls · ${c.ontologyRelationCount ?? 0} rel)`
            : "—",
        )
        .join(" | ")} |`,
    );
  }

  if (hasLatency) {
    lines.push(
      `| Mean After Latency | ${cols
        .map((c) =>
          c.summary?.avgAfterLatencyMs != null
            ? `${Math.round(c.summary.avgAfterLatencyMs)} ms`
            : "—",
        )
        .join(" | ")} |`,
    );
  }

  lines.push(
    `| vs Baseline (Better / Tied / Worse) | ${cols.map((c) => (c.isBaseline ? "Baseline" : `+${c.betterThanBaselineCount ?? 0} / =${c.sameAsBaselineCount ?? 0} / -${c.worseThanBaselineCount ?? 0}`)).join(" | ")} |`,
    "",
    "## Aligned Question-by-Question Matrix",
    "",
    `| # | Question | Expected Answer | ${names.join(" | ")} |`,
    `| --- | --- | --- | ${cols.map(() => "---").join(" | ")} |`,
    ...rows.map((row) => {
      const cellTexts = (row.cells ?? []).map((cell) => {
        if (!cell.present) return "—";
        const ans = escapeMd(cell.afterAnswer || "(empty)");
        return `[${cell.afterStatus}] ${ans}`;
      });
      return `| ${row.index} | ${escapeMd(row.question)} | ${escapeMd(row.answer)} | ${cellTexts.join(" | ")} |`;
    }),
  );

  return `${lines.join("\n")}\n`;
}
