import { describe, expect, it } from "vitest";
import {
  MAX_RICH_PREVIEW_BYTES,
  MAX_TEXT_PREVIEW_BYTES,
  formatSpreadsheetCellValue,
  getDocumentPreviewKind,
  getDocumentPreviewLimitBytes,
  getExcelColumnLabel,
  normalizeSheetGrid,
} from "./document-preview";

describe("document preview classification", () => {
  it("routes docx, xlsx, and pdf to dedicated rich previewers instead of text", () => {
    expect(
      getDocumentPreviewKind(
        "report.docx",
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      ),
    ).toBe("docx");
    expect(
      getDocumentPreviewKind(
        "metrics.xlsx",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      ),
    ).toBe("xlsx");
    expect(getDocumentPreviewKind("spec.pdf", "application/pdf")).toBe("pdf");
    // Extension takes precedence even when upload MIME type is generic or incorrect
    expect(
      getDocumentPreviewKind("report.DOCX", "application/octet-stream"),
    ).toBe("docx");
    expect(getDocumentPreviewKind("report.docx", "text/plain")).toBe("docx");
    expect(
      getDocumentPreviewKind("sheet.xlsx", "application/octet-stream"),
    ).toBe("xlsx");
    expect(
      getDocumentPreviewKind("manual.pdf", "application/octet-stream"),
    ).toBe("pdf");
  });

  it("does not misclassify openxml or other binary files as text", () => {
    expect(
      getDocumentPreviewKind(
        "slides.pptx",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
    ).toBeNull();
    expect(
      getDocumentPreviewKind("legacy.doc", "application/msword"),
    ).toBeNull();
    expect(
      getDocumentPreviewKind("legacy.xls", "application/vnd.ms-excel"),
    ).toBeNull();
    expect(
      getDocumentPreviewKind(
        "extensionless-slides",
        "application/vnd.openxmlformats-officedocument.presentationml.presentation",
      ),
    ).toBeNull();
    expect(getDocumentPreviewKind("archive.zip", "text/plain")).toBeNull();
  });

  it("identifies plain-text and structured text formats accurately", () => {
    expect(getDocumentPreviewKind("notes.md", "text/markdown")).toBe("text");
    expect(getDocumentPreviewKind("schema.xml", "application/xml")).toBe(
      "text",
    );
    expect(
      getDocumentPreviewKind(
        "ontology.xml",
        "application/rdf+xml; charset=utf-8",
      ),
    ).toBe("text");
    expect(getDocumentPreviewKind("config.yaml", "application/yaml")).toBe(
      "text",
    );
    expect(
      getDocumentPreviewKind("README", "text/plain; charset=utf-8"),
    ).toBe("text");
  });

  it("returns appropriate inline size limits per preview kind", () => {
    expect(getDocumentPreviewLimitBytes("text")).toBe(MAX_TEXT_PREVIEW_BYTES);
    expect(getDocumentPreviewLimitBytes("docx")).toBe(MAX_RICH_PREVIEW_BYTES);
    expect(getDocumentPreviewLimitBytes("xlsx")).toBe(MAX_RICH_PREVIEW_BYTES);
    expect(getDocumentPreviewLimitBytes("pdf")).toBe(MAX_RICH_PREVIEW_BYTES);
  });
});

describe("spreadsheet preview helpers", () => {
  it("computes Excel-style column labels", () => {
    expect(getExcelColumnLabel(0)).toBe("A");
    expect(getExcelColumnLabel(25)).toBe("Z");
    expect(getExcelColumnLabel(26)).toBe("AA");
    expect(getExcelColumnLabel(27)).toBe("AB");
    expect(getExcelColumnLabel(701)).toBe("ZZ");
    expect(getExcelColumnLabel(702)).toBe("AAA");
  });

  it("formats cell values including UTC dates and booleans", () => {
    expect(formatSpreadsheetCellValue(null)).toBe("");
    expect(formatSpreadsheetCellValue(undefined)).toBe("");
    expect(formatSpreadsheetCellValue("hello")).toBe("hello");
    expect(formatSpreadsheetCellValue(42.5)).toBe("42.5");
    expect(formatSpreadsheetCellValue(true)).toBe("TRUE");
    expect(formatSpreadsheetCellValue(false)).toBe("FALSE");
    expect(
      formatSpreadsheetCellValue(new Date("2026-03-15T00:00:00.000Z")),
    ).toBe("2026-03-15");
    expect(
      formatSpreadsheetCellValue(new Date("2026-03-15T09:30:05.000Z")),
    ).toBe("2026-03-15 09:30:05");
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
    expect(grid.totalRows).toBe(3);
    expect(grid.totalCols).toBe(3);
    expect(grid.columnCount).toBe(2);
    expect(grid.truncated).toBe(true);
    expect(grid.rows).toEqual([
      ["Name", "Score"],
      ["Alpha", "98"],
    ]);
  });
});
