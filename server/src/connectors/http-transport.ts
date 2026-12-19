import { safeOutboundFetch } from '../shared/url-guard.js';
import type { ConnectorProbeResult } from './sdk.js';

export interface HttpProbeConfig {
  baseUrl: string;
  apiKey: string;
  customHeaders: Record<string, string>;
}

export async function probeHttpEndpoint(
  config: HttpProbeConfig,
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<ConnectorProbeResult> {
  const baseUrl = config.baseUrl.replace(/\/+$/, '');
  const targetUrl = `${baseUrl}/health`;
  const started = Date.now();

  try {
    const response = await safeOutboundFetch(
      targetUrl,
      {
        method: 'GET',
        signal: AbortSignal.timeout(10_000),
        headers: {
          ...config.customHeaders,
          Accept: 'application/json',
          ...(config.apiKey ? { Authorization: `Bearer ${config.apiKey}` } : {}),
        },
      },
      fetchImpl,
    );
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
          : 'Failed to reach connector endpoint.',
    };
  }
}
