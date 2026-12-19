import {
  AnswerMatchStatus,
  ComparisonVerdict,
  ReportSourceType,
  type ComparedReportColumn,
  type Report,
  type ReportComparison,
  type ReportComparisonCell,
  type ReportComparisonRow,
  type ReportItemComparison,
} from '@ontology-evaluation/api/types';
import type { AppDatabase } from '../db/index.js';
import { ValidationError } from '../shared/errors.js';
import { exactMcNemarPValue } from '../shared/stats.js';
import { getReport } from './report-store.js';

function normalizeQuestionText(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/[？?。！!，,；;：:]/g, '')
    .trim();
}

function statusRank(status?: AnswerMatchStatus | null): number {
  if (status === AnswerMatchStatus.correct) return 2;
  if (status === AnswerMatchStatus.partial) return 1;
  return 0;
}

function compareCellAgainstBaseline(
  baselineItem: ReportItemComparison | undefined,
  candidateItem: ReportItemComparison | undefined,
): ComparisonVerdict {
  if (!candidateItem) {
    return ComparisonVerdict.missing;
  }
  if (!baselineItem) {
    const cRank = statusRank(candidateItem.afterStatus);
    return cRank > 0 ? ComparisonVerdict.better : ComparisonVerdict.same;
  }
  const bRank = statusRank(baselineItem.afterStatus);
  const cRank = statusRank(candidateItem.afterStatus);
  if (cRank > bRank) return ComparisonVerdict.better;
  if (cRank < bRank) return ComparisonVerdict.worse;

  const bScore = baselineItem.afterScore ?? 0;
  const cScore = candidateItem.afterScore ?? 0;
  if (cScore - bScore >= 0.15) return ComparisonVerdict.better;
  if (bScore - cScore >= 0.15) return ComparisonVerdict.worse;
  return ComparisonVerdict.same;
}

interface AlignedQuestionSeed {
  key: string;
  qaPairId: string;
  question: string;
  answer: string;
  byReportId: Map<string, ReportItemComparison>;
}

