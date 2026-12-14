import { ApiError } from "@ontology-evaluation/api/client";
import type { DatasetQaPair } from "@ontology-evaluation/api/types";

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

export const MAX_INLINE_PREVIEW_BYTES = 2 * 1024 * 1024;

export function extractDatasetApiError(
  error: unknown,
  fallback: string,
): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function formatFileSize(sizeBytes?: number): string {
  if (sizeBytes === undefined || !Number.isFinite(sizeBytes) || sizeBytes < 0) {
    return "0 B";
  }
  if (sizeBytes < 1024) {
    return `${sizeBytes} B`;
  }
  if (sizeBytes < 1024 * 1024) {
    return `${(sizeBytes / 1024).toFixed(1)} KB`;
  }
  return `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatTimestamp(iso?: string, locale?: string): string {
  if (!iso) {
    return "-";
  }
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) {
    return iso;
  }
  return new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(date);
}

export function isTextPreviewableDocument(
  fileName?: string,
  mimeType?: string,
): boolean {
  const lowerMime = (mimeType ?? "").toLowerCase();
  if (
    lowerMime.startsWith("text/") ||
    lowerMime.includes("json") ||
    lowerMime.includes("yaml") ||
    lowerMime.includes("xml")
  ) {
    return true;
  }

  const lowerName = (fileName ?? "").toLowerCase();
  const dotIdx = lowerName.lastIndexOf(".");
  if (dotIdx < 0) {
    return false;
  }
  return TEXT_PREVIEW_EXTENSIONS.has(lowerName.slice(dotIdx));
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeQaPairsCsv(items: readonly DatasetQaPair[]): string {
  const lines = ["question,answer"];
  for (const item of items) {
    lines.push(
      `${escapeCsvCell(item.question ?? "")},${escapeCsvCell(item.answer ?? "")}`,
    );
  }
  return `${lines.join("\n")}\n`;
}

export function serializeQaPairsJsonl(items: readonly DatasetQaPair[]): string {
  const lines = items.map((item) =>
    JSON.stringify({
      question: item.question ?? "",
      answer: item.answer ?? "",
    }),
  );
  return lines.length > 0 ? `${lines.join("\n")}\n` : "";
}

export function triggerTextDownload(
  fileName: string,
  content: string,
  mimeType: string,
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function buildExportFilePrefix(
  datasetName?: string,
  datasetId?: string,
): string {
  const cleaned = (datasetName || datasetId || "dataset")
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return cleaned || "dataset";
}
