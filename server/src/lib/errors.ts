import { randomBytes } from "node:crypto";

export class ApiHttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = "ApiHttpError";
    this.status = status;
    this.code =
      code ??
      (status === 404
        ? "NOT_FOUND"
        : status === 409
          ? "CONFLICT"
          : status >= 500
            ? "INTERNAL_ERROR"
            : "BAD_REQUEST");
  }
}

export function makeId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString("hex")}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

export function requireString(
  raw: unknown,
  fieldName: string,
  maxLength: number,
): string {
  if (typeof raw !== "string") {
    throw new ApiHttpError(400, `Field '${fieldName}' must be a string.`);
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ApiHttpError(400, `Field '${fieldName}' is required.`);
  }
  if (trimmed.length > maxLength) {
    throw new ApiHttpError(
      400,
      `Field '${fieldName}' must not exceed ${maxLength} characters.`,
    );
  }
  return trimmed;
}

export function optionalString(
  raw: unknown,
  fieldName: string,
  maxLength: number,
): string | undefined {
  if (raw === undefined || raw === null) {
    return undefined;
  }
  if (typeof raw !== "string") {
    throw new ApiHttpError(400, `Field '${fieldName}' must be a string.`);
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw new ApiHttpError(
      400,
      `Field '${fieldName}' must not exceed ${maxLength} characters.`,
    );
  }
  return trimmed;
}

export function parsePagination(query: Record<string, unknown>): {
  limit: number;
  offset: number;
} {
  const rawLimit = query.limit;
  const rawOffset = query.offset;
  let limit = 50;
  let offset = 0;

  if (rawLimit !== undefined && rawLimit !== "") {
    const n = Number(rawLimit);
    if (!Number.isInteger(n) || n < 1 || n > 200) {
      throw new ApiHttpError(400, "Query parameter 'limit' must be an integer between 1 and 200.");
    }
    limit = n;
  }
  if (rawOffset !== undefined && rawOffset !== "") {
    const n = Number(rawOffset);
    if (!Number.isInteger(n) || n < 0) {
      throw new ApiHttpError(400, "Query parameter 'offset' must be a non-negative integer.");
    }
    offset = n;
  }
  return { limit, offset };
}
