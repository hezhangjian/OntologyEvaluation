export interface ApiClientConfig {
  baseUrl?: string;
  fetch?: typeof globalThis.fetch;
  headers?: HeadersInit;
}

export class ApiError extends Error {
  readonly status: number;
  readonly data: unknown;

  constructor(status: number, message: string, data?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}

let currentConfig: Required<Pick<ApiClientConfig, 'baseUrl'>> &
  Omit<ApiClientConfig, 'baseUrl'> = {
  baseUrl: '',
};

export function configureApiClient(config: ApiClientConfig): void {
  currentConfig = {
    ...currentConfig,
    ...config,
    baseUrl: (config.baseUrl ?? currentConfig.baseUrl).replace(/\/+$/, ''),
  };
}

function resolveUrl(url: string): string {
  if (/^https?:\/\//i.test(url) || !currentConfig.baseUrl) {
    return url;
  }
  const normalizedPath = url.startsWith('/') ? url : `/${url}`;
  return `${currentConfig.baseUrl}${normalizedPath}`;
}

export async function apiFetch<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const headers = new Headers(currentConfig.headers);
  if (options.headers) {
    new Headers(options.headers).forEach((value, key) => {
      headers.set(key, value);
    });
  }

  const fetchImpl = currentConfig.fetch ?? globalThis.fetch;
  const response = await fetchImpl(resolveUrl(url), {
    ...options,
    headers,
  });

  const contentType = (
    response.headers.get('content-type') ?? ''
  ).toLowerCase();

  if (
    response.ok &&
    ![204, 205, 304].includes(response.status) &&
    contentType &&
    !contentType.includes('json') &&
    !contentType.startsWith('text/')
  ) {
    return (await response.blob()) as T;
  }

  const text = [204, 205, 304].includes(response.status)
    ? ''
    : await response.text();

  let data: unknown = text || undefined;
  if (text && contentType.includes('json')) {
    try {
      data = JSON.parse(text);
    } catch {
      if (response.ok) {
        throw new ApiError(
          response.status,
          `API response contained invalid JSON (status ${response.status})`,
          text,
        );
      }
      data = text;
    }
  }

  if (!response.ok) {
    throw new ApiError(
      response.status,
      `API request failed with status ${response.status}`,
      data,
    );
  }

  return data as T;
}
