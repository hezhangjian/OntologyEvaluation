import type {
  OntologyAnalysis,
  OntologyAnalysisIssue,
  OntologyFormat,
  OntologyGraphEdge,
  OntologyGraphNode,
  OntologyNodeKind,
} from "@ontology-evaluation/api/types";
import { ValidationError } from "../shared/errors.js";
import {
  finalizePropertyEdges,
  GraphBuilder,
  MAX_EDGES,
  MAX_NODES,
  type MutableNode,
} from "./graph-builder.js";
import { parseJsonLd } from "./parse-jsonld.js";
import { parseRdfXml } from "./parse-rdf-xml.js";
import { parseSqlDdl } from "./parse-sql-ddl.js";
import { parseTurtle } from "./parse-turtle.js";
import { collectStructuralValidationIssues } from "./validate-rules.js";

export function detectOntologyFormat(
  filename: string,
  content: string,
  explicitFormat?: OntologyFormat,
): OntologyFormat {
  if (explicitFormat && explicitFormat !== "unknown") {
    return explicitFormat;
  }
  const lower = filename.toLowerCase();
  if (
    lower.endsWith(".ttl") ||
    lower.endsWith(".n3") ||
    lower.endsWith(".nt")
  ) {
    return "turtle";
  }
  if (
    lower.endsWith(".owl") ||
    lower.endsWith(".rdf") ||
    lower.endsWith(".xml")
  ) {
    return "rdf_xml";
  }
  if (lower.endsWith(".jsonld") || lower.endsWith(".json")) {
    return "json_ld";
  }
  if (lower.endsWith(".sql") || lower.endsWith(".ddl")) {
    return "sql_ddl";
  }

  const trimmed = content.trim();
  if (
    /^\s*(?:@prefix|@base|PREFIX\s+\w*:)/im.test(trimmed) ||
    /\b(?:rdfs:subClassOf|owl:Class|owl:ObjectProperty|rdfs:label)\b/.test(
      trimmed,
    )
  ) {
    if (trimmed.startsWith("<")) return "rdf_xml";
    return "turtle";
  }
  if (
    trimmed.startsWith("<") &&
    /<(?:rdf:RDF|owl:Class|rdfs:Class|Ontology)/i.test(trimmed)
  ) {
    return "rdf_xml";
  }
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    return "json_ld";
  }
  if (/\bCREATE\s+TABLE\b/i.test(trimmed)) {
    return "sql_ddl";
  }
  return "unknown";
}

function computeHierarchyDepth(
  nodes: readonly MutableNode[],
  edges: readonly OntologyGraphEdge[],
): { maxDepth: number; hasCycle: boolean } {
  const parents = new Map<string, string[]>();
  for (const e of edges) {
    if (e.kind === "subClassOf" && e.source && e.target) {
      const list = parents.get(e.source) ?? [];
      list.push(e.target);
      parents.set(e.source, list);
    }
  }

  let maxDepth = 0;
  let hasCycle = false;
  const memo = new Map<string, number>();

  const dfs = (id: string, visiting: Set<string>): number => {
    if (visiting.has(id)) {
      hasCycle = true;
      return 0;
    }
    const cached = memo.get(id);
    if (cached !== undefined) return cached;

    const pList = parents.get(id);
    if (!pList || pList.length === 0) {
      memo.set(id, 0);
      return 0;
    }
    visiting.add(id);
    let best = 0;
    for (const p of pList) {
      best = Math.max(best, 1 + dfs(p, visiting));
    }
    visiting.delete(id);
    memo.set(id, best);
    return best;
  };

  for (const n of nodes) {
    if (n.kind === "class") {
      maxDepth = Math.max(maxDepth, dfs(n.id, new Set()));
    }
  }

  return { maxDepth, hasCycle };
}

function computeConnectedComponents(
  nodes: readonly MutableNode[],
  edges: readonly OntologyGraphEdge[],
): number {
  if (nodes.length === 0) return 0;
  const adj = new Map<string, Set<string>>();
  for (const n of nodes) {
    adj.set(n.id, new Set());
  }
  for (const e of edges) {
    if (e.source && e.target && adj.has(e.source) && adj.has(e.target)) {
      adj.get(e.source)!.add(e.target);
      adj.get(e.target)!.add(e.source);
    }
  }

  const visited = new Set<string>();
  let count = 0;
  for (const n of nodes) {
    if (visited.has(n.id)) continue;
    count += 1;
    const queue = [n.id];
    visited.add(n.id);
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of adj.get(cur) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          queue.push(next);
        }
      }
    }
  }
  return count;
}

