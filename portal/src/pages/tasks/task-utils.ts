import { ApiError } from "@ontology-evaluation/api/client";

const MAX_TASK_NAME_LENGTH = 32;

export function extractTaskApiError(error: unknown, fallback: string): string {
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

export function buildDefaultTaskName(
  datasetName: string,
  platformName: string,
): string {
  const ds = datasetName.trim();
  const plat = platformName.trim();
  if (!ds) {
    return plat.slice(0, MAX_TASK_NAME_LENGTH);
  }
  if (!plat) {
    return ds.slice(0, MAX_TASK_NAME_LENGTH);
  }

  const separator = " · ";
  const full = `${ds}${separator}${plat}`;
  if (full.length <= MAX_TASK_NAME_LENGTH) {
    return full;
  }

  const maxDsLength = Math.max(
    4,
    MAX_TASK_NAME_LENGTH - separator.length - Math.min(14, plat.length),
  );
  const clippedDs = ds.slice(0, maxDsLength).trimEnd();
  const remaining = MAX_TASK_NAME_LENGTH - clippedDs.length - separator.length;
  const clippedPlat = plat.slice(0, Math.max(1, remaining)).trimEnd();
  return `${clippedDs}${separator}${clippedPlat}`.slice(
    0,
    MAX_TASK_NAME_LENGTH,
  );
}

export function formatTaskDuration(durationMs?: number): string {
  if (durationMs === undefined || durationMs === null || durationMs < 0) {
    return "";
  }
  if (durationMs < 1000) {
    return `${Math.round(durationMs)}ms`;
  }
  const totalSeconds = durationMs / 1000;
  if (totalSeconds < 60) {
    return `${totalSeconds.toFixed(1)}s`;
  }
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.round(totalSeconds % 60);
  return `${minutes}m ${seconds}s`;
}
