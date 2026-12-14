import type {
  OntologyAnalysis,
  OntologyDiffResult,
  OntologyGraphEdge,
  OntologyGraphNode,
} from "@ontology-evaluation/api/types";

function normalizeKey(s: string | undefined): string {
  return (s ?? "").trim().toLowerCase();
}

function edgeSignature(e: OntologyGraphEdge): string {
  return `${normalizeKey(e.source)}|${normalizeKey(e.target)}|${e.kind ?? ""}|${normalizeKey(e.label)}`;
}

export function computeOntologyDiff(
  base: OntologyAnalysis,
  candidate: OntologyAnalysis,
): OntologyDiffResult {
  const basePrimary = (base.nodes ?? []).filter((n) => n.kind !== "instance");
  const candPrimary = (candidate.nodes ?? []).filter(
    (n) => n.kind !== "instance",
  );

  const baseNodeMap = new Map<string, OntologyGraphNode>();
  for (const n of basePrimary) {
    const k = normalizeKey(n.id);
    if (k) baseNodeMap.set(k, n);
  }
  const candNodeMap = new Map<string, OntologyGraphNode>();
  for (const n of candPrimary) {
    const k = normalizeKey(n.id);
    if (k) candNodeMap.set(k, n);
  }

  const addedClasses: OntologyGraphNode[] = [];
  const removedClasses: OntologyGraphNode[] = [];
  let retainedClassCount = 0;

  for (const [k, node] of candNodeMap.entries()) {
    if (baseNodeMap.has(k)) retainedClassCount += 1;
    else addedClasses.push(node);
  }
  for (const [k, node] of baseNodeMap.entries()) {
    if (!candNodeMap.has(k)) removedClasses.push(node);
  }

  const baseEdgeMap = new Map<string, OntologyGraphEdge>();
  for (const e of base.edges ?? []) {
    baseEdgeMap.set(edgeSignature(e), e);
  }
  const candEdgeMap = new Map<string, OntologyGraphEdge>();
  for (const e of candidate.edges ?? []) {
    candEdgeMap.set(edgeSignature(e), e);
  }

  const addedEdges: OntologyGraphEdge[] = [];
  const removedEdges: OntologyGraphEdge[] = [];
  let retainedEdgeCount = 0;

  for (const [sig, edge] of candEdgeMap.entries()) {
    if (baseEdgeMap.has(sig)) retainedEdgeCount += 1;
    else addedEdges.push(edge);
  }
  for (const [sig, edge] of baseEdgeMap.entries()) {
    if (!candEdgeMap.has(sig)) removedEdges.push(edge);
  }

  const bs = base.summary ?? {};
  const cs = candidate.summary ?? {};

  return {
    base,
    candidate,
    delta: {
      classDelta: (cs.classCount ?? 0) - (bs.classCount ?? 0),
      propertyDelta: (cs.propertyCount ?? 0) - (bs.propertyCount ?? 0),
      relationDelta: (cs.relationCount ?? 0) - (bs.relationCount ?? 0),
      instanceDelta: (cs.instanceCount ?? 0) - (bs.instanceCount ?? 0),
      depthDelta: (cs.maxHierarchyDepth ?? 0) - (bs.maxHierarchyDepth ?? 0),
      orphanDelta: (cs.orphanClassCount ?? 0) - (bs.orphanClassCount ?? 0),
      documentationCoverageDelta: Number(
        ((cs.documentationCoverage ?? 0) - (bs.documentationCoverage ?? 0)).toFixed(3),
      ),
      qualityScoreDelta: (cs.qualityScore ?? 0) - (bs.qualityScore ?? 0),
    },
    addedClasses,
    removedClasses,
    retainedClassCount,
    addedEdges,
    removedEdges,
    retainedEdgeCount,
  };
}
