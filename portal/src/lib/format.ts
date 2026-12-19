import { ApiError } from "@ontology-evaluation/api/client";
import i18n from "i18next";

export {
  escapeCsvCell,
  formatBytes,
  formatDurationMs,
  formatPct,
  formatSignedPct,
} from "./format-pure";

export function extractApiError(
  err: unknown,
  fallback = "Request failed.",
): string {
  if (err instanceof ApiError) {
    if (err.data && typeof err.data === "object") {
      if (
        "message" in err.data &&
        typeof (err.data as { message?: unknown }).message === "string"
      ) {
        return (err.data as { message: string }).message;
      }
      if (
        "error" in err.data &&
        typeof (err.data as { error?: unknown }).error === "string"
      ) {
        return (err.data as { error: string }).error;
      }
    }
    return err.message || fallback;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return fallback;
}

export function formatDateTime(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(i18n.resolvedLanguage || undefined, {
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatTimeOnly(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleTimeString(i18n.resolvedLanguage || undefined, {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

export function downloadTextFile(
  filename: string,
  content: string,
  mimeType = "text/plain;charset=utf-8",
): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerUrlDownload(url: string): void {
  const a = document.createElement("a");
  a.href = url;
  a.download = "";
  document.body.appendChild(a);
  a.click();
  a.remove();
}
