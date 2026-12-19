import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  computeGraphLayout,
  edgeColor,
  nodeColors,
  truncateLabel,
} from "./ontology-graph-layout.ts";

describe("ontology-graph-layout", () => {
  it("layers subClassOf hierarchies top-to-bottom and places instances below classes", () => {
    const { positioned, width, height } = computeGraphLayout(
      [
        { id: "Entity", kind: "class" },
        { id: "Order", kind: "class" },
        { id: "o1", kind: "instance", parentId: "Order" },
      ],
      [{ source: "Order", target: "Entity", kind: "subClassOf" }],
    );

    assert.ok(width >= 720);
    assert.ok(height >= 380);
    const pEntity = positioned.get("Entity")!;
    const pOrder = positioned.get("Order")!;
    const pInst = positioned.get("o1")!;
    assert.ok(pEntity.y < pOrder.y);
    assert.ok(pOrder.y < pInst.y);
  });

  it("handles cyclic subClassOf edges without infinite recursion", () => {
    const { positioned } = computeGraphLayout(
      [
        { id: "A", kind: "class" },
        { id: "B", kind: "class" },
      ],
      [
        { source: "A", target: "B", kind: "subClassOf" },
        { source: "B", target: "A", kind: "subClassOf" },
      ],
    );
    assert.equal(positioned.size, 2);
  });

  it("maps palette colors and truncates long labels cleanly", () => {
    assert.equal(edgeColor("subClassOf"), "#7c3aed");
    assert.equal(nodeColors("table").badge, "TABLE");
    assert.equal(truncateLabel("Short", 10), "Short");
    assert.equal(truncateLabel("VeryLongOntologyClassName", 10), "VeryLongO…");
  });
});
