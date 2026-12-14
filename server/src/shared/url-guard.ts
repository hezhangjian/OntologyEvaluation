import { ValidationError } from './errors.js';

const BLOCKED_METADATA_HOSTS = new Set([
  '169.254.169.254',
  '169.254.170.2',
  'metadata.google.internal',
  'metadata.goog',
  '100.100.100.200',
]);

function isBlockedMetadataHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!lower) {
    return true;
  }
  if (BLOCKED_METADATA_HOSTS.has(lower)) {
    return true;
  }
  // Block IPv4 link-local (169.254.0.0/16) and AWS IMDSv2 IPv6 (fd00:ec2::254).
  if (/^169\.254\.\d+\.\d+$/.test(lower)) {
    return true;
  }
  if (lower === 'fd00:ec2::254') {
    return true;
  }
  return false;
}

export function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function isSameHttpOrigin(urlA: string, urlB: string): boolean {
  try {
    const parsedA = new URL(urlA);
    const parsedB = new URL(urlB);
    return (
      (parsedA.protocol === 'http:' || parsedA.protocol === 'https:') &&
      parsedA.origin === parsedB.origin
    );
  } catch {
    return false;
  }
}

export function assertSafeOutboundUrl(rawUrl: string, fieldName = 'url'): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new ValidationError(
      `${fieldName} must be a valid HTTP or HTTPS URL.`,
    );
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new ValidationError(`${fieldName} must use http:// or https://.`);
  }
  if (isBlockedMetadataHost(parsed.hostname)) {
    throw new ValidationError(
      `${fieldName} targets a blocked metadata endpoint.`,
    );
  }
  return parsed;
}

export async function safeOutboundFetch(
  url: string,
  init: RequestInit = {},
  fetchImpl: typeof globalThis.fetch = globalThis.fetch,
): Promise<Response> {
  const initialUrl = assertSafeOutboundUrl(url);
  const response = await fetchImpl(initialUrl.toString(), {
    ...init,
    redirect: 'manual',
  });

  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get('location');
    if (!location) {
      return response;
    }
    const nextUrl = assertSafeOutboundUrl(
      new URL(location, initialUrl).toString(),
    );
    const nextHeaders = new Headers(init.headers);
    if (nextUrl.origin !== initialUrl.origin) {
      nextHeaders.delete('authorization');
      nextHeaders.delete('x-api-key');
      nextHeaders.delete('x-goog-api-key');
    }
    return fetchImpl(nextUrl.toString(), {
      ...init,
      headers: nextHeaders,
      redirect: 'manual',
    });
  }

  return response;
}
