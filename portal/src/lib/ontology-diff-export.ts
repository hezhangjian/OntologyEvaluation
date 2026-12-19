import type { OntologyDiffResult } from "@ontology-evaluation/api/types";

function fmtSigned(value: number | undefined): string {
  const n = value ?? 0;
  return n > 0 ? `+${n}` : `${n}`;
}

export function buildOntologyDiffMarkdown(
  diff: OntologyDiffResult,
  meta?: { baseFilename?: string; candidateFilename?: string },
): string {
  const baseName = meta?.baseFilename || "baseline.ttl";
  const candName = meta?.candidateFilename || "candidate.ttl";
  const bs = diff.base?.summary;
  const cs = diff.candidate?.summary;
  const d = diff.delta;

  const lines: string[] = [
    `## Ontology Structural Diff: \`${baseName}\` → \`${candName}\``,
    "",
    "| Metric | Baseline | Candidate | Delta |",
    "| --- | ---: | ---: | ---: |",
    `| Quality Score | ${bs?.qualityScore ?? 0}/100 | ${cs?.qualityScore ?? 0}/100 | **${fmtSigned(d?.qualityScoreDelta)}** |`,
    `| Classes | ${bs?.classCount ?? 0} | ${cs?.classCount ?? 0} | ${fmtSigned(d?.classDelta)} |`,
    `| Relations | ${bs?.relationCount ?? 0} | ${cs?.relationCount ?? 0} | ${fmtSigned(d?.relationDelta)} |`,
    `| Properties | ${bs?.propertyCount ?? 0} | ${cs?.propertyCount ?? 0} | ${fmtSigned((cs?.propertyCount ?? 0) - (bs?.propertyCount ?? 0))} |`,
    `| Orphan Classes | ${bs?.orphanClassCount ?? 0} | ${cs?.orphanClassCount ?? 0} | ${fmtSigned((cs?.orphanClassCount ?? 0) - (bs?.orphanClassCount ?? 0))} |`,
    "",
  ];

  const addedClasses = diff.addedClasses ?? [];
  const addedEdges = diff.addedEdges ?? [];
  if (addedClasses.length > 0 || addedEdges.length > 0) {
    lines.push(
      `### Added (${addedClasses.length + addedEdges.length})`,
      "",
    );
    for (const c of addedClasses) {
      lines.push(`- \`+ Class\` **${c.label || c.id || "Unknown"}**`);
    }
    for (const e of addedEdges) {
      lines.push(
        `- \`+ Relation\` \`${e.source || "?"}\` —${e.label || "relatesTo"}→ \`${e.target || "?"}\``,
      );
    }
    lines.push("");
  }

  const removedClasses = diff.removedClasses ?? [];
  const removedEdges = diff.removedEdges ?? [];
  if (removedClasses.length > 0 || removedEdges.length > 0) {
    lines.push(
      `### Removed (${removedClasses.length + removedEdges.length})`,
      "",
    );
    for (const c of removedClasses) {
      lines.push(`- \`- Class\` **${c.label || c.id || "Unknown"}**`);
    }
    for (const e of removedEdges) {
      lines.push(
        `- \`- Relation\` \`${e.source || "?"}\` —${e.label || "relatesTo"}→ \`${e.target || "?"}\``,
      );
    }
    lines.push("");
  }

  if (
    addedClasses.length === 0 &&
    addedEdges.length === 0 &&
    removedClasses.length === 0 &&
    removedEdges.length === 0
  ) {
    lines.push("_No class or relation additions/removals detected._", "");
  }

  return lines.join("\n").trimEnd() + "\n";
}
