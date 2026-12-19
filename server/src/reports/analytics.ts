import {
  AnswerMatchStatus,
  type AnalyticsHardQuestion,
  type AnalyticsOverview,
  type AnalyticsPlatformStat,
  type AnalyticsTrendPoint,
  type QaPairDifficulty,
  type ReportDimensionMetric,
} from '@ontology-evaluation/api/types';
import { asc, count } from 'drizzle-orm';
import { dataset, ensureDatasetTables } from '../datasets/schema.js';
import type { AppDatabase } from '../db/index.js';
import { analyzeOntologyContent } from '../ontology/analyzer.js';
import { ensurePlatformTable, platform } from '../platforms/platform-store.js';
import { ensureReportTable, report } from './schema.js';

function buildAggregatedDimensions(
  buckets: Map<
    string,
    { total: number; beforeCorrect: number; afterCorrect: number }
  >,
): ReportDimensionMetric[] {
  return [...buckets.entries()]
    .sort((a, b) => b[1].total - a[1].total || a[0].localeCompare(b[0]))
    .slice(0, 20)
    .map(([label, stats]) => {
      const beforeAccuracy = Number(
        (stats.beforeCorrect / Math.max(1, stats.total)).toFixed(4),
      );
      const afterAccuracy = Number(
        (stats.afterCorrect / Math.max(1, stats.total)).toFixed(4),
      );
      return {
        label,
        total: stats.total,
        beforeAccuracy,
        afterAccuracy,
        accuracyDelta: Number((afterAccuracy - beforeAccuracy).toFixed(4)),
      };
    });
}

function countTasksSafely(db: AppDatabase): number {
  const tableExists = db.$client
    .prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'task'",
    )
    .get();
  if (!tableExists) {
    return 0;
  }
  const row = db.$client
    .prepare('SELECT COUNT(*) AS c FROM task')
    .get() as { c?: number | bigint } | undefined;
  return Number(row?.c ?? 0);
}

