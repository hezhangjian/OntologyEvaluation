import type {
  OntologyAnalysisIssue,
  OntologyFormat,
} from "@ontology-evaluation/api/types";
import type { GraphBuilder, MutableNode } from "./graph-builder.js";

/**
 * Runs SHACL-inspired structural quality validation rules on an analyzed ontology graph:
 * - Object properties missing rdfs:domain or rdfs:range
 * - Duplicate human-readable labels across distinct classes/tables
 * - Overly deep class hierarchies (> 6 levels)
 * - Reflexive/self-loop object properties (domain equals range)
 */
export function collectStructuralValidationIssues(params: {
  builder: GraphBuilder;
  primaryNodes: readonly MutableNode[];
  format: OntologyFormat;
  maxDepth: number;
}): OntologyAnalysisIssue[] {
  const { builder, primaryNodes, format, maxDepth } = params;
  const issues: OntologyAnalysisIssue[] = [];

  // 1. Object properties missing domain or range (OWL/Turtle/RDF-XML)
  if (format === "turtle" || format === "rdf_xml") {
    let missingDomainRangeCount = 0;
    for (const prop of builder.properties.values()) {
      if (prop.kind !== "object") continue;
      if (prop.domains.length === 0 || prop.ranges.length === 0) {
        if (missingDomainRangeCount < 6) {
          const missingPart =
            prop.domains.length === 0 && prop.ranges.length === 0
              ? "rdfs:domain and rdfs:range"
              : prop.domains.length === 0
                ? "rdfs:domain"
                : "rdfs:range";
          issues.push({
            severity: "warning",
            code: "missing_domain_or_range",
            message: `Object property '${prop.label}' is missing ${missingPart}.`,
            target: prop.id,
          });
        }
        missingDomainRangeCount += 1;
      } else if (
        prop.domains.some((d) => prop.ranges.includes(d))
      ) {
        issues.push({
          severity: "info",
          code: "self_loop_relation",
          message: `Object property '${prop.label}' connects a class to itself (reflexive relation).`,
          target: prop.id,
        });
      }
    }
  }

  // 2. Duplicate normalized labels across distinct primary classes/tables
  const labelOwners = new Map<string, string[]>();
  for (const node of primaryNodes) {
    const normLabel = node.label.trim().toLowerCase();
    if (!normLabel) continue;
    const owners = labelOwners.get(normLabel) ?? [];
    owners.push(node.id);
    labelOwners.set(normLabel, owners);
  }
  for (const [, owners] of labelOwners) {
    if (owners.length > 1) {
      issues.push({
        severity: "warning",
        code: "duplicate_label",
        message: `Multiple classes share the same label (${owners.slice(0, 4).join(", ")}), which can cause entity ambiguity.`,
        target: owners[0],
      });
    }
  }

  // 3. Overly deep taxonomy warning
  if (maxDepth > 6) {
    issues.push({
      severity: "info",
      code: "deep_hierarchy",
      message: `Class inheritance depth is ${maxDepth} levels (> 6), which may increase multi-hop reasoning complexity.`,
      target: null,
    });
  }

  return issues;
}
