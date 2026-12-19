import type {
  Dataset,
  DatasetDocument,
  DatasetQaPair,
} from "@ontology-evaluation/api/types";
import { formatBytes } from "./format-pure.ts";

function esc(value: string | null | undefined, maxLen = 180): string {
  const clean = (value ?? "")
    .replace(/\r?\n+/g, " ")
    .replace(/\|/g, "\\|")
    .trim();
  if (!clean) return "—";
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function buildDatasetSpecMarkdown(
  dataset: Dataset,
  documents: readonly DatasetDocument[] = [],
  qaPairs: readonly DatasetQaPair[] = [],
): string {
  const lines: string[] = [
    `# Benchmark Dataset: ${dataset.name || dataset.id || "Untitled"}`,
    "",
  ];

  if (dataset.description?.trim()) {
    lines.push(dataset.description.trim(), "");
  }

  lines.push(
    `- **Dataset ID:** \`${dataset.id || "—"}\``,
    `- **Source Documents:** ${documents.length}`,
    `- **Competency QA Pairs:** ${qaPairs.length}`,
    "",
  );

  if (documents.length > 0) {
    lines.push(
      "## Source Documents",
      "",
      "| File Name | Type | Size |",
      "| --- | --- | ---: |",
    );
    for (const doc of documents) {
      lines.push(
        `| \`${esc(doc.fileName, 120)}\` | ${esc(doc.mimeType, 80)} | ${formatBytes(doc.sizeBytes)} |`,
      );
    }
    lines.push("");
  }

  if (qaPairs.length > 0) {
    const catCounts = new Map<string, number>();
    const diffCounts = new Map<string, number>();
    for (const q of qaPairs) {
      const cat = q.category?.trim() || "uncategorized";
      catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1);
      const diff = q.difficulty || "unspecified";
      diffCounts.set(diff, (diffCounts.get(diff) ?? 0) + 1);
    }

    lines.push(
      "## Coverage Distribution",
      "",
      `- **Categories:** ${[...catCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `\`${k}\` (${v})`)
        .join(", ")}`,
      `- **Difficulties:** ${[...diffCounts.entries()]
        .sort((a, b) => b[1] - a[1])
        .map(([k, v]) => `\`${k}\` (${v})`)
        .join(", ")}`,
      "",
      "## Competency QA Pairs",
      "",
      "| # | Category | Difficulty | Question | Answer | Rubric / Tags |",
      "| ---: | --- | --- | --- | --- | --- |",
    );

    qaPairs.forEach((q, idx) => {
      const tagStr =
        q.tags && q.tags.length > 0
          ? q.tags.map((t) => `#${t}`).join(" ")
          : "";
      const meta = [tagStr, q.gradingRubric?.trim() || ""]
        .filter(Boolean)
        .join(" · ");
      lines.push(
        `| ${idx + 1} | ${esc(q.category || "—", 40)} | ${esc(q.difficulty || "—", 20)} | ${esc(q.question, 120)} | ${esc(q.answer, 100)} | ${esc(meta, 100)} |`,
      );
    });
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}
