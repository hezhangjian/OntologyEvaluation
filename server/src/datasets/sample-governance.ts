import type { SampleDatasetBlueprint } from "./samples.js";

export const DATA_GOVERNANCE_BLUEPRINT: SampleDatasetBlueprint = {
  name: "Data Governance SKOS",
  description:
    "Enterprise data governance & catalog benchmark combining a W3C SKOS business glossary (.ttl), a relational lakehouse schema (.sql), and data quality rule execution metrics (.csv).",
  files: [
    {
      filename: "governance-glossary.ttl",
      mimeType: "text/turtle",
      content: `@prefix : <http://example.org/governance#> .
@prefix skos: <http://www.w3.org/2004/02/skos/core#> .

:EnterpriseGlossary a skos:ConceptScheme .

:DataAsset a skos:Concept ;
  skos:inScheme :EnterpriseGlossary ;
  skos:prefLabel "Data Asset" ;
  skos:definition "Governed enterprise table, dataset, or semantic model." .

:MasterData a skos:Concept ;
  skos:broader :DataAsset ;
  skos:prefLabel "Master Data" ;
  skos:definition "Authoritative core business entities shared across domains." .

:TransactionalData a skos:Concept ;
  skos:broader :DataAsset ;
  skos:related :MasterData ;
  skos:prefLabel "Transactional Data" ;
  skos:definition "Time-stamped operational records referencing master data." .

:DataQualityRule a skos:Concept ;
  skos:related :MasterData ;
  skos:prefLabel "Data Quality Rule" ;
  skos:definition "Automated completeness, uniqueness, or schema conformance check." .

:StewardDomain a skos:Concept ;
  skos:related :DataAsset ;
  skos:prefLabel "Steward Domain" ;
  skos:definition "Organizational governance domain owning asset compliance." .
`,
    },
    {
      filename: "lakehouse_catalog.sql",
      mimeType: "text/sql",
      content: `-- Enterprise data catalog domains
CREATE TABLE domains (
  domain_id VARCHAR(16) PRIMARY KEY,
  domain_name VARCHAR(64) NOT NULL,
  chief_steward VARCHAR(64) NOT NULL
);

-- Registered lakehouse data assets
CREATE TABLE data_assets (
  asset_id VARCHAR(16) PRIMARY KEY,
  asset_name VARCHAR(64) NOT NULL,
  asset_class VARCHAR(32) NOT NULL,
  domain_id VARCHAR(16) NOT NULL REFERENCES domains(domain_id),
  pii_level VARCHAR(16) NOT NULL
);

-- Data quality rules bound to assets
CREATE TABLE quality_rules (
  rule_id VARCHAR(16) PRIMARY KEY,
  asset_id VARCHAR(16) NOT NULL REFERENCES data_assets(asset_id),
  rule_type VARCHAR(32) NOT NULL,
  pass_rate DECIMAL(5, 2) NOT NULL
);
`,
    },
    {
      filename: "quality_metrics.csv",
      mimeType: "text/csv",
      content: [
        "rule_id,asset_id,asset_name,domain_name,chief_steward,rule_type,pass_rate,failed_rows",
        "DQ-101,AST-01,dim_customer,Finance,Lin Wei,uniqueness,99.8,12",
        "DQ-102,AST-01,dim_customer,Finance,Lin Wei,completeness,97.5,150",
        "DQ-103,AST-02,fact_settlement,Finance,Lin Wei,referential_integrity,99.9,4",
        "DQ-104,AST-03,dim_supplier,SupplyChain,Chen Hao,completeness,94.0,320",
        "DQ-105,AST-04,fact_shipment,SupplyChain,Chen Hao,timeliness,98.2,45",
      ].join("\n"),
    },
  ],
  questions: [
    {
      question:
        "In the W3C SKOS governance glossary, what is the broader parent concept of both Master Data and Transactional Data?",
      expectedAnswer: "Data Asset",
      category: "ontology_hierarchy",
      difficulty: "easy",
      tags: ["skos", "hierarchy"],
    },
    {
      question:
        "According to governance-glossary.ttl, which SKOS concept is directly related to both Transactional Data and Data Quality Rule?",
      expectedAnswer: "Master Data",
      category: "ontology_hierarchy",
      difficulty: "medium",
      tags: ["skos", "related"],
    },
    {
      question:
        "In lakehouse_catalog.sql, which parent table does quality_rules reference, and which table does data_assets reference?",
      expectedAnswer: "quality_rules references data_assets; data_assets references domains",
      category: "schema_relation",
      difficulty: "medium",
      tags: ["sql", "foreign-key"],
      gradingRubric:
        "Must identify both foreign-key links: quality_rules -> data_assets and data_assets -> domains.",
    },
    {
      question:
        "Which Steward Domain and chief steward own the asset dim_supplier that has the lowest Data Quality Rule pass rate (94.0%)?",
      expectedAnswer: "SupplyChain (Chen Hao)",
      category: "cross_table_join",
      difficulty: "medium",
      tags: ["steward", "quality"],
    },
    {
      question:
        "What is the total number of failed_rows across all Finance domain Data Quality Rules (DQ-101, DQ-102, DQ-103)?",
      expectedAnswer: "166",
      category: "aggregation",
      difficulty: "hard",
      tags: ["finance", "aggregation"],
      gradingRubric: "Must sum failed_rows for Finance rules: 12 + 150 + 4 = 166.",
    },
    {
      question:
        "Which Data Asset has the highest Data Quality Rule pass_rate (99.9%) in quality_metrics.csv?",
      expectedAnswer: "fact_settlement (AST-02)",
      category: "entity_lookup",
      difficulty: "easy",
      tags: ["lookup", "metrics"],
    },
  ],
};
