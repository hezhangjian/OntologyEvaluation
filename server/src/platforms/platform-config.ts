import {
  LlmProvider,
  type ConnectorId,
  type CreatePlatformReq,
  type Platform,
  type ProbePlatformConnectionReq,
  type UpdatePlatformReq,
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

export interface StoredLlmPromptConfig {
  provider: LlmProvider;
  baseUrl: string;
  model: string;
  apiKey: string;
  temperature: number;
  timeoutSeconds: number;
  systemPrompt: string;
}

export type StoredConnectorConfig =
  | StoredAutoOntologyConfig
  | StoredDataArtsConfig
  | StoredSemanticaConfig
  | StoredLlmPromptConfig;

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
      connectorId: 'llm-prompt';
      config: StoredLlmPromptConfig;
    };

export type StoredPlatform = {
  id: string;
  name: string;
  description: string;
  createdAt: string;
  updatedAt: string;
} & PlatformConnectorBinding;

const DEFAULT_LLM_PROMPT_TEMPERATURE = 0.1;
const DEFAULT_LLM_PROMPT_TIMEOUT_SECONDS = 240;
const VALID_LLM_PROVIDERS = new Set<string>(Object.values(LlmProvider));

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

function resolveLlmProvider(
  raw: LlmProvider | undefined,
  fallback: LlmProvider = LlmProvider['openai-compatible'],
): LlmProvider {
  if (raw === undefined) {
    return fallback;
  }
  if (!VALID_LLM_PROVIDERS.has(raw)) {
    throw new PlatformConfigValidationError(
      `llmPromptConfig.provider '${String(raw)}' is not supported.`,
    );
  }
  return raw;
}

function resolveTemperature(
  raw: number | undefined,
  fallback: number,
): number {
  if (raw === undefined) {
    return fallback;
  }
  if (!Number.isFinite(raw) || raw < 0 || raw > 2) {
    throw new PlatformConfigValidationError(
      'llmPromptConfig.temperature must be between 0 and 2.',
    );
  }
  return raw;
}

function resolveTimeoutSeconds(
  raw: number | undefined,
  fallback: number,
): number {
  if (raw === undefined) {
    return fallback;
  }
  if (!Number.isInteger(raw) || raw < 5 || raw > 600) {
    throw new PlatformConfigValidationError(
      'llmPromptConfig.timeoutSeconds must be an integer between 5 and 600.',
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

type ConfigKey =
  | 'autoOntologyConfig'
  | 'dataArtsConfig'
  | 'semanticaConfig'
  | 'llmPromptConfig';

function hasAnyOtherConfig(
  req: {
    autoOntologyConfig?: unknown;
    dataArtsConfig?: unknown;
    semanticaConfig?: unknown;
    llmPromptConfig?: unknown;
  },
  allowedKey?: ConfigKey,
): boolean {
  const keys: readonly ConfigKey[] = [
    'autoOntologyConfig',
    'dataArtsConfig',
    'semanticaConfig',
    'llmPromptConfig',
  ];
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
    case 'llm-prompt':
      return {
        connectorId: 'llm-prompt',
        config: config as StoredLlmPromptConfig,
      };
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

    case 'llm-prompt': {
      if (hasAnyOtherConfig(req, 'llmPromptConfig')) {
        throw new PlatformConfigValidationError(
          'Only llmPromptConfig is allowed when connectorId is llm-prompt.',
        );
      }
      if (!req.llmPromptConfig) {
        throw new PlatformConfigValidationError('llmPromptConfig is required.');
      }
      return {
        connectorId: 'llm-prompt',
        config: {
          provider: resolveLlmProvider(req.llmPromptConfig.provider),
          baseUrl: requireSafeHttpUrl(
            req.llmPromptConfig.baseUrl,
            'llmPromptConfig.baseUrl',
          ),
          model: requireNonEmpty(
            req.llmPromptConfig.model,
            'llmPromptConfig.model',
          ),
          apiKey: (req.llmPromptConfig.apiKey ?? '').trim(),
          temperature: resolveTemperature(
            req.llmPromptConfig.temperature,
            DEFAULT_LLM_PROMPT_TEMPERATURE,
          ),
          timeoutSeconds: resolveTimeoutSeconds(
            req.llmPromptConfig.timeoutSeconds,
            DEFAULT_LLM_PROMPT_TIMEOUT_SECONDS,
          ),
          systemPrompt: (req.llmPromptConfig.systemPrompt ?? '').trim(),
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

    case 'llm-prompt': {
      if (hasAnyOtherConfig(req, 'llmPromptConfig')) {
        throw new PlatformConfigValidationError(
          'Only llmPromptConfig is allowed for an llm-prompt platform.',
        );
      }
      const existing =
        current.connectorId === 'llm-prompt' ? current.config : undefined;
      const patch = req.llmPromptConfig;
      return {
        connectorId: 'llm-prompt',
        config: {
          provider: resolveLlmProvider(
            patch?.provider,
            existing?.provider ?? LlmProvider['openai-compatible'],
          ),
          baseUrl:
            patch?.baseUrl !== undefined || !existing
              ? requireSafeHttpUrl(patch?.baseUrl, 'llmPromptConfig.baseUrl')
              : existing.baseUrl,
          model:
            patch?.model !== undefined || !existing
              ? requireNonEmpty(patch?.model, 'llmPromptConfig.model')
              : existing.model,
          apiKey: resolveUpdatedSecret(
            existing?.apiKey ?? '',
            patch?.apiKey,
            patch?.clearApiKey,
          ),
          temperature: resolveTemperature(
            patch?.temperature,
            existing?.temperature ?? DEFAULT_LLM_PROMPT_TEMPERATURE,
          ),
          timeoutSeconds: resolveTimeoutSeconds(
            patch?.timeoutSeconds,
            existing?.timeoutSeconds ?? DEFAULT_LLM_PROMPT_TIMEOUT_SECONDS,
          ),
          systemPrompt:
            patch?.systemPrompt !== undefined
              ? patch.systemPrompt.trim()
              : (existing?.systemPrompt ?? ''),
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
    llmPromptConfig: req.llmPromptConfig,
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
      created.connectorId === 'llm-prompt' &&
      existing.connectorId === 'llm-prompt' &&
      !created.config.apiKey &&
      isSameHttpOrigin(created.config.baseUrl, existing.config.baseUrl)
    ) {
      created.config.apiKey = existing.config.apiKey;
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
    | 'llmPromptConfig'
  >,
): string {
  switch (platform.connectorId) {
    case 'autoontology':
      return platform.autoOntologyConfig?.baseUrl ?? '';
    case 'dataarts':
      return platform.dataArtsConfig?.endpoint ?? '';
    case 'semantica':
      return platform.semanticaConfig?.baseUrl ?? '';
    case 'llm-prompt': {
      const model = platform.llmPromptConfig?.model ?? '';
      const baseUrl = platform.llmPromptConfig?.baseUrl ?? '';
      return model && baseUrl ? `${model} (${baseUrl})` : model || baseUrl;
    }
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

    case 'llm-prompt':
      return {
        id: platform.id,
        name: platform.name,
        description: platform.description,
        connectorId: 'llm-prompt',
        llmPromptConfig: {
          provider: platform.config.provider,
          baseUrl: platform.config.baseUrl,
          model: platform.config.model,
          apiKeyConfigured: platform.config.apiKey.length > 0,
          apiKeyMasked: maskSecret(platform.config.apiKey),
          temperature: platform.config.temperature,
          timeoutSeconds: platform.config.timeoutSeconds,
          systemPrompt: platform.config.systemPrompt,
        },
      };
  }
}
