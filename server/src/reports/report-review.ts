import {
  AnswerMatchStatus,
  type QaPairDifficulty,
  type RegradeReportReq,
  type Report,
  type ReportItemComparison,
  type UpdateReportItemReviewReq,
  type UpdateReportReq,
} from '@ontology-evaluation/api/types';
import { eq } from 'drizzle-orm';
import { listAllDatasetQaPairs } from '../datasets/qa-pair-store.js';
import type { AppDatabase } from '../db/index.js';
import { gradeWithActiveJudge } from '../settings/judge-store.js';
import { NotFoundError, nowIso, ValidationError } from '../shared/errors.js';
import {
  classifyAnswerChange,
  computeSummaryMetrics,
  defaultScoreForStatus,
  type GradedQaComparison,
  type ScorableQaCase,
  type SubmittedQaAnswer,
} from '../shared/scorer.js';
import { getReport } from './report-store.js';
import { ensureReportTable, report } from './schema.js';

const VALID_MATCH_STATUSES = new Set<string>(Object.values(AnswerMatchStatus));

export function updateReportMetadata(
  db: AppDatabase,
  reportId: string,
  req: UpdateReportReq,
): Report {
  ensureReportTable(db);
  const existing = getReport(db, reportId);
  const name =
    req.name !== undefined ? req.name.trim() : (existing.name ?? reportId);
  if (!name) {
    throw new ValidationError("Field 'name' must not be empty.");
  }

  const notes =
    req.notes !== undefined
      ? req.notes.slice(0, 4000)
      : (existing.notes ?? '');

  let tags = existing.tags ?? [];
  if (req.tags !== undefined) {
    const seen = new Set<string>();
    tags = [];
    for (const raw of req.tags) {
      const clean = String(raw ?? '').trim().slice(0, 32);
      if (clean && !seen.has(clean)) {
        seen.add(clean);
        tags.push(clean);
        if (tags.length >= 20) {
          break;
        }
      }
    }
  }

  db.update(report)
    .set({
      name,
      notes,
      tags,
      updatedAt: nowIso(),
    })
    .where(eq(report.id, reportId))
    .run();

  return getReport(db, reportId);
}

export function updateReportItemReview(
  db: AppDatabase,
  reportId: string,
  qaPairId: string,
  req: UpdateReportItemReviewReq,
): Report {
  ensureReportTable(db);
  const existing = getReport(db, reportId);
  const items = [...(existing.items ?? [])];
  const targetIdx = items.findIndex(
    (item) => item.qaPairId === qaPairId || String(item.index) === qaPairId,
  );
  if (targetIdx === -1) {
    throw new NotFoundError(
      `QA pair '${qaPairId}' was not found in report '${reportId}'.`,
    );
  }

  const current = items[targetIdx]!;
  let beforeStatus = current.beforeStatus ?? AnswerMatchStatus.wrong;
  let beforeScore = current.beforeScore ?? defaultScoreForStatus(beforeStatus);
  let afterStatus = current.afterStatus ?? AnswerMatchStatus.wrong;
  let afterScore = current.afterScore ?? defaultScoreForStatus(afterStatus);

  if (req.beforeStatus !== undefined) {
    if (!VALID_MATCH_STATUSES.has(req.beforeStatus)) {
      throw new ValidationError(
        "Field 'beforeStatus' must be correct, partial, or wrong.",
      );
    }
    beforeStatus = req.beforeStatus;
    beforeScore =
      req.beforeScore !== undefined
        ? req.beforeScore
        : defaultScoreForStatus(beforeStatus);
  } else if (req.beforeScore !== undefined) {
    beforeScore = req.beforeScore;
  }

  if (req.afterStatus !== undefined) {
    if (!VALID_MATCH_STATUSES.has(req.afterStatus)) {
      throw new ValidationError(
        "Field 'afterStatus' must be correct, partial, or wrong.",
      );
    }
    afterStatus = req.afterStatus;
    afterScore =
      req.afterScore !== undefined
        ? req.afterScore
        : defaultScoreForStatus(afterStatus);
  } else if (req.afterScore !== undefined) {
    afterScore = req.afterScore;
  }

  beforeScore = Number(Math.max(0, Math.min(1, beforeScore)).toFixed(4));
  afterScore = Number(Math.max(0, Math.min(1, afterScore)).toFixed(4));

  const reviewNote =
    req.reviewNote !== undefined
      ? req.reviewNote.trim().slice(0, 2000)
      : (current.reviewNote ?? '');
  const humanReviewed =
    req.humanReviewed !== undefined ? Boolean(req.humanReviewed) : true;
  const now = nowIso();

  const change = classifyAnswerChange(
    beforeStatus,
    beforeScore,
    afterStatus,
    afterScore,
  );

  items[targetIdx] = {
    ...current,
    beforeStatus,
    beforeScore,
    afterStatus,
    afterScore,
    change,
    humanReviewed,
    reviewedAt: now,
    ...(reviewNote ? { reviewNote } : { reviewNote: undefined }),
  };

  const summary = computeSummaryMetrics(
    items as unknown as GradedQaComparison[],
    existing.summary?.judgeMode ?? 'text',
  );

  db.update(report)
    .set({ summary, items, updatedAt: now })
    .where(eq(report.id, reportId))
    .run();

  return getReport(db, reportId);
}

