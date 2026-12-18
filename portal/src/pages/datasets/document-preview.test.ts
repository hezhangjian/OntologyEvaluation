import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_RICH_PREVIEW_BYTES,
  MAX_TEXT_PREVIEW_BYTES,
  formatSpreadsheetCellValue,
  getDocumentPreviewKind,
  getDocumentPreviewLimitBytes,
  getExcelColumnLabel,
  normalizeSheetGrid,
} from "./document-preview.ts";

describe("document preview classification", () => {
  it("routes docx, xlsx, and pdf to dedicated rich previewers instead of text", () => {
    assert.equal(
      getDocumentPreviewKind(
        "report.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
      "docx",
    );
    assert.equal(
      getDocumentPreviewKind(
        "metrics.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
      "xlsx",
    );
    assert.equal(getDocumentPreviewKind("spec.pdf", "application/pdf"), "pdf");
    // Extension takes precedence even when upload MIME type is generic or incorrect
    assert.equal(
      getDocumentPreviewKind("report.DOCX", "application/octet-stream"),
      "docx",
    );
    assert.equal(getDocumentPreviewKind("report.docx", "text/plain"), "docx");
    assert.equal(
      getDocumentPreviewKind("sheet.xlsx", "application/octet-stream"),
      "xlsx",
    );
    assert.equal(
      getDocumentPreviewKind("manual.pdf", "application/octet-stream"),
      "pdf",
    );
  });

  it("does not misclassify openxml or other binary files as text", () => {
    assert.equal(
      getDocumentPreviewKind(
        "slides.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
      null,
    );
    assert.equal(
      getDocumentPreviewKind("legacy.doc", "application/msword"),
      null,
    );
    assert.equal(
      getDocumentPreviewKind("legacy.xls", "application/vnd.ms-excel"),
      null,
    );
    assert.equal(
      getDocumentPreviewKind(
        "extensionless-slides",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
      null,
    );
    assert.equal(
      getDocumentPreviewKind("archive.zip", "text/plain"),
      null,
    );
  });

  it("identifies plain-text and structured text formats accurately", () => {
    assert.equal(getDocumentPreviewKind("notes.md", "text/markdown"), "text");
    assert.equal(
      getDocumentPreviewKind("schema.xml", "application/xml"),
      "text",
    );
    assert.equal(
      getDocumentPreviewKind("ontology.xml", "application/rdf+xml; charset=utf-8"),
      "text",
    );
    assert.equal(
      getDocumentPreviewKind("config.yaml", "application/yaml"),
      "text",
    );
    assert.equal(
      getDocumentPreviewKind("README", "text/plain; charset=utf-8"),
      "text",
    );
  });

  it("returns appropriate inline size limits per preview kind", () => {
    assert.equal(getDocumentPreviewLimitBytes("text"), MAX_TEXT_PREVIEW_BYTES);
    assert.equal(getDocumentPreviewLimitBytes("docx"), MAX_RICH_PREVIEW_BYTES);
    assert.equal(getDocumentPreviewLimitBytes("xlsx"), MAX_RICH_PREVIEW_BYTES);
    assert.equal(getDocumentPreviewLimitBytes("pdf"), MAX_RICH_PREVIEW_BYTES);
  });
});

describe("spreadsheet preview helpers", () => {
  it("computes Excel-style column labels", () => {
    assert.equal(getExcelColumnLabel(0), "A");
    assert.equal(getExcelColumnLabel(25), "Z");
    assert.equal(getExcelColumnLabel(26), "AA");
    assert.equal(getExcelColumnLabel(27), "AB");
    assert.equal(getExcelColumnLabel(701), "ZZ");
    assert.equal(getExcelColumnLabel(702), "AAA");
  });

  it("formats cell values including UTC dates and booleans", () => {
    assert.equal(formatSpreadsheetCellValue(null), "");
    assert.equal(formatSpreadsheetCellValue(undefined), "");
    assert.equal(formatSpreadsheetCellValue("hello"), "hello");
    assert.equal(formatSpreadsheetCellValue(42.5), "42.5");
    assert.equal(formatSpreadsheetCellValue(true), "TRUE");
    assert.equal(formatSpreadsheetCellValue(false), "FALSE");
    assert.equal(
      formatSpreadsheetCellValue(new Date("2026-03-15T00:00:00.000Z")),
      "2026-03-15",
    );
    assert.equal(
      formatSpreadsheetCellValue(new Date("2026-03-15T09:30:05.000Z")),
      "2026-03-15 09:30:05",
    );
  });

  it("normalizes ragged rows and reports truncation accurately", () => {
    const grid = normalizeSheetGrid(
      [
        ["Name", "Score"],
        ["Alpha", 98, "Extra"],
        ["Beta"],
      ],
      2,
      2,
    );
    assert.equal(grid.totalRows, 3);
    assert.equal(grid.totalCols, 3);
    assert.equal(grid.columnCount, 2);
    assert.equal(grid.truncated, true);
    assert.deepEqual(grid.rows, [
      ["Name", "Score"],
      ["Alpha", "98"],
    ]);
  });
});
