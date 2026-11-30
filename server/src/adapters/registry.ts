import { LocalManualAdapter } from "./local-manual";
import type { AdapterContext, AdapterFactory, PlatformAdapter } from "./types";

const factories: Record<string, AdapterFactory> = {
  "local-manual": (platformId, ctx) => new LocalManualAdapter(platformId, ctx),
};

export function listAdapterTypes(): string[] {
  return Object.keys(factories);
}

export function createAdapter(
  adapterType: string,
  platformId: string,
  ctx: AdapterContext,
): PlatformAdapter {
  const factory = factories[adapterType];
  if (!factory) {
    throw new Error(`Unknown adapter type: ${adapterType}`);
  }
  return factory(platformId, ctx);
}
