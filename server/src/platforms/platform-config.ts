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

function requireHttpUrl(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!trimmed || !isValidHttpUrl(trimmed)) {
    throw new PlatformConfigValidationError(
      `${fieldName} must be a valid HTTP or HTTPS URL.`,
    );
  }
  return trimmed;
}

function requireNonEmpty(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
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

  switch (current.connectorId) {
    case 'autoontology': {
      if (req.dataArtsConfig || req.semanticaConfig) {
        throw new PlatformConfigValidationError(
          'Only autoOntologyConfig is allowed for an autoontology platform.',
        );
      }
      const patch = req.autoOntologyConfig;
      return {
        name,
        description,
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl:
            patch?.baseUrl !== undefined
              ? requireHttpUrl(patch.baseUrl, 'autoOntologyConfig.baseUrl')
              : current.autoOntologyConfig.baseUrl,
          apiKey: resolveUpdatedSecret(
            current.autoOntologyConfig.apiKey,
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
      const patch = req.dataArtsConfig;
      return {
        name,
        description,
        connectorId: 'dataarts',
        dataArtsConfig: {
          endpoint:
            patch?.endpoint !== undefined
              ? requireHttpUrl(patch.endpoint, 'dataArtsConfig.endpoint')
              : current.dataArtsConfig.endpoint,
          projectId:
            patch?.projectId !== undefined
              ? requireNonEmpty(patch.projectId, 'dataArtsConfig.projectId')
              : current.dataArtsConfig.projectId,
          workspaceId:
            patch?.workspaceId !== undefined
              ? requireNonEmpty(patch.workspaceId, 'dataArtsConfig.workspaceId')
              : current.dataArtsConfig.workspaceId,
        },
      };
    }

    case 'semantica': {
      if (req.autoOntologyConfig || req.dataArtsConfig) {
        throw new PlatformConfigValidationError(
          'Only semanticaConfig is allowed for a semantica platform.',
        );
      }
      const patch = req.semanticaConfig;
      return {
        name,
        description,
        connectorId: 'semantica',
        semanticaConfig: {
          baseUrl:
            patch?.baseUrl !== undefined
              ? requireHttpUrl(patch.baseUrl, 'semanticaConfig.baseUrl')
              : current.semanticaConfig.baseUrl,
          apiKey: resolveUpdatedSecret(
            current.semanticaConfig.apiKey,
            patch?.apiKey,
            patch?.clearApiKey,
          ),
        },
      };
    }
  }
}

export function toPublicPlatform(id: string, data: StoredPlatform): Platform {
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
