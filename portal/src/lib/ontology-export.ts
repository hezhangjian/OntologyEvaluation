import type { OntologyAnalysis } from "@ontology-evaluation/api/types";

function sanitizeMermaidId(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_]/g, "_").replace(/^_+/, "");
  return cleaned && /^[A-Za-z_]/.test(cleaned) ? cleaned : `N_${cleaned || "entity"}`;
}

function escapeTurtleString(raw: string): string {
  return raw
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ");
}

function sanitizeLocalName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return cleaned && /^[A-Za-z_]/.test(cleaned) ? cleaned : `Entity_${cleaned || "1"}`;
}

/**
 * Exports an analyzed ontology or SQL schema graph as a Mermaid classDiagram.
 */
export function exportOntologyAsMermaid(analysis: OntologyAnalysis): string {
  const nodes = analysis.nodes ?? [];
  const edges = analysis.edges ?? [];
  const lines: string[] = ["classDiagram"];

  const idMap = new Map<string, string>();
  for (const n of nodes) {
    if (!n.id) continue;
    const mId = sanitizeMermaidId(n.id);
    idMap.set(n.id, mId);
    const label = (n.label || n.id).replace(/"/g, "'");
    lines.push(`  class ${mId}["${label}"]`);
    if (n.kind === "table") {
      lines.push(`  <<table/entity>> ${mId}`);
    } else if (n.kind === "instance") {
      lines.push(`  <<instance>> ${mId}`);
    }
  }

  for (const e of edges) {
    const src = e.source ? idMap.get(e.source) : undefined;
    const dst = e.target ? idMap.get(e.target) : undefined;
    if (!src || !dst) continue;
    const label = (e.label || e.kind || "relatesTo").replace(/:/g, " ");
    if (e.kind === "subClassOf") {
      lines.push(`  ${dst} <|-- ${src} : subClassOf`);
    } else if (e.kind === "instanceOf") {
      lines.push(`  ${dst} <|.. ${src} : rdf:type`);
    } else {
      lines.push(`  ${src} --> ${dst} : ${label}`);
    }
  }

  return `${lines.join("\n")}\n`;
}

/**
 * Converts any analyzed ontology or SQL DDL graph into clean W3C Turtle (.ttl).
 */
export function exportOntologyAsTurtle(analysis: OntologyAnalysis): string {
  const nodes = analysis.nodes ?? [];
  const edges = analysis.edges ?? [];
  const lines: string[] = [
    "@prefix : <http://example.org/ontology#> .",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix rdf: <http://www.w3.org/1999/02/22-rdf-syntax-ns#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "",
  ];

  const localMap = new Map<string, string>();
  for (const n of nodes) {
    if (!n.id) continue;
    localMap.set(n.id, sanitizeLocalName(n.id));
  }

  for (const n of nodes) {
    if (!n.id) continue;
    const local = localMap.get(n.id)!;
    const rdfType =
      n.kind === "instance" ? "owl:NamedIndividual" : "owl:Class";
    const clauses: string[] = [`a ${rdfType}`];
    if (n.label) {
      clauses.push(`rdfs:label "${escapeTurtleString(n.label)}"`);
    }
    if (n.description) {
      clauses.push(`rdfs:comment "${escapeTurtleString(n.description)}"`);
    }
    if (n.parentId && localMap.has(n.parentId) && n.kind !== "instance") {
      clauses.push(`rdfs:subClassOf :${localMap.get(n.parentId)}`);
    }
    lines.push(`:${local} ${clauses.join(" ;\n  ")} .`);
    lines.push("");
  }

  const seenProps = new Set<string>();
  for (const e of edges) {
    if (e.kind === "subClassOf" || e.kind === "instanceOf") continue;
    const src = e.source ? localMap.get(e.source) : undefined;
    const dst = e.target ? localMap.get(e.target) : undefined;
    if (!src || !dst) continue;
    const propName = sanitizeLocalName(e.label || "relatesTo");
    const dedupeKey = `${propName}|${src}|${dst}`;
    if (seenProps.has(dedupeKey)) continue;
    seenProps.add(dedupeKey);
    lines.push(
      `:${propName} a owl:ObjectProperty ;\n  rdfs:label "${escapeTurtleString(e.label || propName)}" ;\n  rdfs:domain :${src} ;\n  rdfs:range :${dst} .`,
    );
    lines.push("");
  }

  return lines.join("\n").trimEnd() + "\n";
}

/**
 * Converts any analyzed ontology or SQL DDL graph into portable JSON-LD.
 */
export function exportOntologyAsJsonLd(analysis: OntologyAnalysis): string {
  const nodes = analysis.nodes ?? [];
  const edges = analysis.edges ?? [];

  const graph: Array<Record<string, unknown>> = [];
  for (const n of nodes) {
    if (!n.id) continue;
    const entry: Record<string, unknown> = {
      "@id": `ex:${sanitizeLocalName(n.id)}`,
      "@type": n.kind === "instance" ? "owl:NamedIndividual" : "owl:Class",
      "rdfs:label": n.label || n.id,
    };
    if (n.description) {
      entry["rdfs:comment"] = n.description;
    }
    if (n.parentId && n.kind !== "instance") {
      entry["rdfs:subClassOf"] = { "@id": `ex:${sanitizeLocalName(n.parentId)}` };
    }
    graph.push(entry);
  }

  for (const e of edges) {
    if (e.kind === "subClassOf" || e.kind === "instanceOf") continue;
    if (!e.source || !e.target) continue;
    const propId = sanitizeLocalName(e.label || "relatesTo");
    graph.push({
      "@id": `ex:${propId}`,
      "@type": "owl:ObjectProperty",
      "rdfs:label": e.label || propId,
      "rdfs:domain": { "@id": `ex:${sanitizeLocalName(e.source)}` },
      "rdfs:range": { "@id": `ex:${sanitizeLocalName(e.target)}` },
    });
  }

  return `${JSON.stringify(
    {
      "@context": {
        ex: "http://example.org/ontology#",
        owl: "http://www.w3.org/2002/07/owl#",
        rdfs: "http://www.w3.org/2000/01/rdf-schema#",
      },
      "@graph": graph,
    },
    null,
    2,
  )}\n`;
}
