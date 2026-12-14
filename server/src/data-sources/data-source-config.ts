import {
  DataSourceType,
  type CreateDataSourceReq,
  type CreateMysqlDataSourceConfigReq,
  type CreatePostgresqlDataSourceConfigReq,
  type DataSource,
  type TestDataSourceReq,
  type UpdateDataSourceReq,
} from '@ontology-evaluation/api/types';

export const DEFAULT_POSTGRESQL_PORT = 5432;
export const DEFAULT_MYSQL_PORT = 3306;

export class DataSourceConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DataSourceConfigValidationError';
  }
}

export interface StoredRelationalDataSourceConfig {
  host: string;
  port: number;
  database: string;
  username: string;
  password: string;
}

export type StoredPostgresqlDataSourceConfig = StoredRelationalDataSourceConfig;
export type StoredMysqlDataSourceConfig = StoredRelationalDataSourceConfig;

export type StoredDataSourceConfig =
  | StoredPostgresqlDataSourceConfig
  | StoredMysqlDataSourceConfig;

export type DataSourceBinding =
  | {
      type: 'postgresql';
      config: StoredPostgresqlDataSourceConfig;
    }
  | {
      type: 'mysql';
      config: StoredMysqlDataSourceConfig;
    };

export type StoredDataSource = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
} & DataSourceBinding;

function formatHostForUrl(host: string): string {
  return host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
}

function maskSecret(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= 8) {
    return '*'.repeat(trimmed.length);
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

function requireNonEmpty(raw: string | undefined, fieldName: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    throw new DataSourceConfigValidationError(`${fieldName} is required.`);
  }
  return trimmed;
}

