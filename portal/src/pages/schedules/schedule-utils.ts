import { ApiError } from "@ontology-evaluation/api/client";
import type { Schedule, ScheduleType } from "@ontology-evaluation/api/types";
import type { TFunction } from "i18next";

export type ScheduleVisualMode = "daily" | "weekly" | "interval" | "once" | "cron";

export type IntervalUnit = "minutes" | "hours" | "days";

export type WeekdayNumber = 0 | 1 | 2 | 3 | 4 | 5 | 6;

export interface ParsedScheduleVisual {
  mode: ScheduleVisualMode;
  timeOfDay: string;
  weekdays: WeekdayNumber[];
  intervalValue: number;
  intervalUnit: IntervalUnit;
  onceLocal: string;
  cronExpr: string;
  timezone: string;
}

const BASE_TIMEZONES = [
  "Asia/Shanghai",
  "UTC",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Europe/London",
  "Europe/Berlin",
  "America/New_York",
  "America/Los_Angeles",
] as const;

export function detectLocalTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function getTimezoneChoices(current?: string): string[] {
  const list: string[] = [];
  const local = detectLocalTimezone();
  for (const tz of [local, current, ...BASE_TIMEZONES]) {
    if (tz && !list.includes(tz)) {
      list.push(tz);
    }
  }
  return list;
}

export function extractScheduleApiError(
  error: unknown,
  fallback: string,
): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function pad2(value: number): string {
  return String(value).padStart(2, "0");
}

export function toDateTimeLocalValue(iso?: string): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(
    date.getDate(),
  )}T${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function fromDateTimeLocalValue(localValue: string): string | null {
  if (!localValue.trim()) return null;
  const date = new Date(localValue);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}

export function buildDefaultOnceLocalValue(now = new Date()): string {
  const target = new Date(now.getTime() + 60 * 60 * 1000);
  target.setSeconds(0, 0);
  return toDateTimeLocalValue(target.toISOString());
}

export function buildDailyCron(timeOfDay: string): string {
  const [hourStr = "02", minuteStr = "00"] = timeOfDay.split(":");
  const hour = Math.max(0, Math.min(23, Number.parseInt(hourStr, 10) || 0));
  const minute = Math.max(0, Math.min(59, Number.parseInt(minuteStr, 10) || 0));
  return `${minute} ${hour} * * *`;
}

export function buildWeeklyCron(
  timeOfDay: string,
  weekdays: readonly number[],
): string {
  const [hourStr = "02", minuteStr = "00"] = timeOfDay.split(":");
  const hour = Math.max(0, Math.min(23, Number.parseInt(hourStr, 10) || 0));
  const minute = Math.max(0, Math.min(59, Number.parseInt(minuteStr, 10) || 0));
  const uniqueDays = Array.from(
    new Set(weekdays.filter((d) => Number.isInteger(d) && d >= 0 && d <= 6)),
  ).sort((a, b) => a - b);
  const daysField = uniqueDays.length > 0 ? uniqueDays.join(",") : "1";
  return `${minute} ${hour} * * ${daysField}`;
}

export function intervalToSeconds(value: number, unit: IntervalUnit): number {
  const rounded = Math.round(value);
  if (unit === "days") return rounded * 86_400;
  if (unit === "hours") return rounded * 3_600;
  return rounded * 60;
}

export function secondsToIntervalParts(seconds: number): {
  value: number;
  unit: IntervalUnit;
} {
  if (seconds >= 86_400 && seconds % 86_400 === 0) {
    return { value: seconds / 86_400, unit: "days" };
  }
  if (seconds >= 3_600 && seconds % 3_600 === 0) {
    return { value: seconds / 3_600, unit: "hours" };
  }
  return { value: Math.max(5, Math.round(seconds / 60)), unit: "minutes" };
}

export function parseSimpleCron(
  expr: string,
):
  | { kind: "daily"; timeOfDay: string }
  | { kind: "weekly"; timeOfDay: string; weekdays: WeekdayNumber[] }
  | null {
  const parts = expr.trim().replace(/\s+/g, " ").split(" ");
  if (parts.length !== 5) return null;
  const [minPart, hourPart, domPart, monthPart, dowPart] = parts;
  if (domPart !== "*" || monthPart !== "*") return null;
  if (!/^\d{1,2}$/.test(minPart) || !/^\d{1,2}$/.test(hourPart)) return null;

  const minute = Number.parseInt(minPart, 10);
  const hour = Number.parseInt(hourPart, 10);
  if (minute < 0 || minute > 59 || hour < 0 || hour > 23) return null;

  const timeOfDay = `${pad2(hour)}:${pad2(minute)}`;
  if (dowPart === "*") {
    return { kind: "daily", timeOfDay };
  }

  if (/^[0-7](,[0-7])*$/.test(dowPart)) {
    const weekdays = Array.from(
      new Set(
        dowPart
          .split(",")
          .map((token) => Number.parseInt(token, 10))
          .map((d) => (d === 7 ? 0 : d) as WeekdayNumber),
      ),
    ).sort((a, b) => a - b);
    if (weekdays.length > 0 && weekdays.length < 7) {
      return { kind: "weekly", timeOfDay, weekdays };
    }
    if (weekdays.length === 7) {
      return { kind: "daily", timeOfDay };
    }
  }

  return null;
}

export function parseScheduleToVisual(schedule: Schedule): ParsedScheduleVisual {
  const timezone = schedule.timezone || detectLocalTimezone();
  const base: ParsedScheduleVisual = {
    mode: "daily",
    timeOfDay: "02:00",
    weekdays: [1, 3, 5],
    intervalValue: 6,
    intervalUnit: "hours",
    onceLocal: buildDefaultOnceLocalValue(),
    cronExpr: "0 2 * * *",
    timezone,
  };

  if (schedule.scheduleType === "once") {
    return {
      ...base,
      mode: "once",
      onceLocal: toDateTimeLocalValue(schedule.scheduledAt) || base.onceLocal,
    };
  }

  if (schedule.scheduleType === "interval") {
    const parts = secondsToIntervalParts(schedule.intervalSeconds ?? 21_600);
    return {
      ...base,
      mode: "interval",
      intervalValue: parts.value,
      intervalUnit: parts.unit,
    };
  }

  const expr = schedule.cronExpr ?? "0 2 * * *";
  const parsed = parseSimpleCron(expr);
  if (parsed?.kind === "daily") {
    return {
      ...base,
      mode: "daily",
      timeOfDay: parsed.timeOfDay,
      cronExpr: expr,
    };
  }
  if (parsed?.kind === "weekly") {
    return {
      ...base,
      mode: "weekly",
      timeOfDay: parsed.timeOfDay,
      weekdays: parsed.weekdays,
      cronExpr: expr,
    };
  }

  return {
    ...base,
    mode: "cron",
    cronExpr: expr,
  };
}

export function visualToSchedulePayload(visual: {
  mode: ScheduleVisualMode;
  timeOfDay: string;
  weekdays: readonly number[];
  intervalValue: number;
  intervalUnit: IntervalUnit;
  onceLocal: string;
  cronExpr: string;
  timezone: string;
}): {
  scheduleType: ScheduleType;
  scheduledAt?: string;
  intervalSeconds?: number;
  cronExpr?: string;
  timezone: string;
} {
  if (visual.mode === "once") {
    const iso = fromDateTimeLocalValue(visual.onceLocal);
    return {
      scheduleType: "once",
      scheduledAt: iso ?? undefined,
      timezone: visual.timezone,
    };
  }

  if (visual.mode === "interval") {
    return {
      scheduleType: "interval",
      intervalSeconds: intervalToSeconds(
        visual.intervalValue,
        visual.intervalUnit,
      ),
      timezone: visual.timezone,
    };
  }

  if (visual.mode === "daily") {
    return {
      scheduleType: "cron",
      cronExpr: buildDailyCron(visual.timeOfDay),
      timezone: visual.timezone,
    };
  }

  if (visual.mode === "weekly") {
    return {
      scheduleType: "cron",
      cronExpr: buildWeeklyCron(visual.timeOfDay, visual.weekdays),
      timezone: visual.timezone,
    };
  }

  return {
    scheduleType: "cron",
    cronExpr: visual.cronExpr.trim(),
    timezone: visual.timezone,
  };
}

export function formatTimestampInTimezone(
  iso: string | undefined,
  locale: string,
  timeZone?: string,
): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale, {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return iso;
  }
}

