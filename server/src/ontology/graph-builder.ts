import type {
  OntologyEdgeKind,
  OntologyGraphEdge,
  OntologyNodeKind,
} from "@ontology-evaluation/api/types";

export const MAX_NODES = 120;
export const MAX_EDGES = 240;

export interface MutableNode {
  id: string;
  label: string;
  hasExplicitLabel: boolean;
  kind: OntologyNodeKind;
  description: string;
  parentId: string | null;
  propertyCount: number;
  instanceCount: number;
}

export interface PropertyDef {
  id: string;
  label: string;
  kind: "object" | "datatype" | "unknown";
  domains: string[];
  ranges: string[];
  description: string;
}

export class GraphBuilder {
  nodes = new Map<string, MutableNode>();
  edges = new Map<string, OntologyGraphEdge>();
  properties = new Map<string, PropertyDef>();
  axiomCount = 0;

  ensureNode(id: string, kind: OntologyNodeKind, label?: string): MutableNode {
    const cleanId = cleanTerm(id);
    const existing = this.nodes.get(cleanId);
    if (existing) {
      if (existing.kind === "instance" && kind === "class") {
        existing.kind = "class";
      }
      if (label && !existing.hasExplicitLabel) {
        existing.label = label;
        existing.hasExplicitLabel = true;
      }
      return existing;
    }
    const node: MutableNode = {
      id: cleanId,
      label: label || prettifyId(cleanId),
      hasExplicitLabel: Boolean(label),
      kind,
      description: "",
      parentId: null,
      propertyCount: 0,
      instanceCount: 0,
    };
    this.nodes.set(cleanId, node);
    return node;
  }

  setLabel(id: string, label: string): void {
    const cleanId = cleanTerm(id);
    const node = this.nodes.get(cleanId);
    if (node && label.trim()) {
      node.label = label.trim();
      node.hasExplicitLabel = true;
    }
    const prop = this.properties.get(cleanId);
    if (prop && label.trim()) {
      prop.label = label.trim();
    }
  }

  setDescription(id: string, desc: string): void {
    const cleanId = cleanTerm(id);
    const text = desc.trim();
    if (!text) return;
    const node = this.nodes.get(cleanId);
    if (node && !node.description) {
      node.description = text.slice(0, 300);
    }
    const prop = this.properties.get(cleanId);
    if (prop && !prop.description) {
      prop.description = text.slice(0, 300);
    }
  }

  ensureProperty(
    id: string,
    kind: "object" | "datatype" | "unknown",
  ): PropertyDef {
    const cleanId = cleanTerm(id);
    const existing = this.properties.get(cleanId);
    if (existing) {
      if (existing.kind === "unknown" && kind !== "unknown") {
        existing.kind = kind;
      }
      return existing;
    }
    const prop: PropertyDef = {
      id: cleanId,
      label: prettifyId(cleanId),
      kind,
      domains: [],
      ranges: [],
      description: "",
    };
    this.properties.set(cleanId, prop);
    return prop;
  }

  addEdge(
    source: string,
    target: string,
    label: string,
    kind: OntologyEdgeKind,
  ): void {
    const s = cleanTerm(source);
    const t = cleanTerm(target);
    if (!s || !t || s === t) return;
    const key = `${s}|${t}|${kind}|${label}`;
    if (!this.edges.has(key)) {
      this.edges.set(key, { source: s, target: t, label, kind });
    }
  }
}