export async function regradeReport(
  db: AppDatabase,
  reportId: string,
  options?: RegradeReportReq,
  fetchImpl?: typeof globalThis.fetch,
): Promise<Report> {
  ensureReportTable(db);
  const existing = getReport(db, reportId);
  const existingItems = existing.items ?? [];
  const onlyFallback = Boolean(options?.onlyFallback);
  const preserveHumanReviewed = options?.preserveHumanReviewed !== false;

  const rubricByQaPairId = new Map<string, string>();
  if (
    existing.datasetId &&
    existing.datasetId !== 'ds_adhoc' &&
    existing.datasetId !== 'ds_imported'
  ) {
    for (const qa of listAllDatasetQaPairs(db, existing.datasetId)) {
      if (qa.id && qa.gradingRubric) {
        rubricByQaPairId.set(qa.id, qa.gradingRubric);
      }
    }
  }

  const targetIndices: number[] = [];
  existingItems.forEach((item, idx) => {
    if (preserveHumanReviewed && item.humanReviewed) {
      return;
    }
    if (onlyFallback && !item.judgeFallback) {
      return;
    }
    targetIndices.push(idx);
  });

  if (targetIndices.length === 0) {
    return existing;
  }

  const qaCases: ScorableQaCase[] = targetIndices.map((idx) => {
    const item = existingItems[idx]!;
    const qaId = item.qaPairId || `qa_${idx + 1}`;
    return {
      id: qaId,
      question: item.question ?? '',
      answer: item.answer ?? '',
      category: item.category,
      difficulty: item.difficulty,
      tags: item.tags,
      gradingRubric: rubricByQaPairId.get(qaId),
    };
  });

  const submitted: SubmittedQaAnswer[] = targetIndices.map((idx) => {
    const item = existingItems[idx]!;
    return {
      qaPairId: item.qaPairId || `qa_${idx + 1}`,
      question: item.question ?? '',
      answer: item.answer ?? '',
      beforeAnswer: item.beforeAnswer ?? '',
      afterAnswer: item.afterAnswer ?? '',
      beforeLatencyMs: item.beforeLatencyMs,
      afterLatencyMs: item.afterLatencyMs,
    };
  });

  const graded = await gradeWithActiveJudge(db, qaCases, submitted, fetchImpl);

  const mergedItems: ReportItemComparison[] = [...existingItems];
  targetIndices.forEach((origIdx, pos) => {
    const updated = graded.items[pos];
    if (updated) {
      mergedItems[origIdx] = {
        ...updated,
        index: existingItems[origIdx]?.index ?? origIdx + 1,
        ...(updated.difficulty
          ? { difficulty: updated.difficulty as QaPairDifficulty }
          : { difficulty: undefined }),
      };
    }
  });

  const summary = computeSummaryMetrics(
    mergedItems as unknown as GradedQaComparison[],
    graded.summary.judgeMode ?? existing.summary?.judgeMode ?? 'text',
  );
  const now = nowIso();
  db.update(report)
    .set({ summary, items: mergedItems, updatedAt: now })
    .where(eq(report.id, reportId))
    .run();

  return getReport(db, reportId);
}
