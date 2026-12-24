import { describe, expect, it } from "vitest";
import { ApiError } from "@ontology-evaluation/api/client";
import {
  areRowValuesDifferent,
  buildReportComparePath,
  buildReportExportFileName,
  buildReportsArchiveFileName,
  extractReportApiError,
  isSupportedReportImportFileName,
  moveArrayItem,
  parseCompareReportIds,
  serializeReportSnapshotJson,
} from "./report-utils";

describe("report-utils", () => {
  it("builds sanitized JSON export file names preserving Unicode titles", () => {
    expect(
      buildReportExportFileName({
        id: "rpt_53ad63930fb5",
        name: "供应链仓储 / DataArts: v1",
      }),
    ).toBe("供应链仓储-DataArts-v1-rpt_53ad63930fb5.json");

    expect(buildReportExportFileName({ name: "   " })).toBe("report.json");
  });

  it("builds deterministic ZIP archive file names from timestamps", () => {
    const date = new Date("2026-12-24T03:15:42.789Z");
    expect(buildReportsArchiveFileName(date)).toBe(
      "ontology-evaluation-reports-20261224-031542.zip",
    );
  });

  it("validates supported .json and .zip import file extensions", () => {
    expect(isSupportedReportImportFileName("snapshot.json")).toBe(true);
    expect(isSupportedReportImportFileName("ARCHIVE.ZIP")).toBe(true);
    expect(isSupportedReportImportFileName("report.txt")).toBe(false);
    expect(isSupportedReportImportFileName("report.csv")).toBe(false);
  });

  it("serializes report snapshots with trailing newline and extracts API errors", () => {
    const json = serializeReportSnapshotJson({
      format: "ontology-evaluation/report",
      schemaVersion: 1,
      report: { id: "rpt_1", name: "Demo" },
    });
    expect(json.endsWith("\n")).toBe(true);
    expect(JSON.parse(json).report.id).toBe("rpt_1");

    const apiErr = new ApiError(400, "Bad request", {
      message: "Invalid ZIP archive.",
    });
    expect(extractReportApiError(apiErr, "Fallback")).toBe(
      "Invalid ZIP archive.",
    );
    expect(extractReportApiError(new Error("Network"), "Fallback")).toBe(
      "Fallback",
    );
  });

  it("parses and formats deduplicated multi-column compare report IDs", () => {
    expect(parseCompareReportIds(null)).toEqual([]);
    expect(parseCompareReportIds(" , rpt_1 , rpt_2, rpt_1 , ")).toEqual([
      "rpt_1",
      "rpt_2",
    ]);
    expect(buildReportComparePath([])).toBe("/reports/compare");
    expect(buildReportComparePath(["rpt_a", "rpt_b", "rpt_a"])).toBe(
      "/reports/compare?ids=rpt_a,rpt_b",
    );
  });

  it("detects cross-column value differences and reorders columns cleanly", () => {
    expect(areRowValuesDifferent(["DataArts"])).toBe(false);
    expect(areRowValuesDifferent(["DataArts", "DataArts"])).toBe(false);
    expect(areRowValuesDifferent(["DataArts", "AutoOntology"])).toBe(true);

    expect(moveArrayItem(["a", "b", "c"], 0, 1)).toEqual(["b", "a", "c"]);
    expect(moveArrayItem(["a", "b", "c"], 2, 0)).toEqual(["c", "a", "b"]);
    expect(moveArrayItem(["a", "b"], 0, 5)).toEqual(["a", "b"]);
  });
});