function requireHost(raw: string | undefined, fieldName: string): string {
  const trimmed = requireNonEmpty(raw, fieldName);
  if (/[\s/?#@\\]/.test(trimmed)) {
    throw new DataSourceConfigValidationError(
      `${fieldName} must be a hostname or IP address without scheme or path.`,
    );
  }

  try {
    const parsed = new URL(`http://${formatHostForUrl(trimmed)}:80/`);
    if (parsed.username || parsed.password || parsed.pathname !== '/') {
      throw new Error('Invalid host');
    }
  } catch {
    throw new DataSourceConfigValidationError(
      `${fieldName} must be a valid hostname or IP address.`,
    );
  }

  return trimmed;
}

function normalizePort(
  raw: number | undefined,
  defaultPort: number,
  fieldName: string,
): number {
  if (raw === undefined) {
    return defaultPort;
  }
  if (!Number.isInteger(raw) || raw < 1 || raw > 65535) {
    throw new DataSourceConfigValidationError(
      `${fieldName} must be an integer between 1 and 65535.`,
    );
  }
  return raw;
}

function resolveUpdatedSecret(
  currentSecret: string,
  incomingSecret?: string,
  clearSecret?: boolean,
): string {
  if (clearSecret) {
    return '';
  }
  const trimmed = incomingSecret?.trim();
  if (trimmed !== undefined && trimmed.length > 0) {
    return trimmed;
  }
  return currentSecret;
}

function buildRelationalConfig(
  req:
    | CreatePostgresqlDataSourceConfigReq
    | CreateMysqlDataSourceConfigReq
    | undefined,
  defaultPort: number,
  fieldPrefix: string,
): StoredRelationalDataSourceConfig {
  if (!req) {
    throw new DataSourceConfigValidationError(`${fieldPrefix} is required.`);
  }
  return {
    host: requireHost(req.host, `${fieldPrefix}.host`),
    port: normalizePort(req.port, defaultPort, `${fieldPrefix}.port`),
    database: requireNonEmpty(req.database, `${fieldPrefix}.database`),
    username: requireNonEmpty(req.username, `${fieldPrefix}.username`),
    password: (req.password ?? '').trim(),
  };
}

export function resolveStoredDataSourceBinding(
  type: DataSourceType,
  config: StoredDataSourceConfig | null,
): DataSourceBinding {
  if (!config) {
    throw new Error(
      `Invalid data_source record: missing config for type '${type}'.`,
    );
  }

  switch (type) {
    case DataSourceType.postgresql:
      return {
        type: 'postgresql',
        config,
      };
    case DataSourceType.mysql:
      return {
        type: 'mysql',
        config,
      };
  }
}

export function buildCreatedDataSourceBinding(
  req: CreateDataSourceReq,
): DataSourceBinding {
  switch (req.type) {
    case DataSourceType.postgresql: {
      if (req.mysqlConfig) {
        throw new DataSourceConfigValidationError(
          'Only postgresqlConfig is allowed when type is postgresql.',
        );
      }
      return {
        type: 'postgresql',
        config: buildRelationalConfig(
          req.postgresqlConfig,
          DEFAULT_POSTGRESQL_PORT,
          'postgresqlConfig',
        ),
      };
    }

    case DataSourceType.mysql: {
      if (req.postgresqlConfig) {
        throw new DataSourceConfigValidationError(
          'Only mysqlConfig is allowed when type is mysql.',
        );
      }
      return {
        type: 'mysql',
        config: buildRelationalConfig(
          req.mysqlConfig,
          DEFAULT_MYSQL_PORT,
          'mysqlConfig',
        ),
      };
    }
  }
}

export function buildUpdatedDataSourceBinding(
  current: DataSourceBinding,
  req: UpdateDataSourceReq,
): DataSourceBinding {
  const targetType = req.type ?? current.type;

  switch (targetType) {
    case DataSourceType.postgresql: {
      if (req.mysqlConfig) {
        throw new DataSourceConfigValidationError(
          'Only postgresqlConfig is allowed for a postgresql data source.',
        );
      }
      const existing =
        current.type === 'postgresql' ? current.config : undefined;
      const patch = req.postgresqlConfig;
      if (!existing && !patch) {
        throw new DataSourceConfigValidationError(
          'postgresqlConfig is required when switching type to postgresql.',
        );
      }
      const host =
        patch?.host !== undefined || !existing
          ? requireHost(patch?.host, 'postgresqlConfig.host')
          : existing.host;

      return {
        type: 'postgresql',
        config: {
          host,
          port:
            patch?.port !== undefined
              ? normalizePort(
                  patch.port,
                  DEFAULT_POSTGRESQL_PORT,
                  'postgresqlConfig.port',
                )
              : (existing?.port ?? DEFAULT_POSTGRESQL_PORT),
          database:
            patch?.database !== undefined || !existing
              ? requireNonEmpty(patch?.database, 'postgresqlConfig.database')
              : existing.database,
          username:
            patch?.username !== undefined || !existing
              ? requireNonEmpty(patch?.username, 'postgresqlConfig.username')
              : existing.username,
          password: resolveUpdatedSecret(
            existing?.password ?? '',
            patch?.password,
            patch?.clearPassword,
          ),
        },
      };
    }

    case DataSourceType.mysql: {
      if (req.postgresqlConfig) {
        throw new DataSourceConfigValidationError(
          'Only mysqlConfig is allowed for a mysql data source.',
        );
      }
      const existing = current.type === 'mysql' ? current.config : undefined;
      const patch = req.mysqlConfig;
      if (!existing && !patch) {
        throw new DataSourceConfigValidationError(
          'mysqlConfig is required when switching type to mysql.',
        );
      }
      const host =
        patch?.host !== undefined || !existing
          ? requireHost(patch?.host, 'mysqlConfig.host')
          : existing.host;

      return {
        type: 'mysql',
        config: {
          host,
          port:
            patch?.port !== undefined
              ? normalizePort(
                  patch.port,
                  DEFAULT_MYSQL_PORT,
                  'mysqlConfig.port',
                )
              : (existing?.port ?? DEFAULT_MYSQL_PORT),
          database:
            patch?.database !== undefined || !existing
              ? requireNonEmpty(patch?.database, 'mysqlConfig.database')
              : existing.database,
          username:
            patch?.username !== undefined || !existing
              ? requireNonEmpty(patch?.username, 'mysqlConfig.username')
              : existing.username,
          password: resolveUpdatedSecret(
            existing?.password ?? '',
            patch?.password,
            patch?.clearPassword,
          ),
        },
      };
    }
  }
}

export function buildTestDataSourceBinding(
  req: TestDataSourceReq,
  stored?: StoredDataSource | null,
): DataSourceBinding {
  const candidate = buildCreatedDataSourceBinding({
    name: 'test',
    type: req.type,
    postgresqlConfig: req.postgresqlConfig,
    mysqlConfig: req.mysqlConfig,
  });

  // Only reuse the stored password when type, host, and port match so stored
  // credentials are never forwarded to an arbitrary third-party host.
  if (
    candidate.config.password.length === 0 &&
    req.useStoredPassword !== false &&
    stored &&
    stored.type === candidate.type &&
    stored.config.host.toLowerCase() === candidate.config.host.toLowerCase() &&
    stored.config.port === candidate.config.port
  ) {
    return {
      ...candidate,
      config: {
        ...candidate.config,
        password: stored.config.password,
      },
    };
  }

  return candidate;
}

export function toPublicDataSource(stored: StoredDataSource): DataSource {
  const base = {
    id: stored.id,
    name: stored.name,
    description: stored.description,
    createdAt: stored.createdAt,
    updatedAt: stored.updatedAt,
  };
  const publicConfig = {
    host: stored.config.host,
    port: stored.config.port,
    database: stored.config.database,
    username: stored.config.username,
    passwordConfigured: stored.config.password.length > 0,
    passwordMasked: maskSecret(stored.config.password),
  };

  switch (stored.type) {
    case 'postgresql':
      return {
        ...base,
        type: DataSourceType.postgresql,
        postgresqlConfig: publicConfig,
      };

    case 'mysql':
      return {
        ...base,
        type: DataSourceType.mysql,
        mysqlConfig: publicConfig,
      };
  }
}
