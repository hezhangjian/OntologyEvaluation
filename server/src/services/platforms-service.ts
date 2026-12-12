import type {
  CreatePlatformReq,
  IntegrationMode,
  Platform,
  PlatformConnectionResult,
  PlatformPage,
  UpdatePlatformReq,
} from "@ontology-evaluation/api/types";
import { count, desc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { getDb } from "../db/index.js";
import {
  ApiHttpError,
  makeId,
  nowIso,
  optionalString,
  requireString,
} from "../lib/errors.js";

interface StoredPlatformData {
  name: string;
  description: string;
  integrationMode?: IntegrationMode;
  baseUrl?: string;
  apiKey?: string;
  timeoutSeconds?: number;
  createdAt?: string;
}

export interface PlatformInternalRow {
  id: string;
  name: string;
  description: string;
  integration_mode: IntegrationMode;
  base_url: string;
  api_key: string;
  timeout_seconds: number;
  created_at: string;
  updated_at: string;
}

const platformsTable = sqliteTable("platforms", {
  id: text("id").primaryKey(),
  data: text("data", { mode: "json" }).$type<StoredPlatformData>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

const VALID_MODES = new Set<IntegrationMode>([
  "mcp",
  "http_sync",
  "http_staged",
  "http_async",
  "push_api",
  "file_upload",
]);

export function isHttpIntegrationMode(mode: IntegrationMode): boolean {
  return mode === "http_sync" || mode === "http_staged" || mode === "http_async";
}

function normalizeBaseUrl(
  mode: IntegrationMode,
  rawUrl: string | undefined,
): string {
  const trimmed = (rawUrl ?? "").trim().replace(/\/+$/, "");
  if (!isHttpIntegrationMode(mode)) {
    return trimmed;
  }
  if (!trimmed) {
    throw new ApiHttpError(
      400,
      `Field 'baseUrl' is required when integrationMode is '${mode}'.`,
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new ApiHttpError(
      400,
      "Field 'baseUrl' must be a valid HTTP or HTTPS URL.",
    );
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new ApiHttpError(400, "Field 'baseUrl' must use http:// or https://.");
  }
  return trimmed;
}

function normalizeTimeoutSeconds(raw: unknown, fallback = 60): number {
  if (raw === undefined || raw === null || raw === "") {
    return fallback;
  }
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 5 || n > 1800) {
    throw new ApiHttpError(
      400,
      "Field 'timeoutSeconds' must be between 5 and 1800.",
    );
  }
  return Math.round(n);
}

function toInternalRow(row: {
  id: string;
  data: StoredPlatformData;
  updatedAt: string;
}): PlatformInternalRow {
  const d = row.data ?? { name: "", description: "" };
  const mode =
    d.integrationMode && VALID_MODES.has(d.integrationMode)
      ? d.integrationMode
      : "mcp";
  return {
    id: row.id,
    name: d.name ?? "",
    description: d.description ?? "",
    integration_mode: mode,
    base_url: d.baseUrl ?? "",
    api_key: d.apiKey ?? "",
    timeout_seconds:
      typeof d.timeoutSeconds === "number" && Number.isFinite(d.timeoutSeconds)
        ? d.timeoutSeconds
        : 60,
    created_at: d.createdAt ?? row.updatedAt,
    updated_at: row.updatedAt,
  };
}

function mapPlatformRow(row: PlatformInternalRow): Platform {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    integrationMode: row.integration_mode,
    baseUrl: row.base_url,
    hasApiKey: Boolean(row.api_key),
    timeoutSeconds: row.timeout_seconds,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function getPlatformInternal(platformId: string): PlatformInternalRow {
  const row = getDb()
    .select()
    .from(platformsTable)
    .where(eq(platformsTable.id, platformId))
    .get();
  if (!row) {
    throw new ApiHttpError(404, `Platform '${platformId}' was not found.`);
  }
  return toInternalRow(row);
}

export function listPlatforms(limit: number, offset: number): PlatformPage {
  const db = getDb();
  const totalRow = db.select({ total: count() }).from(platformsTable).get();
  const rows = db
    .select()
    .from(platformsTable)
    .orderBy(desc(platformsTable.updatedAt))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => mapPlatformRow(toInternalRow(row))),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getPlatform(platformId: string): Platform {
  return mapPlatformRow(getPlatformInternal(platformId));
}

export function createPlatform(input: CreatePlatformReq): Platform {
  const name = requireString(input.name, "name", 32);
  const description = optionalString(input.description, "description", 1024) ?? "";
  const mode: IntegrationMode = input.integrationMode ?? "mcp";
  if (!VALID_MODES.has(mode)) {
    throw new ApiHttpError(400, `Unsupported integrationMode '${String(mode)}'.`);
  }
  const baseUrl = normalizeBaseUrl(
    mode,
    optionalString(input.baseUrl, "baseUrl", 512),
  );
  const apiKey = optionalString(input.apiKey, "apiKey", 512) ?? "";
  const timeoutSeconds = normalizeTimeoutSeconds(input.timeoutSeconds, 60);

  const id = makeId("plat");
  const now = nowIso();
  const data: StoredPlatformData = {
    name,
    description,
    integrationMode: mode,
    baseUrl,
    apiKey,
    timeoutSeconds,
    createdAt: now,
  };

  getDb()
    .insert(platformsTable)
    .values({ id, data, updatedAt: now })
    .run();

  return getPlatform(id);
}

export function updatePlatform(
  platformId: string,
  input: UpdatePlatformReq,
): Platform {
  const existing = getPlatformInternal(platformId);
  const name =
    input.name !== undefined
      ? requireString(input.name, "name", 32)
      : existing.name;
  const description =
    input.description !== undefined
      ? (optionalString(input.description, "description", 1024) ?? "")
      : existing.description;
  const mode = input.integrationMode ?? existing.integration_mode;
  if (!VALID_MODES.has(mode)) {
    throw new ApiHttpError(400, `Unsupported integrationMode '${String(mode)}'.`);
  }
  const rawBaseUrl =
    input.baseUrl !== undefined
      ? optionalString(input.baseUrl, "baseUrl", 512)
      : existing.base_url;
  const baseUrl = normalizeBaseUrl(mode, rawBaseUrl);
  const apiKey =
    input.apiKey !== undefined
      ? (optionalString(input.apiKey, "apiKey", 512) ?? "")
      : existing.api_key;
  const timeoutSeconds =
    input.timeoutSeconds !== undefined
      ? normalizeTimeoutSeconds(input.timeoutSeconds)
      : existing.timeout_seconds;

  const data: StoredPlatformData = {
    name,
    description,
    integrationMode: mode,
    baseUrl,
    apiKey,
    timeoutSeconds,
    createdAt: existing.created_at,
  };

  getDb()
    .update(platformsTable)
    .set({ data, updatedAt: nowIso() })
    .where(eq(platformsTable.id, platformId))
    .run();

  return getPlatform(platformId);
}

export function deletePlatform(platformId: string): void {
  getPlatformInternal(platformId);
  getDb().delete(platformsTable).where(eq(platformsTable.id, platformId)).run();
}

export async function testPlatformConnection(
  platformId: string,
): Promise<PlatformConnectionResult> {
  const row = getPlatformInternal(platformId);
  if (!isHttpIntegrationMode(row.integration_mode)) {
    const modeMessages: Record<string, string> = {
      mcp: "MCP mode enabled: connect your AI agent to /mcp or stdio to call write_report directly.",
      push_api:
        "Push API mode enabled: external scripts pull input packages and submit results directly.",
      file_upload:
        "File upload mode enabled: upload result CSV/JSON files directly on the Evaluation page.",
    };
    return {
      ok: true,
      latencyMs: null,
      message: modeMessages[row.integration_mode] ?? "Ready.",
    };
  }

  const targetUrl = `${row.base_url}/health`;
  const started = Date.now();
  try {
    const response = await fetch(targetUrl, {
      method: "GET",
      signal: AbortSignal.timeout(10_000),
      headers: {
        Accept: "application/json",
        ...(row.api_key ? { Authorization: `Bearer ${row.api_key}` } : {}),
      },
    });
    const latencyMs = Date.now() - started;
    if (!response.ok) {
      return {
        ok: false,
        latencyMs,
        message: `GET ${targetUrl} returned HTTP ${response.status}.`,
      };
    }
    return {
      ok: true,
      latencyMs,
      message: `Connected to ${targetUrl} (${latencyMs} ms).`,
    };
  } catch (err) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      message:
        err instanceof Error
          ? err.message
          : "Failed to reach platform endpoint.",
    };
  }
}
