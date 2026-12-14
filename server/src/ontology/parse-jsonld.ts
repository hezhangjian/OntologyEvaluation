import { ValidationError } from "../shared/errors.js";
import { applyTriple, type GraphBuilder } from "./graph-builder.js";

function extractLiteralText(raw: unknown): string {
  if (typeof raw === "string") return raw.trim();
  if (Array.isArray(raw)) {
    for (const item of raw) {
      const text = extractLiteralText(item);
      if (text) return text;
    }
    return "";
  }
  if (raw && typeof raw === "object" && "@value" in raw) {
    const val = (raw as Record<string, unknown>)["@value"];
    return typeof val === "string" ? val.trim() : String(val ?? "").trim();
  }
  return "";
}

export function parseJsonLd(content: string, builder: GraphBuilder): void {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new ValidationError(
      "Failed to parse JSON/JSON-LD ontology content.",
    );
  }

  const root = parsed as Record<string, unknown>;
  const graphItems: unknown[] = Array.isArray(parsed)
    ? parsed
    : Array.isArray(root["@graph"])
      ? (root["@graph"] as unknown[])
      : root && typeof root === "object" && ("@id" in root || "@type" in root)
        ? [root]
        : [];

  for (const item of graphItems) {
    if (!item || typeof item !== "object") continue;
    const obj = item as Record<string, unknown>;
    const id = String(obj["@id"] ?? obj.id ?? "").trim();
    if (!id) continue;
    const rawTypes = obj["@type"] ?? obj.type;
    const types = Array.isArray(rawTypes)
      ? rawTypes.map(String)
      : rawTypes
        ? [String(rawTypes)]
        : [];
    for (const t of types) {
      builder.axiomCount += 1;
      applyTriple(id, "rdf:type", t, builder);
    }
    const label = extractLiteralText(
      obj["rdfs:label"] ?? obj["skos:prefLabel"] ?? obj.label ?? obj.name,
    );
    if (label) {
      builder.setLabel(id, label);
    }
    const desc = extractLiteralText(
      obj["rdfs:comment"] ??
        obj["skos:definition"] ??
        obj.description ??
        obj.comment,
    );
    if (desc) {
      builder.setDescription(id, desc);
    }
    const extractIds = (raw: unknown): string[] => {
      const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
      const out: string[] = [];
      for (const entry of list) {
        const val =
          typeof entry === "string"
            ? entry
            : typeof entry === "object" && entry && "@id" in entry
              ? String((entry as Record<string, unknown>)["@id"])
              : "";
        if (val.trim()) out.push(val.trim());
      }
      return out;
    };

    for (const parentId of extractIds(
      obj["rdfs:subClassOf"] ?? obj["skos:broader"] ?? obj.subClassOf,
    )) {
      builder.axiomCount += 1;
      applyTriple(id, "rdfs:subClassOf", parentId, builder);
    }
    for (const childId of extractIds(obj["skos:narrower"])) {
      builder.axiomCount += 1;
      applyTriple(id, "skos:narrower", childId, builder);
    }
    for (const relId of extractIds(obj["skos:related"])) {
      builder.axiomCount += 1;
      applyTriple(id, "skos:related", relId, builder);
    }
    for (const domainId of extractIds(obj["rdfs:domain"] ?? obj.domain)) {
      builder.axiomCount += 1;
      applyTriple(id, "rdfs:domain", domainId, builder);
    }
    for (const rangeId of extractIds(obj["rdfs:range"] ?? obj.range)) {
      builder.axiomCount += 1;
      applyTriple(id, "rdfs:range", rangeId, builder);
    }
  }

  // Also support custom JSON schema/ontology exports: { classes/entities/nodes, relations/edges }
  if (root && typeof root === "object" && !Array.isArray(root)) {
    const classList = (root.classes ?? root.entities ?? root.nodes) as unknown;
    if (Array.isArray(classList)) {
      for (const c of classList) {
        if (typeof c === "string") {
          builder.axiomCount += 1;
          builder.ensureNode(c, "class");
        } else if (c && typeof c === "object") {
          const rec = c as Record<string, unknown>;
          const cid = String(rec.id ?? rec.name ?? "").trim();
          if (!cid) continue;
          builder.axiomCount += 1;
          const node = builder.ensureNode(
            cid,
            rec.kind === "instance" ? "instance" : "class",
            typeof rec.label === "string" ? rec.label : undefined,
          );
          if (typeof rec.description === "string") {
            node.description = rec.description.slice(0, 300);
          }
          if (Array.isArray(rec.properties)) {
            node.propertyCount += rec.properties.length;
          }
          if (
            typeof rec.parent === "string" ||
            typeof rec.subClassOf === "string"
          ) {
            const p = String(rec.parent ?? rec.subClassOf);
            const parentNode = builder.ensureNode(p, "class");
            node.parentId = parentNode.id;
            builder.addEdge(node.id, parentNode.id, "subClassOf", "subClassOf");
          }
        }
      }
    }

    const relList = (root.relations ??
      root.edges ??
      root.properties) as unknown;
    if (Array.isArray(relList)) {
      for (const r of relList) {
        if (!r || typeof r !== "object") continue;
        const rec = r as Record<string, unknown>;
        const src = String(rec.source ?? rec.from ?? rec.domain ?? "").trim();
        const dst = String(rec.target ?? rec.to ?? rec.range ?? "").trim();
        const label = String(
          rec.label ?? rec.name ?? rec.predicate ?? "relatesTo",
        ).trim();
        if (src && dst) {
          builder.axiomCount += 1;
          builder.ensureNode(src, "class");
          builder.ensureNode(dst, "class");
          builder.ensureProperty(label, "object");
          builder.addEdge(src, dst, label, "objectProperty");
        }
      }
    }
  }
}
