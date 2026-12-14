import type {
  ConnectorId,
  CreatePlatformReq,
  HttpConnectorProtocol,
  Platform,
  ProbePlatformConnectionReq,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';
import {
  assertSafeOutboundUrl,
  isSameHttpOrigin,
} from '../shared/url-guard.js';

export class PlatformConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlatformConfigValidationError';
  }
}

export interface StoredAutoOntologyConfig {
  baseUrl: string;
  apiKey: string;
}

export interface StoredDataArtsConfig {
  endpoint: string;
  projectId: string;
  workspaceId: string;
}

export interface StoredSemanticaConfig {
  baseUrl: string;
  apiKey: string;
}

export interface StoredHttpConfig {
  protocol: HttpConnectorProtocol;
  baseUrl: string;
  apiKey: string;
  timeoutSeconds: number;
  maxRetries: number;
  customHeaders: Record<string, string>;
}

export type StoredConnectorConfig =
  | StoredAutoOntologyConfig
  | StoredDataArtsConfig
  | StoredSemanticaConfig
  | StoredHttpConfig;

export type PlatformConnectorBinding =
  | {
      connectorId: null;
      config: null;
    }
  | {
      connectorId: 'autoontology';
      config: StoredAutoOntologyConfig;
    }
  | {
      connectorId: 'dataarts';
      config: StoredDataArtsConfig;
    }
  | {
      connectorId: 'semantica';
      config: StoredSemanticaConfig;
    }
  | {
      connectorId: 'http';
      config: StoredHttpConfig;
    };

export type StoredPlatform = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
} & PlatformConnectorBinding;

const VALID_HTTP_PROTOCOLS = new Set<HttpConnectorProtocol>([
  'sync',
  'staged',
  'async',
]);

const FORBIDDEN_CUSTOM_HEADERS = new Set([
  'host',
  'content-length',
  'transfer-encoding',
  'connection',
  'authorization',
  'content-type',
  'cookie',
]);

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

function requireSafeHttpUrl(raw: string | undefined, fieldName: string): string {
  const trimmed = (raw ?? '').trim().replace(/\/+$/, '');
  if (!trimmed) {
    throw new PlatformConfigValidationError(
      `${fieldName} must be a valid HTTP or HTTPS URL.`,
    );
  }
  try {
    assertSafeOutboundUrl(trimmed, fieldName);
  } catch (err) {
    throw new PlatformConfigValidationError(
      err instanceof Error
        ? err.message
        : `${fieldName} must be a valid HTTP or HTTPS URL.`,
    );
  }
  return trimmed;
}

function requireNonEmpty(raw: string | undefined, fieldName: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed) {
    throw new PlatformConfigValidationError(`${fieldName} is required.`);
  }
  return trimmed;
}

function normalizeHttpProtocol(
  raw: HttpConnectorProtocol | undefined,
  fallback: HttpConnectorProtocol = 'sync',
): HttpConnectorProtocol {
  if (raw === undefined) {
    return fallback;
  }
  if (!VALID_HTTP_PROTOCOLS.has(raw)) {
    throw new PlatformConfigValidationError(
      `Unsupported httpConfig.protocol '${String(raw)}'.`,
    );
  }
  return raw;
}

function normalizeTimeoutSeconds(
  raw: number | undefined,
  fallback = 60,
): number {
  if (raw === undefined) {
    return fallback;
  }
  if (!Number.isFinite(raw) || raw < 5 || raw > 1800) {
    throw new PlatformConfigValidationError(
      'httpConfig.timeoutSeconds must be between 5 and 1800.',
    );
  }
  return Math.round(raw);
}

function normalizeMaxRetries(raw: number | undefined, fallback = 2): number {
  if (raw === undefined) {
    return fallback;
  }
  if (!Number.isFinite(raw) || raw < 0 || raw > 5) {
    throw new PlatformConfigValidationError(
      'httpConfig.maxRetries must be between 0 and 5.',
    );
  }
  return Math.round(raw);
}

