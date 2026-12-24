import { ApiError } from "@ontology-evaluation/api/client";
import type { Report, ReportSnapshot } from "@ontology-evaluation/api/types";

export function extractReportApiError(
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

function sanitizeFileSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\x00-\x1F\x7F\\/:*?"<>|]+/g, "-")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 64)
    .replace(/-+$/g, "");

  return cleaned || fallback;
}

export function buildReportExportFileName(
  report: Pick<Report, "id" | "name">,
): string {
  const slug = sanitizeFileSlug(report.name ?? "", "report");
  const idPart = report.id ? `-${sanitizeFileSlug(report.id, "id")}` : "";
  return `${slug}${idPart}.json`;
}

export function buildReportsArchiveFileName(now: Date = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z")
    .replace(/[-:]/g, "")
    .replace("T", "-")
    .replace("Z", "");
  return `ontology-evaluation-reports-${stamp}.zip`;
}

export function serializeReportSnapshotJson(snapshot: ReportSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

export function isSupportedReportImportFileName(fileName: string): boolean {
  const lower = fileName.trim().toLowerCase();
  return lower.endsWith(".json") || lower.endsWith(".zip");
}

export function triggerBlobDownload(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function parseCompareReportIds(rawIdsParam: string | null): string[] {
  if (!rawIdsParam) {
    return [];
  }
  const uniqueIds: string[] = [];
  const seen = new Set<string>();
  for (const part of rawIdsParam.split(",")) {
    const trimmed = part.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      uniqueIds.push(trimmed);
    }
  }
  return uniqueIds;
}

export function buildReportComparePath(reportIds: readonly string[]): string {
  const uniqueIds = parseCompareReportIds(reportIds.join(","));
  if (uniqueIds.length === 0) {
    return "/reports/compare";
  }
  const encoded = uniqueIds.map((id) => encodeURIComponent(id)).join(",");
  return `/reports/compare?ids=${encoded}`;
}

export function areRowValuesDifferent(values: readonly string[]): boolean {
  if (values.length < 2) {
    return false;
  }
  return new Set(values).size > 1;
}

export function moveArrayItem<T>(
  items: readonly T[],
  fromIndex: number,
  toIndex: number,
): T[] {
  if (
    fromIndex < 0 ||
    fromIndex >= items.length ||
    toIndex < 0 ||
    toIndex >= items.length ||
    fromIndex === toIndex
  ) {
    return [...items];
  }
  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(toIndex, 0, moved!);
  return next;
}
