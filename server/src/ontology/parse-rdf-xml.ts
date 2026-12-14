import { applyTriple, type GraphBuilder } from "./graph-builder.js";

export function parseRdfXml(content: string, builder: GraphBuilder): void {
  const blockRegex =
    /<(owl:Class|rdfs:Class|skos:Concept|owl:ObjectProperty|owl:DatatypeProperty|rdf:Property|owl:NamedIndividual|rdf:Description)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/gi;

  for (const match of content.matchAll(blockRegex)) {
    const tag = match[1].toLowerCase();
    const attrs = match[2] || "";
    const inner = match[3] || "";
    const idMatch = attrs.match(/\brdf:(?:about|ID)\s*=\s*["']([^"']+)["']/i);
    if (!idMatch) continue;
    const subject = idMatch[1];
    builder.axiomCount += 1;

    if (
      tag === "owl:class" ||
      tag === "rdfs:class" ||
      tag === "skos:concept"
    ) {
      builder.ensureNode(subject, "class");
    } else if (tag === "owl:objectproperty") {
      builder.ensureProperty(subject, "object");
    } else if (tag === "owl:datatypeproperty") {
      builder.ensureProperty(subject, "datatype");
    } else if (tag === "rdf:property") {
      builder.ensureProperty(subject, "unknown");
    } else if (tag === "owl:namedindividual") {
      builder.ensureNode(subject, "instance");
    }

    for (const subMatch of inner.matchAll(
      /<(?:rdfs:subClassOf|skos:broader)\b[^>]*\brdf:resource\s*=\s*["']([^"']+)["']/gi,
    )) {
      builder.axiomCount += 1;
      applyTriple(subject, "rdfs:subClassOf", subMatch[1], builder);
    }

    for (const relMatch of inner.matchAll(
      /<skos:related\b[^>]*\brdf:resource\s*=\s*["']([^"']+)["']/gi,
    )) {
      builder.axiomCount += 1;
      applyTriple(subject, "skos:related", relMatch[1], builder);
    }

    for (const typeMatch of inner.matchAll(
      /<rdf:type\b[^>]*\brdf:resource\s*=\s*["']([^"']+)["']/gi,
    )) {
      builder.axiomCount += 1;
      applyTriple(subject, "rdf:type", typeMatch[1], builder);
    }

    for (const domMatch of inner.matchAll(
      /<rdfs:domain\b[^>]*\brdf:resource\s*=\s*["']([^"']+)["']/gi,
    )) {
      builder.axiomCount += 1;
      applyTriple(subject, "rdfs:domain", domMatch[1], builder);
    }

    for (const rngMatch of inner.matchAll(
      /<rdfs:range\b[^>]*\brdf:resource\s*=\s*["']([^"']+)["']/gi,
    )) {
      builder.axiomCount += 1;
      applyTriple(subject, "rdfs:range", rngMatch[1], builder);
    }

    const labelMatch = inner.match(
      /<(?:rdfs:label|skos:prefLabel)\b[^>]*>([^<]+)<\/(?:rdfs:label|skos:prefLabel)>/i,
    );
    if (labelMatch) {
      builder.setLabel(subject, labelMatch[1].trim());
    }
    const commentMatch = inner.match(
      /<(?:rdfs:comment|skos:definition)\b[^>]*>([^<]+)<\/(?:rdfs:comment|skos:definition)>/i,
    );
    if (commentMatch) {
      builder.setDescription(subject, commentMatch[1].trim());
    }
  }
}
