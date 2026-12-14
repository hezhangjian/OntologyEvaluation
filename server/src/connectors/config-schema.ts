import type { SecretFieldState } from '@ontology-evaluation/api/types';
import type { ConnectorConfigFieldDefinition } from './sdk.js';

export class ConnectorConfigValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConnectorConfigValidationError';
  }
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function maskSecretValue(value: string): string {
  const trimmed = value.trim();
  if (!trimmed) {
    return '';
  }
  if (trimmed.length <= 8) {
    return '*'.repeat(trimmed.length);
  }
  return `${trimmed.slice(0, 4)}****${trimmed.slice(-4)}`;
}

export interface ResolveConnectorConfigInput {
  readonly fields: readonly ConnectorConfigFieldDefinition[];
  readonly incomingConfig?: Readonly<Record<string, string>>;
  readonly existingConfig?: Readonly<Record<string, string>>;
  readonly clearSecrets?: readonly string[];
}

export function resolveConnectorConfig(
  input: ResolveConnectorConfigInput,
): Record<string, string> {
  const { fields, incomingConfig, existingConfig, clearSecrets } = input;
  const fieldByKey = new Map(fields.map((field) => [field.key, field]));

  if (incomingConfig) {
    for (const key of Object.keys(incomingConfig)) {
      if (!fieldByKey.has(key)) {
        throw new ConnectorConfigValidationError(
          `Unknown configuration field '${key}'.`,
        );
      }
    }
  }

  const clearSecretSet = new Set<string>();
  if (clearSecrets) {
    for (const key of clearSecrets) {
      const field = fieldByKey.get(key);
      if (!field || field.type !== 'secret') {
        throw new ConnectorConfigValidationError(
          `Unknown secret field '${key}'.`,
        );
      }
      clearSecretSet.add(key);
    }
  }

  const resolved: Record<string, string> = {};

  for (const field of fields) {
    if (field.type === 'secret') {
      const incoming = incomingConfig?.[field.key]?.trim() ?? '';
      let nextSecret = existingConfig?.[field.key] ?? '';
      if (clearSecretSet.has(field.key)) {
        nextSecret = '';
      } else if (incoming.length > 0) {
        nextSecret = incoming;
      }

      if (field.required && nextSecret.length === 0) {
        throw new ConnectorConfigValidationError(`${field.label} is required.`);
      }

      resolved[field.key] = nextSecret;
      continue;
    }

    const hasIncoming =
      incomingConfig !== undefined &&
      Object.prototype.hasOwnProperty.call(incomingConfig, field.key);
    const rawValue = hasIncoming
      ? incomingConfig[field.key]
      : existingConfig?.[field.key];
    const nextValue = (rawValue ?? '').trim();

    if (field.required && nextValue.length === 0) {
      throw new ConnectorConfigValidationError(`${field.label} is required.`);
    }

    if (
      nextValue.length > 0 &&
      field.type === 'url' &&
      !isValidHttpUrl(nextValue)
    ) {
      throw new ConnectorConfigValidationError(
        `${field.label} must be a valid HTTP or HTTPS URL.`,
      );
    }

    resolved[field.key] = nextValue;
  }

  return resolved;
}

export function toPublicPlatformConfig(
  fields: readonly ConnectorConfigFieldDefinition[],
  storedConfig?: Readonly<Record<string, string>>,
): {
  config: Record<string, string>;
  secretState: Record<string, SecretFieldState>;
} {
  const config: Record<string, string> = {};
  const secretState: Record<string, SecretFieldState> = {};

  for (const field of fields) {
    const raw = storedConfig?.[field.key] ?? '';
    if (field.type === 'secret') {
      secretState[field.key] = {
        configured: raw.length > 0,
        masked: maskSecretValue(raw),
      };
    } else {
      config[field.key] = raw;
    }
  }

  return { config, secretState };
}
