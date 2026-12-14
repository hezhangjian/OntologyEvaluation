import { ApiError } from "@ontology-evaluation/api/client";
import { DataSourceType, type DataSource } from "@ontology-evaluation/api/types";

export const DEFAULT_POSTGRESQL_PORT = 5432;
export const DEFAULT_MYSQL_PORT = 3306;

export function extractDataSourceApiError(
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

export function defaultPortForType(type: DataSourceType): number {
  return type === DataSourceType.mysql
    ? DEFAULT_MYSQL_PORT
    : DEFAULT_POSTGRESQL_PORT;
}

export function defaultUsernamePlaceholder(type: DataSourceType): string {
  return type === DataSourceType.mysql ? "root" : "postgres";
}

export function isValidHostInput(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed || /[\s/?#@\\]/.test(trimmed)) {
    return false;
  }
  const formatted =
    trimmed.includes(":") && !trimmed.startsWith("[")
      ? `[${trimmed}]`
      : trimmed;
  try {
    const parsed = new URL(`http://${formatted}:80/`);
    return !parsed.username && !parsed.password && parsed.pathname === "/";
  } catch {
    return false;
  }
}

export function parsePortInput(
  raw: string,
  defaultPort: number,
): number | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return defaultPort;
  }
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const port = Number(trimmed);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return null;
  }
  return port;
}

export function resolveDataSourceEndpointSummary(source: DataSource): string {
  const config =
    source.type === DataSourceType.mysql
      ? source.mysqlConfig
      : source.postgresqlConfig;
  if (!config?.host) {
    return "";
  }
  const hostDisplay =
    config.host.includes(":") && !config.host.startsWith("[")
      ? `[${config.host}]`
      : config.host;
  const portPart = config.port ? `:${config.port}` : "";
  const dbPart = config.database ? `/${config.database}` : "";
  return `${hostDisplay}${portPart}${dbPart}`;
}