function normalizeCustomHeaders(
  raw: Record<string, string> | undefined,
  fallback: Record<string, string> = {},
): Record<string, string> {
  if (raw === undefined) {
    return { ...fallback };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new PlatformConfigValidationError(
      'httpConfig.customHeaders must be a key-value string object.',
    );
  }
  const entries = Object.entries(raw);
  if (entries.length > 10) {
    throw new PlatformConfigValidationError(
      'httpConfig.customHeaders supports at most 10 headers.',
    );
  }
  const out: Record<string, string> = {};
  for (const [rawKey, rawVal] of entries) {
    const key = rawKey.trim();
    if (!key) {
      continue;
    }
    if (!/^[A-Za-z0-9-]+$/.test(key) || key.length > 64) {
      throw new PlatformConfigValidationError(
        `Invalid custom header name '${key}'.`,
      );
    }
    if (FORBIDDEN_CUSTOM_HEADERS.has(key.toLowerCase())) {
      throw new PlatformConfigValidationError(
        `Custom header '${key}' is reserved and cannot be overridden.`,
      );
    }
    const val = String(rawVal ?? '').trim();
    if (/[\r\n]/.test(val) || val.length > 256) {
      throw new PlatformConfigValidationError(
        `Invalid value for custom header '${key}'.`,
      );
    }
    if (val) {
      out[key] = val;
    }
  }
  return out;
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

function hasAnyOtherConfig(
  req: {
    autoOntologyConfig?: unknown;
    dataArtsConfig?: unknown;
    semanticaConfig?: unknown;
    httpConfig?: unknown;
  },
  allowedKey?: 'autoOntologyConfig' | 'dataArtsConfig' | 'semanticaConfig' | 'httpConfig',
): boolean {
  const keys = [
    'autoOntologyConfig',
    'dataArtsConfig',
    'semanticaConfig',
    'httpConfig',
  ] as const;
  return keys.some((key) => key !== allowedKey && Boolean(req[key]));
}

export function resolveStoredConnectorBinding(
  connectorId: ConnectorId | null,
  config: StoredConnectorConfig | null,
): PlatformConnectorBinding {
  if (connectorId === null) {
    if (config !== null) {
      throw new Error(
        'Invalid platform record: config must be null when connector_id is null.',
      );
    }
    return { connectorId: null, config: null };
  }

  if (config === null) {
    throw new Error(
      `Invalid platform record: missing config for connector '${connectorId}'.`,
    );
  }

  switch (connectorId) {
    case 'autoontology':
      return {
        connectorId: 'autoontology',
        config: config as StoredAutoOntologyConfig,
      };
    case 'dataarts':
      return {
        connectorId: 'dataarts',
        config: config as StoredDataArtsConfig,
      };
    case 'semantica':
      return {
        connectorId: 'semantica',
        config: config as StoredSemanticaConfig,
      };
    case 'http': {
      const raw = config as Partial<StoredHttpConfig>;
      return {
        connectorId: 'http',
        config: {
          protocol: normalizeHttpProtocol(raw.protocol, 'sync'),
          baseUrl: raw.baseUrl ?? '',
          apiKey: raw.apiKey ?? '',
          timeoutSeconds:
            typeof raw.timeoutSeconds === 'number' ? raw.timeoutSeconds : 60,
          maxRetries: typeof raw.maxRetries === 'number' ? raw.maxRetries : 2,
          customHeaders:
            raw.customHeaders && typeof raw.customHeaders === 'object'
              ? raw.customHeaders
              : {},
        },
      };
    }
  }
}

export function buildCreatedConnectorBinding(
  req: CreatePlatformReq,
): PlatformConnectorBinding {
  if (!req.connectorId) {
    if (hasAnyOtherConfig(req)) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { connectorId: null, config: null };
  }

  switch (req.connectorId) {
    case 'autoontology': {
      if (hasAnyOtherConfig(req, 'autoOntologyConfig')) {
        throw new PlatformConfigValidationError(
          'Only autoOntologyConfig is allowed when connectorId is autoontology.',
        );
      }
      if (!req.autoOntologyConfig) {
        throw new PlatformConfigValidationError(
          'autoOntologyConfig is required.',
        );
      }
      return {
        connectorId: 'autoontology',
        config: {
          baseUrl: requireSafeHttpUrl(
            req.autoOntologyConfig.baseUrl,
            'autoOntologyConfig.baseUrl',
          ),
          apiKey: (req.autoOntologyConfig.apiKey ?? '').trim(),
        },
      };
    }

    case 'dataarts': {
      if (hasAnyOtherConfig(req, 'dataArtsConfig')) {
        throw new PlatformConfigValidationError(
          'Only dataArtsConfig is allowed when connectorId is dataarts.',
        );
      }
      if (!req.dataArtsConfig) {
        throw new PlatformConfigValidationError('dataArtsConfig is required.');
      }
      return {
        connectorId: 'dataarts',
        config: {
          endpoint: requireSafeHttpUrl(
            req.dataArtsConfig.endpoint,
            'dataArtsConfig.endpoint',
          ),
          projectId: requireNonEmpty(
            req.dataArtsConfig.projectId,
            'dataArtsConfig.projectId',
          ),
          workspaceId: requireNonEmpty(
            req.dataArtsConfig.workspaceId,
            'dataArtsConfig.workspaceId',
          ),
        },
      };
    }

    case 'semantica': {
      if (hasAnyOtherConfig(req, 'semanticaConfig')) {
        throw new PlatformConfigValidationError(
          'Only semanticaConfig is allowed when connectorId is semantica.',
        );
      }
      if (!req.semanticaConfig) {
        throw new PlatformConfigValidationError('semanticaConfig is required.');
      }
      return {
        connectorId: 'semantica',
        config: {
          baseUrl: requireSafeHttpUrl(
            req.semanticaConfig.baseUrl,
            'semanticaConfig.baseUrl',
          ),
          apiKey: (req.semanticaConfig.apiKey ?? '').trim(),
        },
      };
    }

    case 'http': {
      if (hasAnyOtherConfig(req, 'httpConfig')) {
        throw new PlatformConfigValidationError(
          'Only httpConfig is allowed when connectorId is http.',
        );
      }
      if (!req.httpConfig) {
        throw new PlatformConfigValidationError('httpConfig is required.');
      }
      return {
        connectorId: 'http',
        config: {
          protocol: normalizeHttpProtocol(req.httpConfig.protocol, 'sync'),
          baseUrl: requireSafeHttpUrl(
            req.httpConfig.baseUrl,
            'httpConfig.baseUrl',
          ),
          apiKey: (req.httpConfig.apiKey ?? '').trim(),
          timeoutSeconds: normalizeTimeoutSeconds(
            req.httpConfig.timeoutSeconds,
            60,
          ),
          maxRetries: normalizeMaxRetries(req.httpConfig.maxRetries, 2),
          customHeaders: normalizeCustomHeaders(req.httpConfig.customHeaders),
        },
      };
    }
  }
}

export function buildUpdatedConnectorBinding(
  current: PlatformConnectorBinding,
  req: UpdatePlatformReq,
): PlatformConnectorBinding {
  if (req.clearConnector) {
    if (req.connectorId) {
      throw new PlatformConfigValidationError(
        'Cannot specify both connectorId and clearConnector.',
      );
    }
    if (hasAnyOtherConfig(req)) {
      throw new PlatformConfigValidationError(
        'Cannot provide connector configuration when clearing connector.',
      );
    }
    return { connectorId: null, config: null };
  }

  const targetConnectorId = req.connectorId ?? current.connectorId;
  if (!targetConnectorId) {
    if (hasAnyOtherConfig(req)) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { connectorId: null, config: null };
  }

  switch (targetConnectorId) {
    case 'autoontology': {
      if (hasAnyOtherConfig(req, 'autoOntologyConfig')) {
        throw new PlatformConfigValidationError(
          'Only autoOntologyConfig is allowed for an autoontology platform.',
        );
      }
      const existing =
        current.connectorId === 'autoontology' ? current.config : undefined;
      const patch = req.autoOntologyConfig;
      return {
        connectorId: 'autoontology',
        config: {
          baseUrl:
            patch?.baseUrl !== undefined || !existing
              ? requireSafeHttpUrl(
                  patch?.baseUrl,
                  'autoOntologyConfig.baseUrl',
                )
              : existing.baseUrl,
          apiKey: resolveUpdatedSecret(
            existing?.apiKey ?? '',
            patch?.apiKey,
            patch?.clearApiKey,
          ),
        },
      };
    }

    case 'dataarts': {
      if (hasAnyOtherConfig(req, 'dataArtsConfig')) {
        throw new PlatformConfigValidationError(
          'Only dataArtsConfig is allowed for a dataarts platform.',
        );
      }
      const existing =
        current.connectorId === 'dataarts' ? current.config : undefined;
      const patch = req.dataArtsConfig;
      return {
        connectorId: 'dataarts',
        config: {
          endpoint:
            patch?.endpoint !== undefined || !existing
              ? requireSafeHttpUrl(patch?.endpoint, 'dataArtsConfig.endpoint')
              : existing.endpoint,
          projectId:
            patch?.projectId !== undefined || !existing
              ? requireNonEmpty(patch?.projectId, 'dataArtsConfig.projectId')
              : existing.projectId,
          workspaceId:
            patch?.workspaceId !== undefined || !existing
              ? requireNonEmpty(
                  patch?.workspaceId,
                  'dataArtsConfig.workspaceId',
                )
              : existing.workspaceId,
        },
      };
    }

    case 'semantica': {
      if (hasAnyOtherConfig(req, 'semanticaConfig')) {
        throw new PlatformConfigValidationError(
          'Only semanticaConfig is allowed for a semantica platform.',
        );
      }
      const existing =
        current.connectorId === 'semantica' ? current.config : undefined;
      const patch = req.semanticaConfig;
      return {
        connectorId: 'semantica',
        config: {
          baseUrl:
            patch?.baseUrl !== undefined || !existing
              ? requireSafeHttpUrl(patch?.baseUrl, 'semanticaConfig.baseUrl')
              : existing.baseUrl,
          apiKey: resolveUpdatedSecret(
            existing?.apiKey ?? '',
            patch?.apiKey,
            patch?.clearApiKey,
          ),
        },
      };
    }

    case 'http': {
      if (hasAnyOtherConfig(req, 'httpConfig')) {
        throw new PlatformConfigValidationError(
          'Only httpConfig is allowed for an http platform.',
        );
      }
      const existing =
        current.connectorId === 'http' ? current.config : undefined;
      const patch = req.httpConfig;
      return {
        connectorId: 'http',
        config: {
          protocol: normalizeHttpProtocol(
            patch?.protocol,
            existing?.protocol ?? 'sync',
          ),
          baseUrl:
            patch?.baseUrl !== undefined || !existing
              ? requireSafeHttpUrl(patch?.baseUrl, 'httpConfig.baseUrl')
              : existing.baseUrl,
          apiKey: resolveUpdatedSecret(
            existing?.apiKey ?? '',
            patch?.apiKey,
            patch?.clearApiKey,
          ),
          timeoutSeconds: normalizeTimeoutSeconds(
            patch?.timeoutSeconds,
            existing?.timeoutSeconds ?? 60,
          ),
          maxRetries: normalizeMaxRetries(
            patch?.maxRetries,
            existing?.maxRetries ?? 2,
          ),
          customHeaders: normalizeCustomHeaders(
            patch?.customHeaders,
            existing?.customHeaders ?? {},
          ),
        },
      };
    }
  }
}

export function buildProbeConnectorBinding(
  req: ProbePlatformConnectionReq,
  existing?: StoredPlatform | null,
): Exclude<PlatformConnectorBinding, { connectorId: null }> {
  const created = buildCreatedConnectorBinding({
    name: 'probe',
    connectorId: req.connectorId,
    autoOntologyConfig: req.autoOntologyConfig,
    dataArtsConfig: req.dataArtsConfig,
    semanticaConfig: req.semanticaConfig,
    httpConfig: req.httpConfig,
  });

  if (created.connectorId === null) {
    throw new PlatformConfigValidationError(
      'connectorId is required to probe a platform connection.',
    );
  }

  // Safely reuse stored secret only when connectorId and target origin match.
  if (existing && existing.connectorId === created.connectorId) {
    if (
      created.connectorId === 'autoontology' &&
      existing.connectorId === 'autoontology' &&
      !created.config.apiKey &&
      isSameHttpOrigin(created.config.baseUrl, existing.config.baseUrl)
    ) {
      created.config.apiKey = existing.config.apiKey;
    } else if (
      created.connectorId === 'semantica' &&
      existing.connectorId === 'semantica' &&
      !created.config.apiKey &&
      isSameHttpOrigin(created.config.baseUrl, existing.config.baseUrl)
    ) {
      created.config.apiKey = existing.config.apiKey;
    } else if (
      created.connectorId === 'http' &&
      existing.connectorId === 'http' &&
      isSameHttpOrigin(created.config.baseUrl, existing.config.baseUrl)
    ) {
      if (!created.config.apiKey) {
        created.config.apiKey = existing.config.apiKey;
      }
      if (Object.keys(created.config.customHeaders).length === 0) {
        created.config.customHeaders = { ...existing.config.customHeaders };
      }
    }
  }

  return created;
}

export function resolvePlatformPrimaryAddress(
  platform: Pick<
    Platform,
    | 'connectorId'
    | 'autoOntologyConfig'
    | 'dataArtsConfig'
    | 'semanticaConfig'
    | 'httpConfig'
  >,
): string {
  switch (platform.connectorId) {
    case 'autoontology':
      return platform.autoOntologyConfig?.baseUrl ?? '';
    case 'dataarts':
      return platform.dataArtsConfig?.endpoint ?? '';
    case 'semantica':
      return platform.semanticaConfig?.baseUrl ?? '';
    case 'http':
      return platform.httpConfig?.baseUrl ?? '';
    default:
      return '';
  }
}

export function toPublicPlatform(
  platform: Pick<StoredPlatform, 'id' | 'name' | 'description'> &
    PlatformConnectorBinding,
): Platform {
  if (!platform.connectorId) {
    return {
      id: platform.id,
      name: platform.name,
      description: platform.description,
    };
  }

  switch (platform.connectorId) {
    case 'autoontology':
      return {
        id: platform.id,
        name: platform.name,
        description: platform.description,
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: platform.config.baseUrl,
          apiKeyConfigured: platform.config.apiKey.length > 0,
          apiKeyMasked: maskSecret(platform.config.apiKey),
        },
      };

    case 'dataarts':
      return {
        id: platform.id,
        name: platform.name,
        description: platform.description,
        connectorId: 'dataarts',
        dataArtsConfig: {
          endpoint: platform.config.endpoint,
          projectId: platform.config.projectId,
          workspaceId: platform.config.workspaceId,
        },
      };

    case 'semantica':
      return {
        id: platform.id,
        name: platform.name,
        description: platform.description,
        connectorId: 'semantica',
        semanticaConfig: {
          baseUrl: platform.config.baseUrl,
          apiKeyConfigured: platform.config.apiKey.length > 0,
          apiKeyMasked: maskSecret(platform.config.apiKey),
        },
      };

    case 'http':
      return {
        id: platform.id,
        name: platform.name,
        description: platform.description,
        connectorId: 'http',
        httpConfig: {
          protocol: platform.config.protocol,
          baseUrl: platform.config.baseUrl,
          apiKeyConfigured: platform.config.apiKey.length > 0,
          apiKeyMasked: maskSecret(platform.config.apiKey),
          timeoutSeconds: platform.config.timeoutSeconds,
          maxRetries: platform.config.maxRetries,
          customHeaders: { ...platform.config.customHeaders },
        },
      };
  }
}