export function compareReports(
  db: AppDatabase,
  rawReportIds: readonly string[],
): ReportComparison {
  const uniqueIds: string[] = [];
  for (const rawId of rawReportIds) {
    const clean = String(rawId ?? '').trim();
    if (clean && !uniqueIds.includes(clean)) {
      uniqueIds.push(clean);
    }
  }

  if (uniqueIds.length < 2) {
    throw new ValidationError('Select at least 2 distinct reports to compare.');
  }
  if (uniqueIds.length > 6) {
    throw new ValidationError(
      'At most 6 reports can be compared simultaneously.',
    );
  }

  const reports: Report[] = uniqueIds.map((id) => getReport(db, id));
  const baseline = reports[0]!;
  const baselineId = baseline.id!;

  const realDatasetIds = new Set(
    reports
      .map((r) => r.datasetId ?? '')
      .filter(
        (dsId) =>
          Boolean(dsId) && dsId !== 'ds_adhoc' && dsId !== 'ds_imported',
      ),
  );
  const sameDataset =
    realDatasetIds.size === 1 &&
    reports.every((r) => (r.datasetId ?? '') === baseline.datasetId);

  const seeds: AlignedQuestionSeed[] = [];
  const byNormalizedText = new Map<string, AlignedQuestionSeed>();
  const byQaPairId = new Map<string, AlignedQuestionSeed>();

  for (const rpt of reports) {
    const rptId = rpt.id!;
    for (const item of rpt.items ?? []) {
      const qText = (item.question ?? '').trim();
      const qaId = (item.qaPairId ?? '').trim();
      const normText = normalizeQuestionText(qText);

      let seed: AlignedQuestionSeed | undefined;
      if (sameDataset && qaId && byQaPairId.has(qaId)) {
        seed = byQaPairId.get(qaId);
      }
      if (!seed && normText && byNormalizedText.has(normText)) {
        seed = byNormalizedText.get(normText);
      }

      if (!seed) {
        const key = (sameDataset && qaId) || normText || `qa_${seeds.length + 1}`;
        seed = {
          key,
          qaPairId: qaId,
          question: qText || qaId,
          answer: (item.answer ?? '').trim(),
          byReportId: new Map(),
        };
        seeds.push(seed);
        if (normText) {
          byNormalizedText.set(normText, seed);
        }
        if (sameDataset && qaId) {
          byQaPairId.set(qaId, seed);
        }
      } else if (!seed.answer && item.answer?.trim()) {
        seed.answer = item.answer.trim();
      }

      if (!seed.byReportId.has(rptId)) {
        seed.byReportId.set(rptId, item);
      }
    }
  }

  const winStats = new Map<
    string,
    { better: number; same: number; worse: number }
  >();
  for (const rpt of reports) {
    winStats.set(rpt.id!, { better: 0, same: 0, worse: 0 });
  }

  let diffQuestionCount = 0;
  let allWrongQuestionCount = 0;

  const rows: ReportComparisonRow[] = seeds.map((seed, idx) => {
    const baselineItem = seed.byReportId.get(baselineId);
    const distinctStatuses = new Set<string>();
    let presentCount = 0;
    let nonCorrectCount = 0;

    const cells: ReportComparisonCell[] = reports.map((rpt) => {
      const rptId = rpt.id!;
      const item = seed.byReportId.get(rptId);
      if (!item) {
        distinctStatuses.add('__missing__');
        return {
          reportId: rptId,
          present: false,
          beforeAnswer: '',
          beforeStatus: null,
          beforeScore: null,
          afterAnswer: '',
          afterStatus: null,
          afterScore: null,
          afterReason: null,
          change: null,
          vsBaseline:
            rptId === baselineId
              ? ComparisonVerdict.baseline
              : ComparisonVerdict.missing,
        };
      }

      presentCount += 1;
      const aStatus = item.afterStatus ?? AnswerMatchStatus.wrong;
      distinctStatuses.add(aStatus);
      if (aStatus !== AnswerMatchStatus.correct) {
        nonCorrectCount += 1;
      }

      let vsBaseline: ComparisonVerdict = ComparisonVerdict.baseline;
      if (rptId !== baselineId) {
        vsBaseline = compareCellAgainstBaseline(baselineItem, item);
        const stat = winStats.get(rptId)!;
        if (vsBaseline === ComparisonVerdict.better) stat.better += 1;
        else if (vsBaseline === ComparisonVerdict.worse) stat.worse += 1;
        else if (vsBaseline === ComparisonVerdict.same) stat.same += 1;
      }

      return {
        reportId: rptId,
        present: true,
        beforeAnswer: item.beforeAnswer ?? '',
        beforeStatus: item.beforeStatus ?? AnswerMatchStatus.wrong,
        beforeScore: item.beforeScore ?? 0,
        afterAnswer: item.afterAnswer ?? '',
        afterStatus: aStatus,
        afterScore: item.afterScore ?? 0,
        afterReason: item.afterReason ?? null,
        change: item.change ?? 'unchanged',
        vsBaseline,
      };
    });

    const hasDifference = distinctStatuses.size > 1;
    const allWrong = presentCount > 0 && nonCorrectCount === presentCount;
    if (hasDifference) diffQuestionCount += 1;
    if (allWrong) allWrongQuestionCount += 1;

    return {
      index: idx + 1,
      questionKey: seed.key,
      question: seed.question,
      answer: seed.answer,
      hasDifference,
      allWrong,
      cells,
    };
  });

  const bestAfterAccuracy = Math.max(
    ...reports.map((r) => r.summary?.afterAccuracy ?? 0),
  );
  const baseSummary = baseline.summary;
  const baseAfterAcc = baseSummary?.afterAccuracy ?? 0;
  const baseUplift = baseSummary?.accuracyDelta ?? 0;
  const baseAfterScore = baseSummary?.afterAvgScore ?? 0;

  let baselinePresentCount = 0;
  for (const seed of seeds) {
    if (seed.byReportId.has(baselineId)) {
      baselinePresentCount += 1;
    }
  }

  const columns: ComparedReportColumn[] = reports.map((rpt) => {
    const rptId = rpt.id!;
    const isBaseline = rptId === baselineId;
    const s = rpt.summary ?? {};
    const afterAcc = s.afterAccuracy ?? 0;
    const uplift = s.accuracyDelta ?? 0;
    const afterScore = s.afterAvgScore ?? 0;
    const stat = winStats.get(rptId) ?? { better: 0, same: 0, worse: 0 };

    return {
      reportId: rptId,
      name: rpt.name ?? rptId,
      platformName: rpt.platformName ?? '',
      datasetId: rpt.datasetId ?? '',
      datasetName: rpt.datasetName ?? '',
      sourceType: rpt.sourceType ?? ReportSourceType.evaluation,
      connectorId: rpt.connectorId ?? null,
      isBaseline,
      isBestAfterAccuracy:
        bestAfterAccuracy > 0 &&
        Math.abs(afterAcc - bestAfterAccuracy) < 0.00005,
      summary: s,
      afterAccuracyVsBaseline: Number((afterAcc - baseAfterAcc).toFixed(4)),
      upliftVsBaseline: Number((uplift - baseUplift).toFixed(4)),
      afterScoreVsBaseline: Number((afterScore - baseAfterScore).toFixed(4)),
      betterThanBaselineCount: stat.better,
      sameAsBaselineCount: isBaseline ? baselinePresentCount : stat.same,
      worseThanBaselineCount: stat.worse,
      mcnemarPValueVsBaseline:
        !isBaseline && stat.better + stat.worse + stat.same > 0
          ? exactMcNemarPValue(stat.better, stat.worse)
          : null,
      isSignificantVsBaseline:
        !isBaseline &&
        stat.better + stat.worse > 0 &&
        exactMcNemarPValue(stat.better, stat.worse) < 0.05,
      ontologyQualityScore: rpt.ontologyQuality?.qualityScore ?? null,
      ontologyClassCount: rpt.ontologyQuality?.classCount ?? null,
      ontologyRelationCount: rpt.ontologyQuality?.relationCount ?? null,
      updatedAt: rpt.updatedAt ?? rpt.createdAt ?? '',
    };
  });

  return {
    baselineReportId: baselineId,
    totalAlignedQuestions: seeds.length,
    diffQuestionCount,
    allWrongQuestionCount,
    sameDataset,
    reports: columns,
    rows,
  };
}