export function getAnalyticsOverview(db: AppDatabase): AnalyticsOverview {
  ensureDatasetTables(db);
  ensurePlatformTable(db);
  ensureReportTable(db);

  const datasetsCount =
    db.select({ total: count() }).from(dataset).get()?.total ?? 0;
  const platformsCount =
    db.select({ total: count() }).from(platform).get()?.total ?? 0;
  const evaluationsCount = countTasksSafely(db);

  const reportRows = db
    .select()
    .from(report)
    .orderBy(asc(report.createdAt), asc(report.id))
    .all();

  let totalGradedCases = 0;
  let beforeAccSum = 0;
  let afterAccSum = 0;
  let deltaSum = 0;

  const trend: AnalyticsTrendPoint[] = [];
  const platformBuckets = new Map<
    string,
    {
      count: number;
      beforeSum: number;
      afterSum: number;
      deltaSum: number;
      bestAfter: number;
      latencySum: number;
      latencyCount: number;
      ontologyScoreSum: number;
      ontologyScoreCount: number;
    }
  >();

  const categoryBuckets = new Map<
    string,
    { total: number; beforeCorrect: number; afterCorrect: number }
  >();
  const difficultyBuckets = new Map<
    string,
    { total: number; beforeCorrect: number; afterCorrect: number }
  >();
  const questionBuckets = new Map<
    string,
    {
      question: string;
      datasetName: string;
      category: string;
      difficulty: QaPairDifficulty | null;
      attempts: number;
      afterPassCount: number;
      afterFailCount: number;
      lastReportId: string;
    }
  >();

  for (const row of reportRows) {
    const summary = row.summary ?? {};
    const items = Array.isArray(row.items) ? row.items : [];

    const beforeAcc = summary.beforeAccuracy ?? 0;
    const afterAcc = summary.afterAccuracy ?? 0;
    const delta =
      summary.accuracyDelta ?? Number((afterAcc - beforeAcc).toFixed(4));

    beforeAccSum += beforeAcc;
    afterAccSum += afterAcc;
    deltaSum += delta;
    totalGradedCases += summary.totalQuestions ?? items.length;

    trend.push({
      reportId: row.id,
      name: row.name,
      platformName: row.platformName,
      datasetName: row.datasetName,
      createdAt: row.createdAt,
      beforeAccuracy: beforeAcc,
      afterAccuracy: afterAcc,
      accuracyDelta: delta,
    });

    const pName = (row.platformName || 'Unknown Platform').trim();
    const pAcc = platformBuckets.get(pName) ?? {
      count: 0,
      beforeSum: 0,
      afterSum: 0,
      deltaSum: 0,
      bestAfter: 0,
      latencySum: 0,
      latencyCount: 0,
      ontologyScoreSum: 0,
      ontologyScoreCount: 0,
    };
    pAcc.count += 1;
    pAcc.beforeSum += beforeAcc;
    pAcc.afterSum += afterAcc;
    pAcc.deltaSum += delta;
    pAcc.bestAfter = Math.max(pAcc.bestAfter, afterAcc);
    if (
      typeof summary.avgAfterLatencyMs === 'number' &&
      Number.isFinite(summary.avgAfterLatencyMs)
    ) {
      pAcc.latencySum += summary.avgAfterLatencyMs;
      pAcc.latencyCount += 1;
    }
    if (
      typeof row.ontologyText === 'string' &&
      row.ontologyText.trim().length > 0
    ) {
      try {
        const ontScore = analyzeOntologyContent({
          fileName: row.ontologyFileName || 'generated-ontology.ttl',
          content: row.ontologyText,
        }).summary?.qualityScore;
        if (typeof ontScore === 'number' && Number.isFinite(ontScore)) {
          pAcc.ontologyScoreSum += ontScore;
          pAcc.ontologyScoreCount += 1;
        }
      } catch {
        // Ignore malformed historical ontology payloads
      }
    }
    platformBuckets.set(pName, pAcc);

    for (const item of items) {
      const bCorrect = item.beforeStatus === AnswerMatchStatus.correct ? 1 : 0;
      const aCorrect = item.afterStatus === AnswerMatchStatus.correct ? 1 : 0;

      const cat = (item.category ?? '').trim();
      if (cat) {
        const acc = categoryBuckets.get(cat) ?? {
          total: 0,
          beforeCorrect: 0,
          afterCorrect: 0,
        };
        acc.total += 1;
        acc.beforeCorrect += bCorrect;
        acc.afterCorrect += aCorrect;
        categoryBuckets.set(cat, acc);
      }

      const diff = (item.difficulty ?? '').trim();
      if (diff) {
        const acc = difficultyBuckets.get(diff) ?? {
          total: 0,
          beforeCorrect: 0,
          afterCorrect: 0,
        };
        acc.total += 1;
        acc.beforeCorrect += bCorrect;
        acc.afterCorrect += aCorrect;
        difficultyBuckets.set(diff, acc);
      }

      const qText = (item.question ?? '').trim();
      if (qText) {
        const key = `${row.datasetName}::${qText.toLowerCase()}`;
        const qAcc = questionBuckets.get(key) ?? {
          question: qText,
          datasetName: row.datasetName,
          category: cat,
          difficulty: item.difficulty ?? null,
          attempts: 0,
          afterPassCount: 0,
          afterFailCount: 0,
          lastReportId: row.id,
        };
        qAcc.attempts += 1;
        if (aCorrect) qAcc.afterPassCount += 1;
        else qAcc.afterFailCount += 1;
        qAcc.lastReportId = row.id;
        if (!qAcc.category && cat) qAcc.category = cat;
        if (!qAcc.difficulty && item.difficulty) {
          qAcc.difficulty = item.difficulty;
        }
        questionBuckets.set(key, qAcc);
      }
    }
  }

  const reportCount = reportRows.length;
  const platformMatrix: AnalyticsPlatformStat[] = [...platformBuckets.entries()]
    .map(([platformName, stats]) => ({
      platformName,
      reportCount: stats.count,
      avgBeforeAccuracy: Number((stats.beforeSum / stats.count).toFixed(4)),
      avgAfterAccuracy: Number((stats.afterSum / stats.count).toFixed(4)),
      avgDelta: Number((stats.deltaSum / stats.count).toFixed(4)),
      bestAfterAccuracy: Number(stats.bestAfter.toFixed(4)),
      avgAfterLatencyMs:
        stats.latencyCount > 0
          ? Math.round(stats.latencySum / stats.latencyCount)
          : null,
      avgOntologyQualityScore:
        stats.ontologyScoreCount > 0
          ? Math.round(stats.ontologyScoreSum / stats.ontologyScoreCount)
          : null,
    }))
    .sort(
      (a, b) =>
        (b.avgAfterAccuracy ?? 0) - (a.avgAfterAccuracy ?? 0) ||
        (b.avgDelta ?? 0) - (a.avgDelta ?? 0) ||
        (b.reportCount ?? 0) - (a.reportCount ?? 0),
    );

  const hardestQuestions: AnalyticsHardQuestion[] = [
    ...questionBuckets.values(),
  ]
    .filter((q) => q.afterFailCount > 0)
    .map((q) => ({
      question: q.question,
      datasetName: q.datasetName,
      category: q.category,
      difficulty: q.difficulty,
      attempts: q.attempts,
      afterPassCount: q.afterPassCount,
      afterFailCount: q.afterFailCount,
      passRate: Number((q.afterPassCount / Math.max(1, q.attempts)).toFixed(4)),
      lastReportId: q.lastReportId,
    }))
    .sort(
      (a, b) =>
        (a.passRate ?? 0) - (b.passRate ?? 0) ||
        (b.afterFailCount ?? 0) - (a.afterFailCount ?? 0) ||
        (b.attempts ?? 0) - (a.attempts ?? 0),
    )
    .slice(0, 10);

  return {
    totals: {
      datasets: datasetsCount,
      platforms: platformsCount,
      evaluations: evaluationsCount,
      reports: reportCount,
      totalGradedCases,
      avgBeforeAccuracy:
        reportCount > 0 ? Number((beforeAccSum / reportCount).toFixed(4)) : 0,
      avgAfterAccuracy:
        reportCount > 0 ? Number((afterAccSum / reportCount).toFixed(4)) : 0,
      avgAccuracyDelta:
        reportCount > 0 ? Number((deltaSum / reportCount).toFixed(4)) : 0,
    },
    trend: trend.slice(-30),
    platformMatrix,
    categoryBreakdown: buildAggregatedDimensions(categoryBuckets),
    difficultyBreakdown: buildAggregatedDimensions(difficultyBuckets),
    hardestQuestions,
  };
}