export function cleanTerm(raw: string): string {
  let s = raw.trim();
  if (s.startsWith("<") && s.endsWith(">")) {
    s = s.slice(1, -1).trim();
  }
  if (s.includes("#")) {
    const tail = s.slice(s.lastIndexOf("#") + 1);
    if (tail) return tail;
  }
  if (/^https?:\/\//i.test(s) && s.includes("/")) {
    const tail = s.replace(/\/+$/, "").split("/").pop();
    if (tail) return tail;
  }
  if (s.startsWith(":")) {
    return s.slice(1);
  }
  if (s.includes(":")) {
    const idx = s.indexOf(":");
    const prefix = s.slice(0, idx);
    const local = s.slice(idx + 1);
    if (
      prefix &&
      local &&
      !["rdf", "rdfs", "owl", "xsd", "skos", "dc", "dcterms"].includes(prefix)
    ) {
      return local;
    }
  }
  return s.replace(/^["`']|["`']$/g, "").trim();
}

export function prettifyId(id: string): string {
  return id.replace(/^:/, "").trim() || id;
}

export function isBuiltinMetaTerm(raw: string): boolean {
  const lower = raw.trim().toLowerCase();
  return (
    lower.startsWith("owl:") ||
    lower.startsWith("rdf:") ||
    lower.startsWith("rdfs:") ||
    lower.startsWith("xsd:") ||
    lower.includes("www.w3.org/2002/07/owl") ||
    lower.includes("www.w3.org/1999/02/22-rdf-syntax-ns") ||
    lower.includes("www.w3.org/2000/01/rdf-schema") ||
    lower.includes("www.w3.org/2001/xmlschema")
  );
}

export function stripLiteralValue(token: string): string | null {
  const trimmed = token.trim();
  const tripleDouble = trimmed.match(
    /^"""([\s\S]*?)"""(?:@[a-zA-Z-]+|\^\^\S+)?$/,
  );
  if (tripleDouble) return tripleDouble[1].trim();
  const singleDouble = trimmed.match(
    /^"((?:[^"\\]|\\.)*)"(?:@[a-zA-Z-]+|\^\^\S+)?$/,
  );
  if (singleDouble) {
    return singleDouble[1].replace(/\\"/g, '"').replace(/\\n/g, " ").trim();
  }
  const singleQuote = trimmed.match(
    /^'((?:[^'\\]|\\.)*)'(?:@[a-zA-Z-]+|\^\^\S+)?$/,
  );
  if (singleQuote) {
    return singleQuote[1].replace(/\\'/g, "'").trim();
  }
  return null;
}

export function isLiteralToken(token: string): boolean {
  const t = token.trim();
  return (
    t.startsWith('"') ||
    t.startsWith("'") ||
    /^-?\d+(?:\.\d+)?$/.test(t) ||
    t === "true" ||
    t === "false"
  );
}

export function applyTriple(
  subject: string,
  predicate: string,
  obj: string,
  builder: GraphBuilder,
): void {
  const predNorm = predicate.toLowerCase();
  const objNorm = obj.toLowerCase();

  if (
    predNorm === "a" ||
    predNorm === "rdf:type" ||
    predNorm.endsWith("#type>")
  ) {
    if (
      objNorm === "owl:class" ||
      objNorm === "rdfs:class" ||
      objNorm === "skos:concept" ||
      objNorm.endsWith("#class>") ||
      objNorm.endsWith("#concept>")
    ) {
      builder.ensureNode(subject, "class");
      return;
    }
    if (
      objNorm === "owl:objectproperty" ||
      objNorm.endsWith("#objectproperty>")
    ) {
      builder.ensureProperty(subject, "object");
      return;
    }
    if (
      objNorm === "owl:datatypeproperty" ||
      objNorm.endsWith("#datatypeproperty>")
    ) {
      builder.ensureProperty(subject, "datatype");
      return;
    }
    if (objNorm === "rdf:property" || objNorm.endsWith("#property>")) {
      builder.ensureProperty(subject, "unknown");
      return;
    }
    if (
      objNorm === "owl:ontology" ||
      objNorm === "skos:conceptscheme" ||
      objNorm.endsWith("#ontology>") ||
      objNorm.endsWith("#conceptscheme>")
    ) {
      return;
    }
    if (
      objNorm === "owl:namedindividual" ||
      objNorm.endsWith("#namedindividual>")
    ) {
      builder.ensureNode(subject, "instance");
      return;
    }
    if (!isBuiltinMetaTerm(obj)) {
      const inst = builder.ensureNode(subject, "instance");
      const cls = builder.ensureNode(obj, "class");
      cls.instanceCount += 1;
      inst.parentId = cls.id;
      builder.addEdge(inst.id, cls.id, "rdf:type", "instanceOf");
    }
    return;
  }

  if (
    predNorm === "rdfs:subclassof" ||
    predNorm === "skos:broader" ||
    predNorm.endsWith("#subclassof>") ||
    predNorm.endsWith("#broader>")
  ) {
    if (!isBuiltinMetaTerm(obj) && !isLiteralToken(obj)) {
      const child = builder.ensureNode(subject, "class");
      const parent = builder.ensureNode(obj, "class");
      child.parentId = parent.id;
      builder.addEdge(child.id, parent.id, "subClassOf", "subClassOf");
    }
    return;
  }

  if (predNorm === "skos:narrower" || predNorm.endsWith("#narrower>")) {
    if (!isBuiltinMetaTerm(obj) && !isLiteralToken(obj)) {
      const parent = builder.ensureNode(subject, "class");
      const child = builder.ensureNode(obj, "class");
      child.parentId = parent.id;
      builder.addEdge(child.id, parent.id, "subClassOf", "subClassOf");
    }
    return;
  }

  if (predNorm === "skos:related" || predNorm.endsWith("#related>")) {
    if (!isBuiltinMetaTerm(obj) && !isLiteralToken(obj)) {
      const src = builder.ensureNode(subject, "class");
      const dst = builder.ensureNode(obj, "class");
      builder.addEdge(src.id, dst.id, "related", "objectProperty");
    }
    return;
  }

  if (
    predNorm === "skos:inscheme" ||
    predNorm === "skos:hastopconcept" ||
    predNorm === "skos:topconceptof"
  ) {
    return;
  }

  if (predNorm === "rdfs:domain" || predNorm.endsWith("#domain>")) {
    const prop = builder.ensureProperty(subject, "unknown");
    if (!isBuiltinMetaTerm(obj) && !isLiteralToken(obj)) {
      const domainCls = builder.ensureNode(obj, "class");
      if (!prop.domains.includes(domainCls.id)) {
        prop.domains.push(domainCls.id);
        domainCls.propertyCount += 1;
      }
    }
    return;
  }

  if (predNorm === "rdfs:range" || predNorm.endsWith("#range>")) {
    const prop = builder.ensureProperty(subject, "unknown");
    if (!isLiteralToken(obj)) {
      if (isBuiltinMetaTerm(obj)) {
        if (prop.kind === "unknown") prop.kind = "datatype";
      } else {
        const rangeCls = builder.ensureNode(obj, "class");
        if (prop.kind === "unknown") prop.kind = "object";
        if (!prop.ranges.includes(rangeCls.id)) {
          prop.ranges.push(rangeCls.id);
        }
      }
    }
    return;
  }

  if (
    predNorm === "rdfs:label" ||
    predNorm === "skos:preflabel" ||
    predNorm.endsWith("#label>")
  ) {
    const lit = stripLiteralValue(obj);
    if (lit) {
      builder.setLabel(subject, lit);
    }
    return;
  }

  if (
    predNorm === "rdfs:comment" ||
    predNorm === "skos:definition" ||
    predNorm === "dc:description" ||
    predNorm === "dcterms:description" ||
    predNorm.endsWith("#comment>")
  ) {
    const lit = stripLiteralValue(obj);
    if (lit) {
      builder.setDescription(subject, lit);
    }
    return;
  }

  if (!isBuiltinMetaTerm(predicate)) {
    const subjNode = builder.ensureNode(subject, "instance");
    if (isLiteralToken(obj)) {
      subjNode.propertyCount += 1;
      builder.ensureProperty(predicate, "datatype");
    } else if (!isBuiltinMetaTerm(obj)) {
      const objNode = builder.ensureNode(obj, "instance");
      builder.ensureProperty(predicate, "object");
      builder.addEdge(
        subjNode.id,
        objNode.id,
        prettifyId(cleanTerm(predicate)),
        "relation",
      );
    }
  }
}

export function finalizePropertyEdges(builder: GraphBuilder): void {
  for (const prop of builder.properties.values()) {
    if (prop.domains.length > 0 && prop.ranges.length > 0) {
      for (const dom of prop.domains) {
        for (const rng of prop.ranges) {
          builder.addEdge(dom, rng, prop.label, "objectProperty");
        }
      }
    }
  }
}
