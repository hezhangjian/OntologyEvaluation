import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { buildDatasetSpecMarkdown } from "./dataset-spec-export.ts";

describe("dataset spec export", () => {
  it("renders markdown benchmark spec from dataset, documents, and QA pairs", () => {
    const md = buildDatasetSpecMarkdown(
      {
        id: "ds_1",
        name: "Sales Benchmark",
        description: "Multi-hop order and customer reasoning.",
      },
      [
        {
          id: "doc_1",
          fileName: "orders.csv",
          mimeType: "text/csv",
          sizeBytes: 2048,
        },
      ],
      [
        {
          id: "qa_1",
          question: "Which customer placed ORD-1001?",
          answer: "Acme Corp",
          category: "cross_table_join",
          difficulty: "medium",
          tags: ["crm", "join"],
          gradingRubric: "Match customer name.",
        },
      ],
    );

    assert.match(md, /# Benchmark Dataset: Sales Benchmark/);
    assert.match(md, /`orders\.csv` \| text\/csv \| 2\.0 KB/);
    assert.match(md, /`cross_table_join` \(1\)/);
    assert.match(md, /Acme Corp/);
    assert.match(md, /#crm #join/);
  });
});
