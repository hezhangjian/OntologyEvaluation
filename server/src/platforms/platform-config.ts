import type {
  ConnectorId,
  CreatePlatformReq,
  Platform,
  UpdatePlatformReq,
} from '@ontology-evaluation/api/types';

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

export type StoredConnectorConfig =
  | StoredAutoOntologyConfig
  | StoredDataArtsConfig
  | StoredSemanticaConfig;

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
    };

export type StoredPlatform = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
} & PlatformConnectorBinding;

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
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

function requireHttpUrl(raw: string | undefined, fieldName: string): string {
  const trimmed = (raw ?? '').trim();
  if (!trimmed || !isValidHttpUrl(trimmed)) {
    throw new PlatformConfigValidationError(
      `${fieldName} must be a valid HTTP or HTTPS URL.`,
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
  }
}

export function buildCreatedConnectorBinding(
  req: CreatePlatformReq,
): PlatformConnectorBinding {
  if (!req.connectorId) {
    if (req.autoOntologyConfig || req.dataArtsConfig || req.semanticaConfig) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { connectorId: null, config: null };
  }

  switch (req.connectorId) {
    case 'autoontology': {
      if (req.dataArtsConfig || req.semanticaConfig) {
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
          baseUrl: requireHttpUrl(
            req.autoOntologyConfig.baseUrl,
            'autoOntologyConfig.baseUrl',
          ),
          apiKey: (req.autoOntologyConfig.apiKey ?? '').trim(),
        },
      };
    }

    case 'dataarts': {
      if (req.autoOntologyConfig || req.semanticaConfig) {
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
          endpoint: requireHttpUrl(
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
      if (req.autoOntologyConfig || req.dataArtsConfig) {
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
          baseUrl: requireHttpUrl(
            req.semanticaConfig.baseUrl,
            'semanticaConfig.baseUrl',
          ),
          apiKey: (req.semanticaConfig.apiKey ?? '').trim(),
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
    if (req.autoOntologyConfig || req.dataArtsConfig || req.semanticaConfig) {
      throw new PlatformConfigValidationError(
        'Cannot provide connector configuration when clearing connector.',
      );
    }
    return { connectorId: null, config: null };
  }

  const targetConnectorId = req.connectorId ?? current.connectorId;
  if (!targetConnectorId) {
    if (req.autoOntologyConfig || req.dataArtsConfig || req.semanticaConfig) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { connectorId: null, config: null };
  }

  switch (targetConnectorId) {
    case 'autoontology': {
      if (req.dataArtsConfig || req.semanticaConfig) {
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
              ? requireHttpUrl(patch?.baseUrl, 'autoOntologyConfig.baseUrl')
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
      if (req.autoOntologyConfig || req.semanticaConfig) {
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
              ? requireHttpUrl(patch?.endpoint, 'dataArtsConfig.endpoint')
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
      if (req.autoOntologyConfig || req.dataArtsConfig) {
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
              ? requireHttpUrl(patch?.baseUrl, 'semanticaConfig.baseUrl')
              : existing.baseUrl,
          apiKey: resolveUpdatedSecret(
            existing?.apiKey ?? '',
            patch?.apiKey,
            patch?.clearApiKey,
          ),
        },
      };
    }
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
  }
}
