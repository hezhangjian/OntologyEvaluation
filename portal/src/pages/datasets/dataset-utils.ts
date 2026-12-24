import { ApiError } from "@ontology-evaluation/api/client";
import type { DatasetQaPair } from "@ontology-evaluation/api/types";

const ONTOLOGY_INSPECTABLE_RE =
  /\.(ttl|n3|nt|owl|rdf|xml|jsonld|json|sql|ddl)$/i;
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

export function isOntologyInspectableDocument(fileName?: string): boolean {
  return ONTOLOGY_INSPECTABLE_RE.test(fileName ?? "");
}

export function isCsvDocument(fileName?: string): boolean {
  return /\.csv$/i.test(fileName ?? "");
}
function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function serializeQaPairsCsv(items: readonly DatasetQaPair[]): string {
  const hasMetadata = items.some(
    (item) =>
      Boolean(item.category) ||
      Boolean(item.difficulty) ||
      Boolean(item.tags && item.tags.length > 0) ||
      Boolean(item.gradingRubric),
  );

  if (!hasMetadata) {
    const lines = ["question,answer"];
    for (const item of items) {
      lines.push(
        `${escapeCsvCell(item.question ?? "")},${escapeCsvCell(item.answer ?? "")}`,
      );
    }
    return `${lines.join("\n")}\n`;
  }

  const lines = ["question,answer,category,difficulty,tags,gradingRubric"];
  for (const item of items) {
    lines.push(
      [
        escapeCsvCell(item.question ?? ""),
        escapeCsvCell(item.answer ?? ""),
        escapeCsvCell(item.category ?? ""),
        escapeCsvCell(item.difficulty ?? ""),
        escapeCsvCell((item.tags ?? []).join(";")),
        escapeCsvCell(item.gradingRubric ?? ""),
      ].join(","),
    );
  }
  return `${lines.join("\n")}\n`;
}

export function serializeQaPairsJsonl(items: readonly DatasetQaPair[]): string {
  const lines = items.map((item) => {
    const record: Record<string, unknown> = {
      question: item.question ?? "",
      answer: item.answer ?? "",
    };
    if (item.category) {
      record.category = item.category;
    }
    if (item.difficulty) {
      record.difficulty = item.difficulty;
    }
    if (item.tags && item.tags.length > 0) {
      record.tags = item.tags;
    }
    if (item.gradingRubric) {
      record.gradingRubric = item.gradingRubric;
    }
    return JSON.stringify(record);
  });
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
