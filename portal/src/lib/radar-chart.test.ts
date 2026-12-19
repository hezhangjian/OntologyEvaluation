import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  buildRadarDataset,
  computeRadarPoint,
  computeRadarPolygonPoints,
} from "./radar-chart.ts";

describe("radar-chart geometry & aggregation", () => {
  it("places axis 0 at 12 o'clock and axis 1 at 3 o'clock for a 4-axis chart", () => {
    const top = computeRadarPoint(100, 100, 80, 0, 4, 1);
    assert.equal(top.x, 100);
    assert.equal(top.y, 20);

    const right = computeRadarPoint(100, 100, 80, 1, 4, 0.5);
    assert.equal(right.x, 140);
    assert.equal(right.y, 100);
  });

  it("formats polygon points string and clamps out-of-range values", () => {
    const pts = computeRadarPolygonPoints(100, 100, 50, [1.5, 0, -0.5, 1]);
    assert.equal(pts, "100,50 100,100 100,100 50,100");
  });

  it("aggregates union of category axes sorted by volume and aligns report series", () => {
    const data = buildRadarDataset(
      [
        {
          reportId: "r1",
          name: "Platform A",
          summary: {
            categoryBreakdown: [
              { label: "aggregation", total: 5, afterAccuracy: 0.8 },
              { label: "join", total: 3, afterAccuracy: 0.6 },
              { label: "hierarchy", total: 2, afterAccuracy: 1.0 },
            ],
          },
        },
        {
          reportId: "r2",
          name: "Platform B",
          summary: {
            categoryBreakdown: [
              { label: "aggregation", total: 5, afterAccuracy: 0.9 },
              { label: "join", total: 3, afterAccuracy: 0.7 },
              { label: "filtering", total: 1, afterAccuracy: 0.5 },
            ],
          },
        },
      ],
      "category",
    );

    assert.deepEqual(data.axes, [
      "aggregation",
      "join",
      "hierarchy",
      "filtering",
    ]);
    assert.equal(data.series.length, 2);
    assert.deepEqual(data.series[0]!.values, [0.8, 0.6, 1.0, 0]);
    assert.deepEqual(data.series[1]!.values, [0.9, 0.7, 0, 0.5]);
  });
});
