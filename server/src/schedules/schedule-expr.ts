import type {
  ScheduleMisfirePolicy,
  ScheduleOverlapPolicy,
  ScheduleType,
} from '@ontology-evaluation/api/types';
import { Cron } from 'croner';
import { ScheduleValidationError } from './errors.js';

export const MIN_INTERVAL_SECONDS = 300;
export const MAX_INTERVAL_SECONDS = 2_592_000;
export const DEFAULT_TIMEZONE = 'UTC';
export const DEFAULT_OVERLAP_POLICY: ScheduleOverlapPolicy = 'skip';
export const DEFAULT_MISFIRE_POLICY: ScheduleMisfirePolicy = 'skip';
export const MISFIRE_GRACE_MS = 60_000;
export const MAX_TASK_NAME_LENGTH = 32;

export interface NormalizedScheduleSpec {
  scheduleType: ScheduleType;
  scheduledAt: string | null;
  intervalSeconds: number | null;
  cronExpr: string | null;
  timezone: string;
  expiresAt: string | null;
}

export interface ScheduleSpecInput {
  scheduleType: ScheduleType;
  scheduledAt?: string | null;
  intervalSeconds?: number | null;
  cronExpr?: string | null;
  timezone?: string | null;
  expiresAt?: string | null;
}

export function validateTimezone(raw?: string | null): string {
  const timezone = (raw ?? '').trim() || DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone });
  } catch {
    throw new ScheduleValidationError(
      `Field 'timezone' is not a valid IANA timezone: '${timezone}'.`,
    );
  }
  return timezone;
}

export function parseIsoTimestamp(raw: string, fieldName: string): string {
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new ScheduleValidationError(`Field '${fieldName}' must not be empty.`);
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    throw new ScheduleValidationError(
      `Field '${fieldName}' must be a valid ISO-8601 timestamp.`,
    );
  }
  return new Date(ms).toISOString();
}

export function validateCronExpr(raw: string, timezone: string): string {
  const expr = raw.trim().replace(/\s+/g, ' ');
  const parts = expr.split(' ');
  if (parts.length !== 5) {
    throw new ScheduleValidationError(
      "Field 'cronExpr' must be a standard 5-field cron expression (minute hour day-of-month month day-of-week).",
    );
  }
  try {
    const job = new Cron(expr, { timezone, paused: true });
    job.stop();
  } catch (error) {
    const detail =
      error instanceof Error ? error.message : 'Invalid cron syntax.';
    throw new ScheduleValidationError(
      `Field 'cronExpr' is invalid: ${detail}`,
    );
  }
  return expr;
}

export function validateAndNormalizeScheduleSpec(
  input: ScheduleSpecInput,
  options: { now?: Date; requireFutureOnce?: boolean } = {},
): NormalizedScheduleSpec {
  const now = options.now ?? new Date();
  const timezone = validateTimezone(input.timezone);
  const expiresAt =
    input.expiresAt !== undefined &&
    input.expiresAt !== null &&
    input.expiresAt.trim() !== ''
      ? parseIsoTimestamp(input.expiresAt, 'expiresAt')
      : null;

  if (input.scheduleType === 'once') {
    if (!input.scheduledAt) {
      throw new ScheduleValidationError(
        "Field 'scheduledAt' is required when scheduleType is 'once'.",
      );
    }
    const scheduledAt = parseIsoTimestamp(input.scheduledAt, 'scheduledAt');
    if (
      options.requireFutureOnce &&
      Date.parse(scheduledAt) <= now.getTime()
    ) {
      throw new ScheduleValidationError(
        "Field 'scheduledAt' must be in the future for an enabled one-time schedule.",
      );
    }
    if (expiresAt && Date.parse(scheduledAt) > Date.parse(expiresAt)) {
      throw new ScheduleValidationError(
        "Field 'scheduledAt' cannot be later than 'expiresAt'.",
      );
    }
    return {
      scheduleType: 'once',
      scheduledAt,
      intervalSeconds: null,
      cronExpr: null,
      timezone,
      expiresAt,
    };
  }

  if (input.scheduleType === 'interval') {
    const seconds = input.intervalSeconds;
    if (
      seconds === undefined ||
      seconds === null ||
      !Number.isInteger(seconds) ||
      seconds < MIN_INTERVAL_SECONDS ||
      seconds > MAX_INTERVAL_SECONDS
    ) {
      throw new ScheduleValidationError(
        `Field 'intervalSeconds' must be an integer between ${MIN_INTERVAL_SECONDS} and ${MAX_INTERVAL_SECONDS}.`,
      );
    }
    return {
      scheduleType: 'interval',
      scheduledAt: null,
      intervalSeconds: seconds,
      cronExpr: null,
      timezone,
      expiresAt,
    };
  }

  if (input.scheduleType === 'cron') {
    if (!input.cronExpr) {
      throw new ScheduleValidationError(
        "Field 'cronExpr' is required when scheduleType is 'cron'.",
      );
    }
    const cronExpr = validateCronExpr(input.cronExpr, timezone);
    return {
      scheduleType: 'cron',
      scheduledAt: null,
      intervalSeconds: null,
      cronExpr,
      timezone,
      expiresAt,
    };
  }

  throw new ScheduleValidationError(
    `Unsupported scheduleType '${String(input.scheduleType)}'.`,
  );
}

