export type DocumentPreviewKind = "text" | "docx" | "xlsx" | "pdf";

export const MAX_TEXT_PREVIEW_BYTES = 2 * 1024 * 1024;
export const MAX_RICH_PREVIEW_BYTES = 20 * 1024 * 1024;
export const MAX_PREVIEW_SHEET_ROWS = 500;
export const MAX_PREVIEW_SHEET_COLS = 100;

const DOCX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const XLSX_MIME_TYPE =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PDF_MIME_TYPE = "application/pdf";

const TEXT_PREVIEW_EXTENSIONS = new Set([
  ".csv",
  ".htm",
  ".html",
  ".json",
  ".jsonl",
  ".markdown",
  ".md",
  ".tsv",
  ".txt",
  ".xml",
  ".yaml",
  ".yml",
]);

// Known non-text binary extensions that must never fall back to plain-text preview
// even if an upload reports an unexpected MIME type.
const NON_TEXT_BINARY_EXTENSIONS = new Set([
  ".7z",
  ".avi",
  ".bin",
  ".bmp",
  ".doc",
  ".exe",
  ".gif",
  ".gz",
  ".ico",
  ".jpeg",
  ".jpg",
  ".mov",
  ".mp3",
  ".mp4",
  ".odt",
  ".ods",
  ".odp",
  ".png",
  ".ppt",
  ".pptx",
  ".rar",
  ".tar",
  ".wasm",
  ".wav",
  ".webp",
  ".xls",
  ".zip",
]);

const TEXT_PREVIEW_MIME_TYPES = new Set([
  "application/json",
  "application/ld+json",
  "application/rdf+xml",
  "application/sql",
  "application/x-ndjson",
  "application/x-yaml",
  "application/xhtml+xml",
  "application/xml",
  "application/yaml",
]);

function getFileExtension(fileName?: string): string {
  const lowerName = (fileName ?? "").trim().toLowerCase();
  const dotIdx = lowerName.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === lowerName.length - 1) {
    return "";
  }
  return lowerName.slice(dotIdx);
}

function normalizeMimeType(mimeType?: string): string {
  return (mimeType ?? "").split(";")[0]?.trim().toLowerCase() ?? "";
}

export function getDocumentPreviewKind(
  fileName?: string,
  mimeType?: string,
): DocumentPreviewKind | null {
  const ext = getFileExtension(fileName);
  if (ext === ".docx") {
    return "docx";
  }
  if (ext === ".xlsx") {
    return "xlsx";
  }
  if (ext === ".pdf") {
    return "pdf";
  }
  if (TEXT_PREVIEW_EXTENSIONS.has(ext)) {
    return "text";
  }
  if (ext && NON_TEXT_BINARY_EXTENSIONS.has(ext)) {
    return null;
  }

  const normalizedMime = normalizeMimeType(mimeType);
  if (normalizedMime === DOCX_MIME_TYPE) {
    return "docx";
  }
  if (normalizedMime === XLSX_MIME_TYPE) {
    return "xlsx";
  }
  if (normalizedMime === PDF_MIME_TYPE) {
    return "pdf";
  }
  if (
    normalizedMime.startsWith("text/") ||
    TEXT_PREVIEW_MIME_TYPES.has(normalizedMime)
  ) {
    return "text";
  }

  return null;
}

export function getDocumentPreviewLimitBytes(
  kind: DocumentPreviewKind,
): number {
  return kind === "text" ? MAX_TEXT_PREVIEW_BYTES : MAX_RICH_PREVIEW_BYTES;
}

export function getExcelColumnLabel(columnIndex: number): string {
  let index = columnIndex;
  let label = "";
  while (index >= 0) {
    label = String.fromCharCode(65 + (index % 26)) + label;
    index = Math.floor(index / 26) - 1;
  }
  return label;
}

function padTwo(value: number): string {
  return String(value).padStart(2, "0");
}

export function formatSpreadsheetCellValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "";
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      return "";
    }
    const year = value.getUTCFullYear();
    const month = padTwo(value.getUTCMonth() + 1);
    const day = padTwo(value.getUTCDate());
    const hours = value.getUTCHours();
    const minutes = value.getUTCMinutes();
    const seconds = value.getUTCSeconds();
    if (
      hours === 0 &&
      minutes === 0 &&
      seconds === 0 &&
      value.getUTCMilliseconds() === 0
    ) {
      return `${year}-${month}-${day}`;
    }
    return `${year}-${month}-${day} ${padTwo(hours)}:${padTwo(minutes)}:${padTwo(seconds)}`;
  }
  if (typeof value === "boolean") {
    return value ? "TRUE" : "FALSE";
  }
  return String(value);
}

export interface NormalizedSheetGrid {
  rows: string[][];
  columnCount: number;
  totalRows: number;
  totalCols: number;
  truncated: boolean;
}

export function normalizeSheetGrid(
  rawRows: ReadonlyArray<ReadonlyArray<unknown>>,
  maxRows = MAX_PREVIEW_SHEET_ROWS,
  maxCols = MAX_PREVIEW_SHEET_COLS,
): NormalizedSheetGrid {
  const totalRows = rawRows.length;
  let totalCols = 0;
  for (const row of rawRows) {
    if (row.length > totalCols) {
      totalCols = row.length;
    }
  }

  const visibleRowCount = Math.min(totalRows, maxRows);
  const visibleColCount = Math.min(totalCols, maxCols);
  const rows: string[][] = [];

  for (let r = 0; r < visibleRowCount; r += 1) {
    const sourceRow = rawRows[r] ?? [];
    const normalizedRow: string[] = [];
    for (let c = 0; c < visibleColCount; c += 1) {
      normalizedRow.push(formatSpreadsheetCellValue(sourceRow[c]));
    }
    rows.push(normalizedRow);
  }

  return {
    rows,
    columnCount: visibleColCount,
    totalRows,
    totalCols,
    truncated: totalRows > maxRows || totalCols > maxCols,
  };
}