export function analyzeOntologyContent(input: {
  content: string;
  fileName?: string;
  format?: OntologyFormat;
}): OntologyAnalysis {
  const raw = input.content ?? "";
  if (!raw.trim()) {
    throw new ValidationError("Ontology content must not be empty.");
  }
  const fileName = input.fileName?.trim() || "ontology.ttl";
  const format = detectOntologyFormat(fileName, raw, input.format);
  const builder = new GraphBuilder();

  if (format === "turtle") {
    parseTurtle(raw, builder);
  } else if (format === "rdf_xml") {
    parseRdfXml(raw, builder);
  } else if (format === "json_ld") {
    parseJsonLd(raw, builder);
  } else if (format === "sql_ddl") {
    parseSqlDdl(raw, builder);
  } else {
    // Fallback attempt: try Turtle parser if unknown format
    parseTurtle(raw, builder);
  }

  finalizePropertyEdges(builder);

  const allNodes = [...builder.nodes.values()];
  const allEdges = [...builder.edges.values()];

  const primaryNodes = allNodes.filter(
    (n) => n.kind === "class" || n.kind === "table",
  );
  const instanceNodes = allNodes.filter((n) => n.kind === "instance");

  const degree = new Map<string, number>();
  for (const e of allEdges) {
    if (e.source) degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
    if (e.target) degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
  }

  const orphanClasses = primaryNodes.filter(
    (n) => (degree.get(n.id) ?? 0) === 0 && n.instanceCount === 0,
  );
  const documentedPrimary = primaryNodes.filter(
    (n) => n.description.length > 0 || (n.hasExplicitLabel && n.label !== n.id),
  );
  const documentationCoverage =
    primaryNodes.length > 0
      ? Number((documentedPrimary.length / primaryNodes.length).toFixed(3))
      : 0;

  const { maxDepth, hasCycle } = computeHierarchyDepth(allNodes, allEdges);
  const connectedComponents = computeConnectedComponents(allNodes, allEdges);

  const issues: OntologyAnalysisIssue[] = [];
  if (allNodes.length === 0) {
    issues.push({
      severity: "warning",
      code: "empty_ontology",
      message:
        "No ontology classes, tables, or typed entities were detected in this file.",
      target: null,
    });
  }
  if (hasCycle) {
    issues.push({
      severity: "warning",
      code: "cyclic_hierarchy",
      message: "Cyclic rdfs:subClassOf inheritance detected in class hierarchy.",
      target: null,
    });
  }
  for (const orphan of orphanClasses.slice(0, 8)) {
    issues.push({
      severity: "warning",
      code: "orphan_class",
      message: `Entity '${orphan.label}' has no relations, hierarchy links, or instances.`,
      target: orphan.id,
    });
  }
  if (primaryNodes.length > 0 && documentationCoverage < 0.5) {
    issues.push({
      severity: "info",
      code: "low_documentation",
      message: `Only ${Math.round(documentationCoverage * 100)}% of classes/tables carry explicit labels or descriptions.`,
      target: null,
    });
  }
  if (connectedComponents > 1 && primaryNodes.length > 2) {
    issues.push({
      severity: "info",
      code: "disconnected_components",
      message: `Graph is split into ${connectedComponents} disconnected components.`,
      target: null,
    });
  }

  issues.push(
    ...collectStructuralValidationIssues({
      builder,
      primaryNodes,
      format,
      maxDepth,
    }),
  );

  // Composite 0-100 structural health score
  let qualityScore = 0;
  if (allNodes.length > 0) {
    const structurePts = Math.min(
      30,
      primaryNodes.length * 6 + Math.min(12, builder.properties.size * 2),
    );
    const nonOrphanRatio =
      primaryNodes.length > 0
        ? (primaryNodes.length - orphanClasses.length) / primaryNodes.length
        : 1;
    const connectivityPts = Math.round(nonOrphanRatio * 30);
    const relDensity = Math.min(
      1,
      allEdges.length / Math.max(1, allNodes.length * 0.8),
    );
    const relationPts = Math.round(relDensity * 20);
    const docPts = Math.round(documentationCoverage * 20);
    const cyclePenalty = hasCycle ? 15 : 0;
    qualityScore = Math.max(
      0,
      Math.min(
        100,
        structurePts + connectivityPts + relationPts + docPts - cyclePenalty,
      ),
    );
  }

  // Prioritize classes/tables first, then instances by degree
  const sortedNodes = [...allNodes].sort((a, b) => {
    const kindScore = (k: OntologyNodeKind) => (k === "instance" ? 1 : 0);
    const diff = kindScore(a.kind) - kindScore(b.kind);
    if (diff !== 0) return diff;
    return (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0);
  });

  const truncated =
    sortedNodes.length > MAX_NODES || allEdges.length > MAX_EDGES;
  const keptNodes = sortedNodes.slice(0, MAX_NODES);
  const keptNodeIds = new Set(keptNodes.map((n) => n.id));
  const keptEdges = allEdges
    .filter(
      (e) =>
        e.source &&
        e.target &&
        keptNodeIds.has(e.source) &&
        keptNodeIds.has(e.target),
    )
    .slice(0, MAX_EDGES);

  const outputNodes: OntologyGraphNode[] = keptNodes.map((n) => ({
    id: n.id,
    label: n.label,
    kind: n.kind,
    description: n.description,
    parentId: n.parentId,
    propertyCount: n.propertyCount,
    instanceCount: n.instanceCount,
  }));

  return {
    fileName,
    format,
    summary: {
      classCount: primaryNodes.length,
      relationCount: allEdges.length,
      propertyCount: builder.properties.size,
      instanceCount: instanceNodes.length,
      axiomCount: builder.axiomCount,
      maxHierarchyDepth: maxDepth,
      orphanClassCount: orphanClasses.length,
      documentationCoverage,
      connectedComponents,
      qualityScore,
    },
    nodes: outputNodes,
    edges: keptEdges,
    issues,
    truncated,
  };
}
