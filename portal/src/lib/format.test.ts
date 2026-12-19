import assert from "node:assert/strict";
import { describe, it } from "vitest";
import {
  escapeCsvCell,
  formatBytes,
  formatDurationMs,
  formatPct,
  formatSignedPct,
} from "./format-pure.ts";

describe("portal format helpers", () => {
  it("formats percentages and signed deltas cleanly across edge cases", () => {
    assert.equal(formatPct(0), "0.0%");
    assert.equal(formatPct(0.625), "62.5%");
    assert.equal(formatPct(null), "—");
    assert.equal(formatPct(undefined), "—");
    assert.equal(formatSignedPct(0.25), "+25.0%");
    assert.equal(formatSignedPct(-0.1), "-10.0%");
    assert.equal(formatSignedPct(0), "0.0%");
    assert.equal(formatSignedPct(Number.NaN), "—");
  });

  it("formats byte sizes and durations across units", () => {
    assert.equal(formatBytes(0), "0 B");
    assert.equal(formatBytes(512), "512 B");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatBytes(2 * 1024 * 1024), "2.00 MB");
    assert.equal(formatDurationMs(450), "450ms");
    assert.equal(formatDurationMs(1250), "1.25s");
    assert.equal(formatDurationMs(125000), "2m 5s");
    assert.equal(formatDurationMs(-1), "—");
  });

  it("escapes RFC-4180 CSV cells cleanly", () => {
    assert.equal(escapeCsvCell("plain"), "plain");
    assert.equal(escapeCsvCell('a, "b"'), '"a, ""b"""');
    assert.equal(escapeCsvCell("line1\nline2"), '"line1\nline2"');
  });
});
