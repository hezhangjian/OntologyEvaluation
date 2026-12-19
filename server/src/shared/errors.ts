import { randomBytes } from 'node:crypto';
import type { FastifyReply } from 'fastify';

export class AppHttpError extends Error {
  readonly statusCode: number;

  constructor(statusCode: number, message: string) {
    super(message);
    this.name = 'AppHttpError';
    this.statusCode = statusCode;
  }
}

export class ValidationError extends AppHttpError {
  constructor(message: string) {
    super(400, message);
    this.name = 'ValidationError';
  }
}

export class NotFoundError extends AppHttpError {
  constructor(message = 'Resource not found.') {
    super(404, message);
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends AppHttpError {
  constructor(message: string) {
    super(409, message);
    this.name = 'ConflictError';
  }
}

export class UpstreamError extends AppHttpError {
  constructor(message: string) {
    super(502, message);
    this.name = 'UpstreamError';
  }
}

export function generateId(prefix: string): string {
  return `${prefix}_${randomBytes(6).toString('hex')}`;
}

export function nowIso(): string {
  return new Date().toISOString();
}

let lastSortableTimestampMs = 0;
let sortableSequence = 0;

export function generateSortableId(prefix: string): string {
  const nowMs = Date.now();
  if (nowMs <= lastSortableTimestampMs) {
    if (sortableSequence >= 0xffff) {
      lastSortableTimestampMs += 1;
      sortableSequence = 0;
    } else {
      sortableSequence += 1;
    }
  } else {
    lastSortableTimestampMs = nowMs;
    sortableSequence = 0;
  }
  const timeHex = lastSortableTimestampMs
    .toString(16)
    .padStart(12, '0')
    .slice(-12);
  const seqHex = sortableSequence.toString(16).padStart(4, '0');
  const randHex = randomBytes(2).toString('hex');
  return `${prefix}_${timeHex}${seqHex}${randHex}`;
}

function hasFastifyErrorCode(
  error: unknown,
  matcher: (code: string) => boolean,
): error is Error & { code: string } {
  return (
    error instanceof Error &&
    'code' in error &&
    typeof error.code === 'string' &&
    matcher(error.code)
  );
}

export function handleRouteError(error: unknown, reply: FastifyReply) {
  if (error instanceof AppHttpError) {
    return reply.code(error.statusCode).send({ message: error.message });
  }
  if (
    hasFastifyErrorCode(error, (code) =>
      code.startsWith('FST_REQ_FILE_TOO_LARGE'),
    )
  ) {
    return reply
      .code(400)
      .send({ message: 'Uploaded file exceeds maximum allowed size.' });
  }
  if (
    hasFastifyErrorCode(
      error,
      (code) =>
        code.startsWith('FST_FILES_LIMIT') ||
        code.startsWith('FST_PARTS_LIMIT') ||
        code.startsWith('FST_FIELDS_LIMIT') ||
        code.startsWith('FST_INVALID_MULTIPART_CONTENT_TYPE'),
    )
  ) {
    return reply.code(400).send({ message: error.message });
  }
  throw error;
}
