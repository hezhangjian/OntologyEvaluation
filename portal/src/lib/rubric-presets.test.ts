import assert from "node:assert/strict";
import { describe, it } from "vitest";
import { RUBRIC_PRESETS } from "./rubric-presets.ts";

describe("Rubric presets", () => {
  it("exposes unique IDs and non-empty grading instructions", () => {
    assert.equal(RUBRIC_PRESETS.length, 4);
    const ids = new Set(RUBRIC_PRESETS.map((p) => p.id));
    assert.equal(ids.size, RUBRIC_PRESETS.length);
    for (const preset of RUBRIC_PRESETS) {
      assert.ok(preset.rubric.trim().length > 20);
      assert.ok(preset.labelKey.startsWith("rubrics."));
    }
  });
});
