import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { OntologyDiffResult } from "@ontology-evaluation/api/types";
import { buildOntologyDiffMarkdown } from "./ontology-diff-export.ts";

describe("ontology-diff-export", () => {
  it("formats metric deltas, added entities/relations, and removed entities/relations as GitHub Markdown", () => {
    const diff: OntologyDiffResult = {
      base: {
        summary: {
          qualityScore: 42,
          classCount: 2,
          relationCount: 0,
          propertyCount: 1,
          orphanClassCount: 2,
        },
      },
      candidate: {
        summary: {
          qualityScore: 89,
          classCount: 3,
          relationCount: 2,
          propertyCount: 4,
          orphanClassCount: 0,
        },
      },
      delta: {
        qualityScoreDelta: 47,
        classDelta: 1,
        relationDelta: 2,
      },
      addedClasses: [{ id: "Shipment", label: "Shipment" }],
      addedEdges: [
        { source: "Order", target: "Customer", label: "placed by" },
        { source: "Order", target: "Shipment", label: "fulfilled by" },
      ],
      removedClasses: [{ id: "LegacyNote", label: "Legacy Note" }],
      removedEdges: [],
    };

    const md = buildOntologyDiffMarkdown(diff, {
      baseFilename: "crm-v1.ttl",
      candidateFilename: "crm-v2.ttl",
    });

    assert.ok(md.includes("## Ontology Structural Diff: `crm-v1.ttl` → `crm-v2.ttl`"));
    assert.ok(md.includes("| Quality Score | 42/100 | 89/100 | **+47** |"));
    assert.ok(md.includes("| Orphan Classes | 2 | 0 | -2 |"));
    assert.ok(md.includes("### Added (3)"));
    assert.ok(md.includes("- `+ Class` **Shipment**"));
    assert.ok(md.includes("- `+ Relation` `Order` —placed by→ `Customer`"));
    assert.ok(md.includes("### Removed (1)"));
    assert.ok(md.includes("- `- Class` **Legacy Note**"));
  });

  it("renders a clean no-changes note when diff has zero additions and removals", () => {
    const identical: OntologyDiffResult = {
      base: { summary: { qualityScore: 80, classCount: 2, relationCount: 1 } },
      candidate: { summary: { qualityScore: 80, classCount: 2, relationCount: 1 } },
      delta: { qualityScoreDelta: 0, classDelta: 0, relationDelta: 0 },
      addedClasses: [],
      addedEdges: [],
      removedClasses: [],
      removedEdges: [],
    };
    const md = buildOntologyDiffMarkdown(identical);
    assert.ok(md.includes("No class or relation additions/removals detected."));
  });
});
