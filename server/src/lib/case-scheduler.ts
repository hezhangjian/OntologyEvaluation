import { CaseError, getCaseDb, runCaseEvaluation } from "./cases";
import type { CaseSchedule } from "../shared/case-types";

const DAY_MS = 24 * 60 * 60 * 1000;

type ScheduleRow = Omit<CaseSchedule, "enabled"> & { enabled: number };

function requireCase(caseId: string): void {
  if (!getCaseDb().prepare("SELECT id FROM modeling_cases WHERE id = ?").get(caseId)) {
    throw new CaseError("建模案例不存在", 404);
  }
}

export function getCaseSchedule(caseId: string): CaseSchedule {
  requireCase(caseId);
  const row = getCaseDb().prepare("SELECT * FROM case_schedules WHERE case_id = ?").get(caseId) as ScheduleRow | undefined;
  return row ? { ...row, enabled: Boolean(row.enabled) } : {
    case_id: caseId, enabled: false, cadence: "weekly", next_run_at: null,
    last_run_at: null, last_error: null,
  };
}

function intervalMs(cadence: CaseSchedule["cadence"]): number {
  return cadence === "daily" ? DAY_MS : 7 * DAY_MS;
}

/** Schedules use elapsed 24-hour/7-day intervals; dates on the wire are UTC ISO. */
export function updateCaseSchedule(caseId: string, input: unknown, now = new Date()): CaseSchedule {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new CaseError("请提交有效的定期复评设置");
  const body = input as Record<string, unknown>;
  if (!Object.keys(body).length || Object.keys(body).some((key) => !["enabled", "cadence", "next_run_at"].includes(key))) {
    throw new CaseError("定期复评设置包含未知字段或未提供任何设置");
  }
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new CaseError("enabled 必须是布尔值");
  if (body.cadence !== undefined && body.cadence !== "daily" && body.cadence !== "weekly") {
    throw new CaseError("复评频率只能是每天或每周");
  }
  if (body.next_run_at !== undefined && body.next_run_at !== null && typeof body.next_run_at !== "string") {
    throw new CaseError("下次复评时间格式无效");
  }
  const db = getCaseDb();
  return db.transaction(() => {
    const previous = getCaseSchedule(caseId);
    const enabled = typeof body.enabled === "boolean" ? body.enabled : previous.enabled;
    const cadence = body.cadence === "daily" || body.cadence === "weekly" ? body.cadence : previous.cadence;
    let next: string | null = null;
    if (enabled) {
      if (body.next_run_at !== undefined) {
        if (typeof body.next_run_at !== "string" || !/^\d{4}-\d{2}-\d{2}T.+(?:Z|[+-]\d{2}:\d{2})$/i.test(body.next_run_at)) {
          throw new CaseError("请选择有效的下次复评时间（含时区）");
        }
        const time = Date.parse(body.next_run_at);
        if (!Number.isFinite(time) || time <= now.getTime()) throw new CaseError("下次复评时间必须晚于当前时间");
        next = new Date(time).toISOString();
      } else if (previous.enabled && previous.cadence === cadence && previous.next_run_at) {
        next = previous.next_run_at;
      } else {
        next = new Date(now.getTime() + intervalMs(cadence)).toISOString();
      }
    }
    db.prepare(`INSERT INTO case_schedules (case_id, enabled, cadence, next_run_at, last_run_at, last_error)
      VALUES (?, ?, ?, ?, NULL, NULL)
      ON CONFLICT(case_id) DO UPDATE SET enabled = excluded.enabled, cadence = excluded.cadence,
        next_run_at = excluded.next_run_at, last_error = NULL`).run(caseId, enabled ? 1 : 0, cadence, next);
    return getCaseSchedule(caseId);
  }).immediate();
}

export function recordWorkerHeartbeat(now = new Date()): void {
  getCaseDb().prepare(`INSERT INTO case_worker_state (id, last_seen_at) VALUES ('case-worker', ?)
    ON CONFLICT(id) DO UPDATE SET last_seen_at = excluded.last_seen_at`).run(now.toISOString());
}

export type ScheduleTickResult = {
  created: number;
  skipped: number;
  failed: number;
  runs: Array<{ case_id: string; run_id: string }>;
  errors: Array<{ case_id: string; message: string }>;
};

/**
 * Take a write lock before rechecking each due occurrence. The run snapshot and
 * schedule advancement commit together, so two workers cannot run it twice.
 * An overdue schedule produces one current evaluation, not a historical backlog.
 */
export function runDueSchedules(now = new Date()): ScheduleTickResult {
  const db = getCaseDb();
  const timestamp = now.toISOString();
  recordWorkerHeartbeat(now);
  const due = db.prepare(`SELECT case_id FROM case_schedules
    WHERE enabled = 1 AND next_run_at IS NOT NULL AND next_run_at <= ? ORDER BY next_run_at`).all(timestamp) as Array<{ case_id: string }>;
  const result: ScheduleTickResult = { created: 0, skipped: 0, failed: 0, runs: [], errors: [] };
  for (const { case_id: caseId } of due) {
    try {
      const runId = db.transaction(() => {
        const schedule = db.prepare(`SELECT * FROM case_schedules WHERE case_id = ? AND enabled = 1
          AND next_run_at IS NOT NULL AND next_run_at <= ?`).get(caseId, timestamp) as ScheduleRow | undefined;
        if (!schedule?.next_run_at) return null;
        const scheduledFor = schedule.next_run_at;
        const existing = db.prepare("SELECT id FROM case_runs WHERE case_id = ? AND scheduled_for = ?").get(caseId, scheduledFor) as { id: string } | undefined;
        const run = existing ?? runCaseEvaluation(caseId, "scheduled", scheduledFor);
        db.prepare(`UPDATE case_schedules SET last_run_at = ?, next_run_at = ?, last_error = NULL
          WHERE case_id = ?`).run(timestamp, new Date(now.getTime() + intervalMs(schedule.cadence)).toISOString(), caseId);
        return existing ? null : run.id;
      }).immediate();
      if (runId) {
        result.created += 1;
        result.runs.push({ case_id: caseId, run_id: runId });
      } else result.skipped += 1;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      result.failed += 1;
      result.errors.push({ case_id: caseId, message });
      // Keep the failed occurrence due and visible. A worker restart can retry;
      // no successful run or advanced schedule is recorded for this failure.
      db.prepare("UPDATE case_schedules SET last_error = ? WHERE case_id = ?").run(message.slice(0, 2000), caseId);
    }
  }
  return result;
}
