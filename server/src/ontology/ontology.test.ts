import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import type {
  Dataset,
  DatasetDocument,
  OntologyAnalysis,
  OntologyDiffResult,
  SynthesizeOntologyFromCsvResp,
} from '@ontology-evaluation/api/types';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { analyzeOntologyContent } from './analyzer.js';
import { computeOntologyDiff } from './diff.js';
import { synthesizeOntologyFromCsvFiles } from './synthesize-from-csv.js';

function buildMultipartUpload(fileName: string, content: string) {
  const boundary = '----oeOntologyBoundary12345';
  const body = Buffer.concat([
    Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${fileName}"\r\nContent-Type: text/plain\r\n\r\n`,
      'utf8',
    ),
    Buffer.from(content, 'utf8'),
    Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8'),
  ]);
  return {
    contentType: `multipart/form-data; boundary=${boundary}`,
    body,
  };
}

describe('Ontology structural engine and REST endpoints', () => {
  let app: FastifyInstance;

  beforeEach(async () => {
    app = await buildApp({ dbPath: ':memory:' });
  });

  afterEach(async () => {
    await app.close();
  });

  it('parses Turtle, OWL/RDF-XML, JSON-LD (@graph + @value), W3C SKOS, and SQL DDL with equivalent concepts', () => {
    const turtle = `
      @prefix : <http://example.org/shop#> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

      :Customer a owl:Class ;
        rdfs:label "Customer" ;
        rdfs:comment "Registered buyer" .
      :VipCustomer a owl:Class ;
        rdfs:subClassOf :Customer ;
        rdfs:label "VIP Customer" .
      :Order a owl:Class ;
        rdfs:label "Order" .
      :placedBy a owl:ObjectProperty ;
        rdfs:domain :Order ;
        rdfs:range :Customer ;
        rdfs:label "placed by" .
    `;
    const ttlRes = analyzeOntologyContent({
      content: turtle,
      fileName: 'shop.ttl',
    });
    assert.equal(ttlRes.format, 'turtle');
    assert.equal(ttlRes.summary?.classCount, 3);
    assert.equal(ttlRes.summary?.maxHierarchyDepth, 1);
    assert.equal(ttlRes.summary?.orphanClassCount, 0);
    assert.ok((ttlRes.summary?.qualityScore ?? 0) >= 60);

    const owlXml = `
      <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"
               xmlns:rdfs="http://www.w3.org/2000/01/rdf-schema#"
               xmlns:owl="http://www.w3.org/2002/07/owl#">
        <owl:Class rdf:about="http://example.org/shop#Customer">
          <rdfs:label>Customer</rdfs:label>
        </owl:Class>
        <owl:Class rdf:about="http://example.org/shop#VipCustomer">
          <rdfs:subClassOf rdf:resource="http://example.org/shop#Customer"/>
          <rdfs:label>VIP Customer</rdfs:label>
        </owl:Class>
        <owl:Class rdf:about="http://example.org/shop#Order">
          <rdfs:label>Order</rdfs:label>
        </owl:Class>
        <owl:ObjectProperty rdf:about="http://example.org/shop#placedBy">
          <rdfs:domain rdf:resource="http://example.org/shop#Order"/>
          <rdfs:range rdf:resource="http://example.org/shop#Customer"/>
        </owl:ObjectProperty>
      </rdf:RDF>
    `;
    const owlRes = analyzeOntologyContent({
      content: owlXml,
      fileName: 'shop.owl',
    });
    assert.equal(owlRes.format, 'rdf_xml');
    assert.equal(owlRes.summary?.classCount, 3);
    assert.equal(owlRes.summary?.relationCount, ttlRes.summary?.relationCount);

    const jsonLd = JSON.stringify({
      '@context': {
        rdfs: 'http://www.w3.org/2000/01/rdf-schema#',
        owl: 'http://www.w3.org/2002/07/owl#',
      },
      '@graph': [
        {
          '@id': 'ex:Customer',
          '@type': 'owl:Class',
          'rdfs:label': [{ '@value': 'Customer', '@language': 'en' }],
        },
        {
          '@id': 'ex:Order',
          '@type': 'owl:Class',
          'rdfs:label': { '@value': 'Order', '@language': 'en' },
        },
        {
          '@id': 'ex:placedBy',
          '@type': 'owl:ObjectProperty',
          'rdfs:domain': { '@id': 'ex:Order' },
          'rdfs:range': { '@id': 'ex:Customer' },
        },
      ],
    });
    const jldRes = analyzeOntologyContent({
      content: jsonLd,
      fileName: 'shop.jsonld',
    });
    assert.equal(jldRes.format, 'json_ld');
    assert.equal(jldRes.summary?.classCount, 2);
    assert.equal(jldRes.edges?.length, 1);
    assert.equal(jldRes.nodes?.find((n) => n.id === 'Customer')?.label, 'Customer');

    const skosTtl = `
      @prefix skos: <http://www.w3.org/2004/02/skos/core#> .
      @prefix : <http://example.org/gov#> .

      :DataAsset a skos:Concept ;
        skos:prefLabel "Data Asset" ;
        skos:definition "Enterprise governed dataset" .
      :PiiAsset a skos:Concept ;
        skos:broader :DataAsset ;
        skos:prefLabel "PII Asset" .
      :MaskingPolicy a skos:Concept ;
        skos:related :PiiAsset ;
        skos:prefLabel "Masking Policy" .
    `;
    const skosRes = analyzeOntologyContent({
      content: skosTtl,
      fileName: 'governance.ttl',
    });
    assert.equal(skosRes.summary?.classCount, 3);
    assert.equal(skosRes.summary?.maxHierarchyDepth, 1);
    assert.equal(skosRes.summary?.orphanClassCount, 0);

    const sqlDdl = `
      -- Master customer table
      CREATE TABLE customer (
        id VARCHAR(32) PRIMARY KEY,
        name VARCHAR(128) NOT NULL
      );
      CREATE TABLE sales_order (
        id VARCHAR(32) PRIMARY KEY,
        customer_id VARCHAR(32) NOT NULL REFERENCES customer(id),
        amount DECIMAL(12, 2)
      );
    `;
    const sqlRes = analyzeOntologyContent({
      content: sqlDdl,
      fileName: 'schema.sql',
    });
    assert.equal(sqlRes.format, 'sql_ddl');
    assert.equal(sqlRes.summary?.classCount, 2);
    assert.equal(sqlRes.edges?.[0]?.kind, 'foreignKey');
  });

  it('flags SHACL structural diagnostics and computes structural ontology diffs', () => {
    const flawed = `
      @prefix : <http://example.org/bad#> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

      :A a owl:Class ; rdfs:subClassOf :B ; rdfs:label "Dup" .
      :B a owl:Class ; rdfs:subClassOf :A ; rdfs:label "Dup" .
      :Lonely a owl:Class .
      :danglingRel a owl:ObjectProperty ; rdfs:domain :A .
      :selfRel a owl:ObjectProperty ; rdfs:domain :A ; rdfs:range :A .
    `;
    const analysis = analyzeOntologyContent({ content: flawed });
    const issueCodes = new Set(analysis.issues?.map((i) => i.code));
    assert.ok(issueCodes.has('cyclic_hierarchy'));
    assert.ok(issueCodes.has('orphan_class'));
    assert.ok(issueCodes.has('duplicate_label'));
    assert.ok(issueCodes.has('missing_domain_or_range'));
    assert.ok(issueCodes.has('self_loop_relation'));

    const improved = `
      @prefix : <http://example.org/good#> .
      @prefix owl: <http://www.w3.org/2002/07/owl#> .
      @prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

      :A a owl:Class ; rdfs:label "Entity A" ; rdfs:comment "Root A" .
      :B a owl:Class ; rdfs:subClassOf :A ; rdfs:label "Entity B" ; rdfs:comment "Child B" .
      :C a owl:Class ; rdfs:label "Entity C" ; rdfs:comment "Partner C" .
      :linksTo a owl:ObjectProperty ; rdfs:domain :B ; rdfs:range :C ; rdfs:label "links to" .
    `;
    const candidate = analyzeOntologyContent({ content: improved });
    const diff = computeOntologyDiff(analysis, candidate);
    assert.equal(diff.addedClasses?.length, 1);
    assert.equal(diff.removedClasses?.length, 1);
    assert.ok((diff.delta?.qualityScoreDelta ?? 0) > 0);
  });

  it('synthesizes Turtle from CSV tables and serves analysis, diff, and synthesis HTTP routes', async () => {
    const csvSynthesis = synthesizeOntologyFromCsvFiles([
      {
        fileName: 'customers.csv',
        content: 'customer_id,name,active\nC1,Alice,true\nC2,Bob,false\n',
      },
      {
        fileName: 'orders.csv',
        content: 'order_id,customer_id,amount\nO1,C1,120.50\nO2,C2,89.00\n',
      },
    ]);
    assert.equal(csvSynthesis.classCount, 2);
    assert.equal(csvSynthesis.objectPropertyCount, 1);
    assert.ok(csvSynthesis.turtle.includes(':refersToCustomer'));

    const dsRes = await app.inject({
      method: 'POST',
      url: '/api/v1/datasets',
      payload: { name: 'Ontology Route Suite' },
    });
    const ds = dsRes.json<Dataset>();

    const doc1Upload = buildMultipartUpload(
      'v1.ttl',
      '@prefix : <http://ex.org/> .\n@prefix owl: <http://www.w3.org/2002/07/owl#> .\n:Order a owl:Class .',
    );
    const doc1Res = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/documents`,
      headers: { 'content-type': doc1Upload.contentType },
      payload: doc1Upload.body,
    });
    const doc1 = doc1Res.json<DatasetDocument>();

    const doc2Upload = buildMultipartUpload('v2.ttl', csvSynthesis.turtle);
    const doc2Res = await app.inject({
      method: 'POST',
      url: `/api/v1/datasets/${ds.id}/documents`,
      headers: { 'content-type': doc2Upload.contentType },
      payload: doc2Upload.body,
    });
    const doc2 = doc2Res.json<DatasetDocument>();

    const docAnalysisRes = await app.inject({
      method: 'GET',
      url: `/api/v1/datasets/${ds.id}/documents/${doc2.id}/analysis`,
    });
    assert.equal(docAnalysisRes.statusCode, 200);
    assert.equal(docAnalysisRes.json<OntologyAnalysis>().summary?.classCount, 2);

    const diffRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ontology-diffs',
      payload: {
        datasetId: ds.id,
        baseDocumentId: doc1.id,
        candidateDocumentId: doc2.id,
      },
    });
    assert.equal(diffRes.statusCode, 200);
    assert.equal(diffRes.json<OntologyDiffResult>().delta?.classDelta, 1);

    const synthRes = await app.inject({
      method: 'POST',
      url: '/api/v1/ontology-syntheses',
      payload: {
        tables: [
          {
            fileName: 'customers.csv',
            content: 'customer_id,name\nC1,Alice\n',
          },
          {
            fileName: 'orders.csv',
            content: 'order_id,customer_id\nO1,C1\n',
          },
        ],
      },
    });
    assert.equal(synthRes.statusCode, 200);
    const synthBody = synthRes.json<SynthesizeOntologyFromCsvResp>();
    assert.equal(synthBody.classCount, 2);
    assert.equal(synthBody.objectPropertyCount, 1);
    assert.equal(synthBody.analysis?.summary?.classCount, 2);
  });
});
