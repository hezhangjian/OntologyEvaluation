import type {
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

export type StoredPlatform =
  | {
      name: string;
      description: string;
      connectorId?: undefined;
    }
  | {
      name: string;
      description: string;
      connectorId: 'autoontology';
      autoOntologyConfig: StoredAutoOntologyConfig;
    }
  | {
      name: string;
      description: string;
      connectorId: 'dataarts';
      dataArtsConfig: StoredDataArtsConfig;
    }
  | {
      name: string;
      description: string;
      connectorId: 'semantica';
      semanticaConfig: StoredSemanticaConfig;
    };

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

export function buildCreatedPlatformData(
  req: CreatePlatformReq,
): StoredPlatform {
  const name = req.name.trim();
  const description = (req.description ?? '').trim();

  if (!req.connectorId) {
    if (req.autoOntologyConfig || req.dataArtsConfig || req.semanticaConfig) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { name, description };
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
        name,
        description,
        connectorId: 'autoontology',
        autoOntologyConfig: {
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
        name,
        description,
        connectorId: 'dataarts',
        dataArtsConfig: {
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
        name,
        description,
        connectorId: 'semantica',
        semanticaConfig: {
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

export function buildUpdatedPlatformData(
  current: StoredPlatform,
  req: UpdatePlatformReq,
): StoredPlatform {
  const name = req.name !== undefined ? req.name.trim() : current.name;
  const description =
    req.description !== undefined
      ? req.description.trim()
      : current.description;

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
    return { name, description };
  }

  const targetConnectorId = req.connectorId ?? current.connectorId;
  if (!targetConnectorId) {
    if (req.autoOntologyConfig || req.dataArtsConfig || req.semanticaConfig) {
      throw new PlatformConfigValidationError(
        'Connector configuration requires connectorId.',
      );
    }
    return { name, description };
  }

  switch (targetConnectorId) {
    case 'autoontology': {
      if (req.dataArtsConfig || req.semanticaConfig) {
        throw new PlatformConfigValidationError(
          'Only autoOntologyConfig is allowed for an autoontology platform.',
        );
      }
      const existing =
        current.connectorId === 'autoontology'
          ? current.autoOntologyConfig
          : undefined;
      const patch = req.autoOntologyConfig;
      return {
        name,
        description,
        connectorId: 'autoontology',
        autoOntologyConfig: {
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
        current.connectorId === 'dataarts' ? current.dataArtsConfig : undefined;
      const patch = req.dataArtsConfig;
      return {
        name,
        description,
        connectorId: 'dataarts',
        dataArtsConfig: {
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
        current.connectorId === 'semantica'
          ? current.semanticaConfig
          : undefined;
      const patch = req.semanticaConfig;
      return {
        name,
        description,
        connectorId: 'semantica',
        semanticaConfig: {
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

export function toPublicPlatform(id: string, data: StoredPlatform): Platform {
  if (!data.connectorId) {
    return {
      id,
      name: data.name,
      description: data.description,
    };
  }

  switch (data.connectorId) {
    case 'autoontology':
      return {
        id,
        name: data.name,
        description: data.description,
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: data.autoOntologyConfig.baseUrl,
          apiKeyConfigured: data.autoOntologyConfig.apiKey.length > 0,
          apiKeyMasked: maskSecret(data.autoOntologyConfig.apiKey),
        },
      };

    case 'dataarts':
      return {
        id,
        name: data.name,
        description: data.description,
        connectorId: 'dataarts',
        dataArtsConfig: {
          endpoint: data.dataArtsConfig.endpoint,
          projectId: data.dataArtsConfig.projectId,
          workspaceId: data.dataArtsConfig.workspaceId,
        },
      };

    case 'semantica':
      return {
        id,
        name: data.name,
        description: data.description,
        connectorId: 'semantica',
        semanticaConfig: {
          baseUrl: data.semanticaConfig.baseUrl,
          apiKeyConfigured: data.semanticaConfig.apiKey.length > 0,
          apiKeyMasked: maskSecret(data.semanticaConfig.apiKey),
        },
      };
  }
}