export function formatScheduleRuleSummary(
  schedule: Schedule,
  t: TFunction,
  locale: string,
): string {
  if (schedule.scheduleType === "once") {
    return t("schedules.ruleSummary.once", {
      time: formatTimestampInTimezone(
        schedule.scheduledAt,
        locale,
        schedule.timezone,
      ),
    });
  }

  if (schedule.scheduleType === "interval" && schedule.intervalSeconds) {
    const { value, unit } = secondsToIntervalParts(schedule.intervalSeconds);
    if (unit === "days") {
      return t("schedules.ruleSummary.intervalDays", { count: value });
    }
    if (unit === "hours") {
      return t("schedules.ruleSummary.intervalHours", { count: value });
    }
    return t("schedules.ruleSummary.intervalMinutes", { count: value });
  }

  if (schedule.cronExpr) {
    const parsed = parseSimpleCron(schedule.cronExpr);
    if (parsed?.kind === "daily") {
      return t("schedules.ruleSummary.daily", { time: parsed.timeOfDay });
    }
    if (parsed?.kind === "weekly") {
      const separator = locale.startsWith("zh") ? "、" : ", ";
      const days = parsed.weekdays
        .map((d) => t(`schedules.weekdays.${d}`))
        .join(separator);
      return t("schedules.ruleSummary.weekly", {
        days,
        time: parsed.timeOfDay,
      });
    }
    return t("schedules.ruleSummary.cron", { expr: schedule.cronExpr });
  }

  return "";
}
