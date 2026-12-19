import type { FastifyReply, FastifyRequest } from 'fastify';

export interface FileDownloadPayload {
  fileName: string;
  mimeType: string;
  content: Buffer;
}

export function sendFileDownload(
  reply: FastifyReply,
  file: FileDownloadPayload,
) {
  return reply
    .code(200)
    .header('Content-Type', file.mimeType)
    .header('Content-Length', String(file.content.byteLength))
    .header('X-Content-Type-Options', 'nosniff')
    .header('Content-Disposition', buildContentDisposition(file.fileName))
    .send(file.content);
}

export const paginationQuerystringSchema = {
  type: 'object',
  properties: {
    limit: { type: 'integer', minimum: 1, maximum: 200, default: 50 },
    offset: { type: 'integer', minimum: 0, default: 0 },
  },
} as const;

export function buildContentDisposition(fileName: string): string {
  const asciiFallback =
    fileName
      .replace(/[^\x20-\x7E]+/g, '_')
      .replace(/["\\;]/g, '_')
      .trim() || 'download';
  const utf8Name = encodeURIComponent(fileName);
  return `attachment; filename="${asciiFallback}"; filename*=UTF-8''${utf8Name}`;
}

export function resolveServerOrigin(request: FastifyRequest): string {
  const configured = process.env.OE_SERVER_URL?.trim();
  if (configured) {
    return configured.replace(/\/+$/, '');
  }
  const rawProto =
    typeof request.headers['x-forwarded-proto'] === 'string'
      ? request.headers['x-forwarded-proto'].split(',')[0]?.trim().toLowerCase()
      : 'http';
  const proto = rawProto === 'https' ? 'https' : 'http';
  const fallbackPort = process.env.PORT?.trim() || '15052';
  const rawHost =
    typeof request.headers.host === 'string' ? request.headers.host.trim() : '';
  const safeHost = /^[A-Za-z0-9._:[\]-]+$/.test(rawHost)
    ? rawHost
    : `127.0.0.1:${fallbackPort}`;

  // Rewrite Vite dev proxy origin (15051) to the Fastify backend port for server-to-server callbacks.
  if (safeHost.endsWith(':15051')) {
    return `${proto}://127.0.0.1:${fallbackPort}`;
  }
  return `${proto}://${safeHost}`;
}
