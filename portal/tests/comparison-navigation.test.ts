import assert from "node:assert/strict";
import test from "node:test";
import { comparisonLocation, comparisonSearch } from "../src/app/cases/[id]/compare/navigation";

const runs = [{ id: "newest", marker: "new evidence" }, { id: "older", marker: "old evidence" }];

test("comparison links select the exact historical evidence after serialization", () => {
  const search = comparisonSearch(new URLSearchParams("source=demo"), "results", "older");
  const reloaded = comparisonLocation(new URLSearchParams(search.toString()), runs);
  assert.equal(reloaded.view, "results");
  assert.equal(reloaded.activeRun?.marker, "old evidence");
  assert.equal(reloaded.invalidRun, false);
  const newer = comparisonSearch(search, "results", "newest");
  assert.equal(comparisonLocation(newer, runs).activeRun?.id, "newest");
  assert.equal(comparisonLocation(search, runs).activeRun?.id, "older");
});

test("an unknown or empty run never silently substitutes the latest evidence", () => {
  for (const value of ["missing", ""]) {
    const result = comparisonLocation(new URLSearchParams({ view: "results", run: value }), runs);
    assert.equal(result.activeRun, undefined);
    assert.equal(result.invalidRun, true);
  }
  const empty = comparisonLocation(new URLSearchParams("view=results&run=missing"), []);
  assert.equal(empty.invalidRun, true);
});

test("only an omitted run defaults to the latest, and invalid views use versions", () => {
  const result = comparisonLocation(new URLSearchParams("view=unexpected"), runs);
  assert.equal(result.view, "versions");
  assert.equal(result.activeRun?.id, "newest");
  assert.equal(result.invalidRun, false);
  assert.equal(comparisonLocation(new URLSearchParams("view=results"), []).invalidRun, false);
});

test("tab changes retain the selected run and repeated unrelated query parameters", () => {
  const original = new URLSearchParams("view=results&run=older&source=demo&filter=a&filter=b");
  const changed = comparisonSearch(original, "schedule");
  assert.equal(changed.get("run"), "older");
  assert.equal(changed.get("source"), "demo");
  assert.deepEqual(changed.getAll("filter"), ["a", "b"]);
  assert.equal(original.get("view"), "results");
  assert.equal(comparisonLocation(comparisonSearch(changed, "results"), runs).activeRun?.id, "older");
});