export function computeNextRunAt(
  spec: NormalizedScheduleSpec,
  fromDate: Date,
): string | null {
  const expiresAtMs = spec.expiresAt ? Date.parse(spec.expiresAt) : null;
  if (expiresAtMs !== null && expiresAtMs <= fromDate.getTime()) {
    return null;
  }

  if (spec.scheduleType === 'once') {
    if (!spec.scheduledAt) {
      return null;
    }
    const scheduledMs = Date.parse(spec.scheduledAt);
    if (scheduledMs <= fromDate.getTime()) {
      return null;
    }
    if (expiresAtMs !== null && scheduledMs > expiresAtMs) {
      return null;
    }
    return spec.scheduledAt;
  }

  if (spec.scheduleType === 'interval') {
    if (!spec.intervalSeconds) {
      return null;
    }
    const nextMs = fromDate.getTime() + spec.intervalSeconds * 1000;
    if (expiresAtMs !== null && nextMs > expiresAtMs) {
      return null;
    }
    return new Date(nextMs).toISOString();
  }

  if (spec.scheduleType === 'cron' && spec.cronExpr) {
    const job = new Cron(spec.cronExpr, {
      timezone: spec.timezone,
      paused: true,
    });
    try {
      let next = job.nextRun(fromDate);
      if (next && next.getTime() <= fromDate.getTime()) {
        next = job.nextRun(new Date(fromDate.getTime() + 1000));
      }
      if (!next) {
        return null;
      }
      if (expiresAtMs !== null && next.getTime() > expiresAtMs) {
        return null;
      }
      return next.toISOString();
    } finally {
      job.stop();
    }
  }

  return null;
}

export function previewNextRuns(
  spec: NormalizedScheduleSpec,
  fromDate: Date,
  count = 5,
): string[] {
  const safeCount = Math.max(1, Math.min(20, Math.floor(count)));
  const results: string[] = [];
  let cursor = fromDate;

  for (let i = 0; i < safeCount; i += 1) {
    const nextIso = computeNextRunAt(spec, cursor);
    if (!nextIso) {
      break;
    }
    results.push(nextIso);
    if (spec.scheduleType === 'once') {
      break;
    }
    cursor = new Date(Date.parse(nextIso));
  }

  return results;
}

export function buildScheduledTaskName(
  scheduleName: string,
  runNumber: number,
): string {
  const suffix = ` #${runNumber}`;
  const trimmed = scheduleName.trim() || 'Scheduled';
  const maxPrefixLength = Math.max(1, MAX_TASK_NAME_LENGTH - suffix.length);
  const clipped = trimmed.slice(0, maxPrefixLength).trimEnd();
  return `${clipped}${suffix}`.slice(0, MAX_TASK_NAME_LENGTH);
}
