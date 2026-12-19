import assert from "node:assert/strict";
import { describe, it } from "vitest";
import type { OntologyAnalysis } from "@ontology-evaluation/api/types";
import {
  exportOntologyAsJsonLd,
  exportOntologyAsMermaid,
  exportOntologyAsTurtle,
} from "./ontology-export.ts";

const SAMPLE_ANALYSIS: OntologyAnalysis = {
  format: "sql_ddl",
  nodes: [
    {
      id: "DomainEntity",
      label: "Domain Entity",
      kind: "class",
      description: "Root concept",
      parentId: null,
      propertyCount: 0,
      instanceCount: 0,
    },
    {
      id: "customers",
      label: "Customers",
      kind: "table",
      description: "Customer master records",
      parentId: "DomainEntity",
      propertyCount: 4,
      instanceCount: 0,
    },
    {
      id: "orders",
      label: "Orders",
      kind: "table",
      description: "Enterprise orders",
      parentId: "DomainEntity",
      propertyCount: 4,
      instanceCount: 0,
    },
  ],
  edges: [
    {
      source: "customers",
      target: "DomainEntity",
      label: "subClassOf",
      kind: "subClassOf",
    },
    {
      source: "orders",
      target: "customers",
      label: "customer_id",
      kind: "foreignKey",
    },
  ],
};

describe("ontology-export", () => {
  it("exports valid Mermaid classDiagram with inheritance and relations", () => {
    const mmd = exportOntologyAsMermaid(SAMPLE_ANALYSIS);
    assert.ok(mmd.startsWith("classDiagram\n"));
    assert.ok(mmd.includes('class customers["Customers"]'));
    assert.ok(mmd.includes("DomainEntity <|-- customers : subClassOf"));
    assert.ok(mmd.includes("orders --> customers : customer_id"));
  });

  it("converts SQL DDL analysis into clean W3C Turtle OWL", () => {
    const ttl = exportOntologyAsTurtle(SAMPLE_ANALYSIS);
    assert.ok(ttl.includes("@prefix owl:"));
    assert.ok(ttl.includes(':customers a owl:Class'));
    assert.ok(ttl.includes("rdfs:subClassOf :DomainEntity"));
    assert.ok(ttl.includes(":customer_id a owl:ObjectProperty"));
    assert.ok(ttl.includes("rdfs:domain :orders"));
    assert.ok(ttl.includes("rdfs:range :customers"));
  });

  it("converts analysis into valid JSON-LD @graph payload", () => {
    const raw = exportOntologyAsJsonLd(SAMPLE_ANALYSIS);
    const parsed = JSON.parse(raw) as {
      "@context": Record<string, string>;
      "@graph": Array<Record<string, unknown>>;
    };
    assert.ok(parsed["@context"].owl);
    assert.equal(parsed["@graph"].length, 4);
    assert.ok(
      parsed["@graph"].some(
        (item) => item["@id"] === "ex:customer_id" && item["@type"] === "owl:ObjectProperty",
      ),
    );
  });
});
