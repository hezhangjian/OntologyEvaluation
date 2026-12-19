import type { Report } from "@ontology-evaluation/api/types";
import { classifyFailureBucket } from "./failure-diagnostics.ts";
import {
  formatDurationMs,
  formatPct,
  formatSignedPct,
} from "./format-pure.ts";

function escapeMdCell(value: string | null | undefined, maxLen = 140): string {
  const clean = (value ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
  if (!clean) return "—";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

function formatCi(
  lower: number | null | undefined,
  upper: number | null | undefined,
): string {
  if (
    lower === null ||
    lower === undefined ||
    upper === null ||
    upper === undefined
  ) {
    return "";
  }
  return ` (95% CI: ${formatPct(lower)}–${formatPct(upper)})`;
}

export function buildReportPrMarkdown(report: Report): string {
  const s = report.summary;
  const items = report.items ?? [];
  const total = s?.totalQuestions ?? items.length;
  const lines: string[] = [];
  const primaryJudgeModel = items.find((i) => i.judgeModel)?.judgeModel;

  lines.push(
    `## OntologyEvaluation Report: ${report.name || report.id || "Untitled"}`,
  );
  lines.push("");

  const metaParts = [
    `**Platform:** ${report.platformName || "—"}`,
    `**Dataset:** ${report.datasetName || "—"} (${total} cases)`,
    `**Judge:** ${s?.judgeMode === "llm" ? `LLM (${primaryJudgeModel || "configured"})` : "Deterministic Text Match"}`,
  ];
  if (report.tags && report.tags.length > 0) {
    metaParts.push(
      `**Tags:** ${report.tags.map((t) => `\`#${t}\``).join(" ")}`,
    );
  }
  lines.push(metaParts.join(" · "));
  lines.push("");

  if (report.gateResult?.configured) {
    const passed = Boolean(report.gateResult.passed);
    lines.push(`> **CI Quality Gate:** ${passed ? "PASSED" : "FAILED"}`);
    const reasons = report.gateResult.reasons ?? [];
    if (!passed && reasons.length > 0) {
      for (const reason of reasons) {
        lines.push(`> - ${reason}`);
      }
    }
    lines.push("");
  }

  lines.push("### Evaluation Summary");
  lines.push("");
  lines.push("| Metric | Value |");
  lines.push("| --- | --- |");
  lines.push(
    `| Before Modeling Accuracy | **${formatPct(s?.beforeAccuracy)}** (${s?.beforeCorrectCount ?? 0}/${total})${formatCi(s?.beforeCiLow, s?.beforeCiHigh)} |`,
  );
  lines.push(
    `| After Modeling Accuracy | **${formatPct(s?.afterAccuracy)}** (${s?.afterCorrectCount ?? 0}/${total})${formatCi(s?.afterCiLow, s?.afterCiHigh)} |`,
  );
  lines.push(
    `| Modeling Uplift (Δ) | **${formatSignedPct(s?.accuracyDelta)}** (+${s?.improvedCount ?? 0} improved / -${s?.regressedCount ?? 0} regressed) |`,
  );
  if (s?.mcnemarPValue !== null && s?.mcnemarPValue !== undefined) {
    const pText =
      s.mcnemarPValue < 0.001 ? "< 0.001" : s.mcnemarPValue.toFixed(4);
    const sigTag = s.isStatisticallySignificant
      ? " (statistically significant)"
      : "";
    lines.push(`| Exact McNemar p-value | \`p = ${pText}\`${sigTag} |`);
  }
  if (
    s?.avgBeforeLatencyMs !== null &&
    s?.avgBeforeLatencyMs !== undefined &&
    s?.avgAfterLatencyMs !== null &&
    s?.avgAfterLatencyMs !== undefined
  ) {
    lines.push(
      `| Mean Latency (Before → After) | ${formatDurationMs(s.avgBeforeLatencyMs)} → ${formatDurationMs(s.avgAfterLatencyMs)} |`,
    );
  }
  lines.push("");

  const oq = report.ontologyQuality;
  if (oq) {
    lines.push("### Generated Ontology Structural Quality");
    lines.push("");
    lines.push(
      `- **Quality Score:** **${oq.qualityScore ?? 0}/100**` +
        (report.ontologyFileName ? ` (\`${report.ontologyFileName}\`)` : ""),
    );
    lines.push(
      `- **Schema Topology:** ${oq.classCount ?? 0} classes · ${oq.relationCount ?? 0} relations · ${oq.propertyCount ?? 0} properties · ${oq.orphanClassCount ?? 0} orphan classes · ${formatPct(oq.documentationCoverage)} docs`,
    );
    lines.push("");
  }

  const failing = items
    .filter((i) => i.change === "regressed" || i.afterStatus !== "correct")
    .sort((a, b) => {
      if (a.change === "regressed" && b.change !== "regressed") return -1;
      if (b.change === "regressed" && a.change !== "regressed") return 1;
      return (a.index ?? 0) - (b.index ?? 0);
    });

  if (failing.length > 0) {
    const preview = failing.slice(0, 5);
    lines.push(
      `### Priority Issues (${preview.length} of ${failing.length} non-passing cases)`,
    );
    lines.push("");
    lines.push("| # | Bucket | Question | Expected | After Answer |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const item of preview) {
      const bucket =
        classifyFailureBucket(item) ?? (item.afterStatus || "wrong");
      lines.push(
        `| #${item.index ?? "?"} | \`${bucket}\` | ${escapeMdCell(item.question, 90)} | ${escapeMdCell(item.answer, 70)} | ${escapeMdCell(item.afterAnswer, 70)} |`,
      );
    }
    lines.push("");
  }

  return `${lines.join("\n").trimEnd()}\n`;
}
