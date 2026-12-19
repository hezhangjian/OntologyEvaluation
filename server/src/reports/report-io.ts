import {
  AnswerChangeKind,
  AnswerMatchStatus,
  ConnectorId,
  QaPairDifficulty,
  ReportExportFormat,
  type DatasetDocument,
  type JudgeMode,
  type QualityGateConfig,
  type Report,
  type ReportBundle,
  type ReportImportResult,
  type ReportItemComparison,
} from '@ontology-evaluation/api/types';
import { getDataset } from '../datasets/dataset-store.js';
import { listDatasetDocuments } from '../datasets/document-store.js';
import { parseCsvRows } from '../datasets/qa-pair-parser.js';
import { listAllDatasetQaPairs } from '../datasets/qa-pair-store.js';
import type { AppDatabase } from '../db/index.js';
import { gradeWithActiveJudge } from '../settings/judge-store.js';
import { NotFoundError, nowIso, ValidationError } from '../shared/errors.js';
import type { FileDownloadPayload } from '../shared/http-utils.js';
import {
  classifyAnswerChange,
  clampScore,
  computeSummaryMetrics,
  defaultScoreForStatus,
  type GradedQaComparison,
  type ScorableQaCase,
  type SubmittedQaAnswer,
} from '../shared/scorer.js';
import { buildStandaloneHtmlReport } from './report-html-renderer.js';
import { getReport, insertImportedReportSnapshot } from './report-store.js';

export const SINGLE_REPORT_FORMAT = 'ontology-evaluation-report/v1';
export const REPORT_BUNDLE_FORMAT = 'ontology-evaluation-report-bundle/v1';

const VALID_STATUSES = new Set<string>(Object.values(AnswerMatchStatus));
const VALID_CHANGES = new Set<string>(Object.values(AnswerChangeKind));
const VALID_DIFFICULTIES = new Set<string>(Object.values(QaPairDifficulty));
const VALID_CONNECTORS = new Set<string>(Object.values(ConnectorId));

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function formatPct(value?: number | null): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  return `${(value * 100).toFixed(1)}%`;
}

function formatSignedPct(value?: number | null): string {
  if (value === null || value === undefined || Number.isNaN(value)) {
    return '—';
  }
  const pct = value * 100;
  return `${pct > 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function sanitizeFileNameBase(name: string): string {
  const clean = name
    .trim()
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-');
  return clean || 'report';
}

export function buildReportBundle(
  db: AppDatabase,
  reportIds: readonly string[],
): ReportBundle {
  const uniqueIds = [
    ...new Set(reportIds.map((id) => id.trim()).filter(Boolean)),
  ];
  if (uniqueIds.length === 0) {
    throw new ValidationError(
      "Field 'reportIds' must contain at least 1 report ID.",
    );
  }
  if (uniqueIds.length > 50) {
    throw new ValidationError('Cannot bundle more than 50 reports at once.');
  }

  const reports = uniqueIds.map((id) => getReport(db, id));
  return {
    format: REPORT_BUNDLE_FORMAT,
    exportedAt: nowIso(),
    reportCount: reports.length,
    reports,
  };
}

function buildMarkdownReport(report: Report): string {
  const s = report.summary ?? {};
  const items = report.items ?? [];
  const total = s.totalQuestions ?? items.length;
  const ont = report.ontologyQuality;
  return [
    `# ${report.name} — Before vs After Ontology Modeling Report`,
    '',
    `- **Platform**: ${report.platformName ?? '—'}`,
    `- **Dataset**: ${report.datasetName ?? '—'}`,
    `- **Judge Mode**: ${s.judgeMode === 'llm' ? 'LLM Semantic Judge' : 'Deterministic Text Grader'}`,
    `- **Source Documents**: ${(report.sourceDocuments ?? []).map((f) => f.fileName).join(', ') || '—'}`,
    ...(report.ontologyFileName
      ? [
          `- **Generated Ontology Artifact**: \`${report.ontologyFileName}\`${
            ont
              ? ` (Quality Score **${ont.qualityScore ?? 0}/100**, ${ont.classCount ?? 0} classes, ${ont.relationCount ?? 0} relations, ${ont.orphanClassCount ?? 0} orphans)`
              : ''
          }`,
        ]
      : []),
    ...(report.gateResult?.configured
      ? [
          `- **Quality Gate**: ${report.gateResult.passed ? 'PASS' : `FAIL (${(report.gateResult.reasons ?? []).join('; ')})`}`,
        ]
      : []),
    ...(s.mcnemarPValue != null
      ? [
          `- **McNemar Exact p-value**: p=${s.mcnemarPValue < 0.001 ? '<0.001' : s.mcnemarPValue.toFixed(3)} (${s.isStatisticallySignificant ? 'significant' : 'not significant'})`,
        ]
      : []),
    ...(s.avgAfterLatencyMs != null
      ? [
          `- **Post-Modeling Latency**: avg ${Math.round(s.avgAfterLatencyMs)}ms${s.p95AfterLatencyMs != null ? ` (P95 ${Math.round(s.p95AfterLatencyMs)}ms)` : ''}`,
        ]
      : []),
    ...(report.modelingSummary
      ? [`- **Modeling Summary**: ${report.modelingSummary}`]
      : []),
    `- **Timestamp**: ${report.updatedAt ?? report.createdAt ?? ''}`,
    '',
    '## Core Metrics',
    '',
    '| Stage | Accuracy | Correct | Partial | Wrong | Avg Score |',
    '| --- | --- | --- | --- | --- | --- |',
    `| Before Modeling | ${formatPct(s.beforeAccuracy)} | ${s.beforeCorrectCount ?? 0}/${total} | ${s.beforePartialCount ?? 0} | ${s.beforeWrongCount ?? 0} | ${formatPct(s.beforeAvgScore)} |`,
    `| After Modeling | ${formatPct(s.afterAccuracy)} | ${s.afterCorrectCount ?? 0}/${total} | ${s.afterPartialCount ?? 0} | ${s.afterWrongCount ?? 0} | ${formatPct(s.afterAvgScore)} |`,
    `| **Modeling Uplift (Δ)** | **${formatSignedPct(s.accuracyDelta)}** | ↑${s.improvedCount ?? 0} | =${s.unchangedCount ?? 0} | ↓${s.regressedCount ?? 0} | **${formatSignedPct(s.scoreDelta)}** |`,
    '',
    '## Per-Question Comparison',
    '',
    '| # | Question | Reference Answer | Before Answer | Before Status | After Answer | After Status | Change |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    ...items.map((item) => {
      const cols = [
        String(item.index ?? ''),
        (item.question ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' '),
        (item.answer ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' '),
        (item.beforeAnswer || '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' '),
        String(item.beforeStatus ?? ''),
        (item.afterAnswer || '—').replace(/\|/g, '\\|').replace(/\r?\n/g, ' '),
        String(item.afterStatus ?? ''),
        String(item.change ?? ''),
      ];
      return `| ${cols.join(' | ')} |`;
    }),
  ].join('\n');
}

function buildCsvReport(report: Report): string {
  const items = report.items ?? [];
  const header =
    'index,qaPairId,question,answer,beforeAnswer,beforeStatus,beforeScore,afterAnswer,afterStatus,afterScore,change,beforeReason,afterReason';
  const rows = items.map((item) =>
    [
      String(item.index ?? ''),
      escapeCsvCell(item.qaPairId ?? ''),
      escapeCsvCell(item.question ?? ''),
      escapeCsvCell(item.answer ?? ''),
      escapeCsvCell(item.beforeAnswer ?? ''),
      String(item.beforeStatus ?? ''),
      item.beforeScore !== undefined ? String(item.beforeScore) : '',
      escapeCsvCell(item.afterAnswer ?? ''),
      String(item.afterStatus ?? ''),
      item.afterScore !== undefined ? String(item.afterScore) : '',
      String(item.change ?? ''),
      escapeCsvCell(item.beforeReason ?? ''),
      escapeCsvCell(item.afterReason ?? ''),
    ].join(','),
  );
  return `\uFEFF${[header, ...rows].join('\n')}`;
}

export function exportSingleReportFile(
  db: AppDatabase,
  reportId: string,
  format: ReportExportFormat = ReportExportFormat.json,
): FileDownloadPayload {
  const report = getReport(db, reportId);
  const base = sanitizeFileNameBase(report.name ?? reportId);

  if (format === ReportExportFormat.markdown) {
    return {
      fileName: `${base}.md`,
      mimeType: 'text/markdown; charset=utf-8',
      content: Buffer.from(buildMarkdownReport(report), 'utf8'),
    };
  }
  if (format === ReportExportFormat.csv) {
    return {
      fileName: `${base}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: Buffer.from(buildCsvReport(report), 'utf8'),
    };
  }
  if (format === ReportExportFormat.html) {
    return {
      fileName: `${base}.oeval.html`,
      mimeType: 'text/html; charset=utf-8',
      content: Buffer.from(
        buildStandaloneHtmlReport(report, SINGLE_REPORT_FORMAT),
        'utf8',
      ),
    };
  }

  const envelope = {
    format: SINGLE_REPORT_FORMAT,
    exportedAt: nowIso(),
    report,
  };
  return {
    fileName: `${base}.report.json`,
    mimeType: 'application/json; charset=utf-8',
    content: Buffer.from(JSON.stringify(envelope, null, 2), 'utf8'),
  };
}

function isAlreadyGradedReportObject(obj: Record<string, unknown>): boolean {
  if (!Array.isArray(obj.items) || obj.items.length === 0) {
    return false;
  }
  const first = obj.items[0];
  return (
    isRecord(first) &&
    typeof first.beforeStatus === 'string' &&
    VALID_STATUSES.has(first.beforeStatus) &&
    typeof first.afterStatus === 'string' &&
    VALID_STATUSES.has(first.afterStatus)
  );
}

function normalizeCsvHeader(raw: string): string {
  return raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
}

function parseCsvReportItems(rawText: string): Record<string, unknown>[] {
  const rows = parseCsvRows(rawText);
  if (rows.length < 2) {
    throw new ValidationError(
      'CSV report file must include a header row and at least one item row.',
    );
  }
  const headers = rows[0]!.map(normalizeCsvHeader);
  const findCol = (aliases: readonly string[]): number =>
    headers.findIndex((h) => aliases.includes(h));

  const idIdx = findCol(['qapairid', 'questionid', 'id', 'caseid']);
  const qIdx = findCol(['question', 'prompt', 'query']);
  const ansIdx = findCol(['answer', 'expectedanswer', 'referenceanswer', 'goldanswer']);
  const bAnsIdx = findCol(['beforeanswer', 'before', 'baselineanswer']);
  const aAnsIdx = findCol(['afteranswer', 'after', 'ontologyanswer', 'candidateanswer']);
  const bStatIdx = findCol(['beforestatus']);
  const bScoreIdx = findCol(['beforescore']);
  const aStatIdx = findCol(['afterstatus']);
  const aScoreIdx = findCol(['afterscore']);
  const chIdx = findCol(['change']);
  const bReasonIdx = findCol(['beforereason']);
  const aReasonIdx = findCol(['afterreason']);

  if (qIdx < 0 && idIdx < 0) {
    throw new ValidationError(
      "CSV report file must contain a 'question' or 'qaPairId' column.",
    );
  }

  return rows.slice(1).map((row, idx) => {
    const item: Record<string, unknown> = {
      qaPairId: idIdx >= 0 && row[idIdx]?.trim() ? row[idIdx]!.trim() : `qa_${idx + 1}`,
      question: qIdx >= 0 ? (row[qIdx] ?? '').trim() : '',
      answer: ansIdx >= 0 ? (row[ansIdx] ?? '').trim() : '',
      beforeAnswer: bAnsIdx >= 0 ? (row[bAnsIdx] ?? '').trim() : '',
      afterAnswer: aAnsIdx >= 0 ? (row[aAnsIdx] ?? '').trim() : '',
    };
    const bStat = bStatIdx >= 0 ? (row[bStatIdx] ?? '').trim().toLowerCase() : '';
    const aStat = aStatIdx >= 0 ? (row[aStatIdx] ?? '').trim().toLowerCase() : '';
    if (VALID_STATUSES.has(bStat) && VALID_STATUSES.has(aStat)) {
      item.beforeStatus = bStat;
      item.afterStatus = aStat;
      if (bScoreIdx >= 0 && row[bScoreIdx]?.trim()) {
        item.beforeScore = Number(row[bScoreIdx]);
      }
      if (aScoreIdx >= 0 && row[aScoreIdx]?.trim()) {
        item.afterScore = Number(row[aScoreIdx]);
      }
      const ch = chIdx >= 0 ? (row[chIdx] ?? '').trim().toLowerCase() : '';
      if (VALID_CHANGES.has(ch)) {
        item.change = ch;
      }
      if (bReasonIdx >= 0 && row[bReasonIdx]) {
        item.beforeReason = row[bReasonIdx];
      }
      if (aReasonIdx >= 0 && row[aReasonIdx]) {
        item.afterReason = row[aReasonIdx];
      }
    }
    return item;
  });
}

async function importStructuredReportObject(
  db: AppDatabase,
  rawReport: Record<string, unknown>,
  options: {
    nameOverride?: string;
    platformNameOverride?: string;
    datasetIdOverride?: string;
    datasetNameOverride?: string;
    regrade?: boolean;
    fallbackTitle: string;
    fetchImpl?: typeof globalThis.fetch;
  },
): Promise<Report> {
  const rawItems = Array.isArray(rawReport.items)
    ? rawReport.items
    : Array.isArray(rawReport.answers)
      ? rawReport.answers
      : [];
  if (rawItems.length === 0) {
    throw new ValidationError(
      'Imported report does not contain any question items.',
    );
  }

  const name = (
    options.nameOverride ||
    (typeof rawReport.name === 'string' ? rawReport.name.trim() : '') ||
    options.fallbackTitle
  ).slice(0, 64);

  const platformName = (
    options.platformNameOverride ||
    (typeof rawReport.platformName === 'string'
      ? rawReport.platformName.trim()
      : '') ||
    'Imported Platform'
  ).slice(0, 64);

  let datasetId =
    options.datasetIdOverride ||
    (typeof rawReport.datasetId === 'string' ? rawReport.datasetId.trim() : '') ||
    'ds_imported';
  let datasetName =
    options.datasetNameOverride ||
    (typeof rawReport.datasetName === 'string'
      ? rawReport.datasetName.trim()
      : '') ||
    name;

  let linkedQaCases: ScorableQaCase[] = [];
  let sourceDocuments: DatasetDocument[] = Array.isArray(rawReport.sourceDocuments)
    ? (rawReport.sourceDocuments.filter(isRecord) as unknown as DatasetDocument[])
    : [];

  if (datasetId && datasetId !== 'ds_imported' && datasetId !== 'ds_adhoc') {
    const ds = getDataset(db, datasetId);
    if (ds) {
      datasetName = options.datasetNameOverride || ds.name || datasetName;
      linkedQaCases = listAllDatasetQaPairs(db, datasetId).map((qa) => ({
        id: qa.id,
        question: qa.question ?? '',
        answer: qa.answer ?? '',
        category: qa.category,
        difficulty: qa.difficulty,
        tags: qa.tags,
        gradingRubric: qa.gradingRubric,
      }));
      if (sourceDocuments.length === 0) {
        sourceDocuments = listDatasetDocuments(db, datasetId, 200, 0)?.items ?? [];
      }
    } else if (options.datasetIdOverride) {
      throw new NotFoundError(
        `Dataset '${options.datasetIdOverride}' was not found.`,
      );
    } else {
      datasetId = 'ds_imported';
    }
  }

  const modelingSummary =
    typeof rawReport.modelingSummary === 'string'
      ? rawReport.modelingSummary
      : '';
  const ontologyText =
    typeof rawReport.ontologyText === 'string'
      ? rawReport.ontologyText.slice(0, 524288)
      : '';
  const ontologyFileName =
    typeof rawReport.ontologyFileName === 'string'
      ? rawReport.ontologyFileName.trim().slice(0, 128)
      : typeof rawReport.ontologyFilename === 'string'
        ? rawReport.ontologyFilename.trim().slice(0, 128)
        : '';
  const notes =
    typeof rawReport.notes === 'string' ? rawReport.notes.slice(0, 4000) : '';
  const tags = Array.isArray(rawReport.tags)
    ? rawReport.tags
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean)
        .slice(0, 20)
    : [];
  const qualityGate = isRecord(rawReport.qualityGate)
    ? (rawReport.qualityGate as QualityGateConfig)
    : null;
  const connectorId =
    typeof rawReport.connectorId === 'string' &&
    VALID_CONNECTORS.has(rawReport.connectorId)
      ? (rawReport.connectorId as ConnectorId)
      : null;

  if (!options.regrade && isAlreadyGradedReportObject(rawReport)) {
    const preservedItems: ReportItemComparison[] = rawItems
      .filter(isRecord)
      .map((item, idx) => {
        const bStatus = VALID_STATUSES.has(String(item.beforeStatus))
          ? (item.beforeStatus as AnswerMatchStatus)
          : AnswerMatchStatus.wrong;
        const aStatus = VALID_STATUSES.has(String(item.afterStatus))
          ? (item.afterStatus as AnswerMatchStatus)
          : AnswerMatchStatus.wrong;
        const bScore = clampScore(
          item.beforeScore,
          defaultScoreForStatus(bStatus),
        );
        const aScore = clampScore(
          item.afterScore,
          defaultScoreForStatus(aStatus),
        );
        const change = VALID_CHANGES.has(String(item.change))
          ? (item.change as AnswerChangeKind)
          : classifyAnswerChange(bStatus, bScore, aStatus, aScore);
        const qaPairId =
          typeof item.qaPairId === 'string' && item.qaPairId.trim()
            ? item.qaPairId.trim()
            : typeof item.questionId === 'string' && item.questionId.trim()
              ? item.questionId.trim()
              : `qa_${idx + 1}`;
        const answer =
          typeof item.answer === 'string'
            ? item.answer
            : typeof item.expectedAnswer === 'string'
              ? item.expectedAnswer
              : '';
        const diff =
          typeof item.difficulty === 'string' &&
          VALID_DIFFICULTIES.has(item.difficulty)
            ? (item.difficulty as QaPairDifficulty)
            : undefined;

        return {
          index: typeof item.index === 'number' ? item.index : idx + 1,
          qaPairId,
          question: typeof item.question === 'string' ? item.question : '',
          answer,
          ...(typeof item.category === 'string' && item.category
            ? { category: item.category }
            : {}),
          ...(diff ? { difficulty: diff } : {}),
          ...(Array.isArray(item.tags)
            ? { tags: item.tags.map(String).filter(Boolean) }
            : {}),
          beforeAnswer:
            typeof item.beforeAnswer === 'string' ? item.beforeAnswer : '',
          beforeStatus: bStatus,
          beforeScore: bScore,
          ...(typeof item.beforeReason === 'string' && item.beforeReason
            ? { beforeReason: item.beforeReason }
            : {}),
          afterAnswer:
            typeof item.afterAnswer === 'string' ? item.afterAnswer : '',
          afterStatus: aStatus,
          afterScore: aScore,
          ...(typeof item.afterReason === 'string' && item.afterReason
            ? { afterReason: item.afterReason }
            : {}),
          change,
          ...(typeof item.judgeModel === 'string'
            ? { judgeModel: item.judgeModel }
            : {}),
          ...(typeof item.judgeFallback === 'boolean'
            ? { judgeFallback: item.judgeFallback }
            : {}),
          ...(typeof item.beforeLatencyMs === 'number' &&
          item.beforeLatencyMs >= 0
            ? { beforeLatencyMs: Math.round(item.beforeLatencyMs) }
            : {}),
          ...(typeof item.afterLatencyMs === 'number' &&
          item.afterLatencyMs >= 0
            ? { afterLatencyMs: Math.round(item.afterLatencyMs) }
            : {}),
          ...(typeof item.humanReviewed === 'boolean'
            ? { humanReviewed: item.humanReviewed }
            : {}),
          ...(typeof item.reviewNote === 'string' && item.reviewNote
            ? { reviewNote: item.reviewNote }
            : {}),
        };
      });

    const rawSummary = isRecord(rawReport.summary) ? rawReport.summary : null;
    const judgeMode: JudgeMode =
      rawSummary?.judgeMode === 'llm' ? 'llm' : 'text';
    const summary = computeSummaryMetrics(
      preservedItems as unknown as GradedQaComparison[],
      judgeMode,
    );

    return insertImportedReportSnapshot(db, {
      name,
      datasetId,
      datasetName,
      platformName,
      connectorId,
      modelingSummary,
      notes,
      tags,
      qualityGate,
      ontologyText,
      ontologyFileName,
      sourceDocuments,
      summary,
      items: preservedItems,
    });
  }

  const qaCases: ScorableQaCase[] =
    linkedQaCases.length > 0
      ? linkedQaCases
      : rawItems.filter(isRecord).map((item, idx) => {
          const qText =
            typeof item.question === 'string' ? item.question.trim() : '';
          if (!qText) {
            throw new ValidationError(
              `Imported item at index ${idx} is missing 'question' (or provide datasetId to link an existing Dataset).`,
            );
          }
          return {
            id:
              (typeof item.qaPairId === 'string' && item.qaPairId.trim()) ||
              (typeof item.questionId === 'string' && item.questionId.trim()) ||
              `qa_${idx + 1}`,
            question: qText,
            answer:
              typeof item.answer === 'string'
                ? item.answer
                : typeof item.expectedAnswer === 'string'
                  ? item.expectedAnswer
                  : '',
          };
        });

  const submitted: SubmittedQaAnswer[] = rawItems
    .filter(isRecord)
    .map((item, idx) => ({
      qaPairId:
        (typeof item.qaPairId === 'string' && item.qaPairId.trim()) ||
        (typeof item.questionId === 'string' && item.questionId.trim()) ||
        qaCases[idx]?.id,
      question: typeof item.question === 'string' ? item.question : undefined,
      answer:
        typeof item.answer === 'string'
          ? item.answer
          : typeof item.expectedAnswer === 'string'
            ? item.expectedAnswer
            : undefined,
      beforeAnswer:
        typeof item.beforeAnswer === 'string' ? item.beforeAnswer : '',
      afterAnswer: typeof item.afterAnswer === 'string' ? item.afterAnswer : '',
      ...(typeof item.beforeLatencyMs === 'number'
        ? { beforeLatencyMs: item.beforeLatencyMs }
        : {}),
      ...(typeof item.afterLatencyMs === 'number'
        ? { afterLatencyMs: item.afterLatencyMs }
        : {}),
    }));

  const graded = await gradeWithActiveJudge(
    db,
    qaCases,
    submitted,
    options.fetchImpl,
  );
  const items: ReportItemComparison[] = graded.items.map((item) => ({
    ...item,
    ...(item.difficulty
      ? { difficulty: item.difficulty as QaPairDifficulty }
      : { difficulty: undefined }),
  }));

  return insertImportedReportSnapshot(db, {
    name,
    datasetId,
    datasetName,
    platformName,
    connectorId,
    modelingSummary,
    notes,
    tags,
    qualityGate,
    ontologyText,
    ontologyFileName,
    sourceDocuments,
    summary: graded.summary,
    items,
  });
}

export async function importReportsFromUploadedFile(
  db: AppDatabase,
  params: {
    fileName: string;
    content: Buffer;
    name?: string;
    platformName?: string;
    datasetId?: string;
    datasetName?: string;
    regrade?: boolean;
    fetchImpl?: typeof globalThis.fetch;
  },
): Promise<ReportImportResult> {
  const rawText = params.content.toString('utf8').replace(/^\uFEFF/, '').trim();
  if (!rawText) {
    throw new ValidationError('Uploaded report file is empty.');
  }

  const fallbackTitle =
    params.fileName
      .replace(
        /\.(oeval\.html|report\.json|bundle\.json|json|jsonl|csv|html)$/i,
        '',
      )
      .trim()
      .slice(0, 32) || 'Imported Report';
  const lowerName = params.fileName.toLowerCase();

  if (
    lowerName.endsWith('.html') ||
    rawText.startsWith('<!DOCTYPE html') ||
    rawText.startsWith('<html')
  ) {
    const match = rawText.match(
      /<script[^>]*id=["']oeval-report-json["'][^>]*>([\s\S]*?)<\/script>/i,
    );
    if (!match?.[1]) {
      throw new ValidationError(
        'Uploaded HTML file does not contain an embedded OntologyEvaluation report payload.',
      );
    }
    let parsedHtmlPayload: unknown;
    try {
      parsedHtmlPayload = JSON.parse(match[1]);
    } catch {
      throw new ValidationError(
        'Embedded JSON payload inside HTML report is corrupted.',
      );
    }
    const reportObj =
      isRecord(parsedHtmlPayload) && isRecord(parsedHtmlPayload.report)
        ? parsedHtmlPayload.report
        : isRecord(parsedHtmlPayload)
          ? parsedHtmlPayload
          : null;
    if (!reportObj) {
      throw new ValidationError('Invalid embedded report object in HTML file.');
    }
    const imported = await importStructuredReportObject(db, reportObj, {
      nameOverride: params.name,
      platformNameOverride: params.platformName,
      datasetIdOverride: params.datasetId,
      datasetNameOverride: params.datasetName,
      regrade: params.regrade,
      fallbackTitle,
      fetchImpl: params.fetchImpl,
    });
    return { importedCount: 1, reports: [imported] };
  }

  if (
    lowerName.endsWith('.json') ||
    lowerName.endsWith('.jsonl') ||
    rawText.startsWith('{') ||
    rawText.startsWith('[')
  ) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawText);
    } catch {
      try {
        const lines = rawText
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0)
          .map((l) => JSON.parse(l) as unknown);
        parsed = { items: lines };
      } catch {
        throw new ValidationError('Failed to parse uploaded JSON report file.');
      }
    }

    if (Array.isArray(parsed)) {
      const imported = await importStructuredReportObject(
        db,
        { items: parsed },
        {
          nameOverride: params.name,
          platformNameOverride: params.platformName,
          datasetIdOverride: params.datasetId,
          datasetNameOverride: params.datasetName,
          regrade: params.regrade,
          fallbackTitle,
          fetchImpl: params.fetchImpl,
        },
      );
      return { importedCount: 1, reports: [imported] };
    }

    if (isRecord(parsed)) {
      if (Array.isArray(parsed.reports)) {
        if (parsed.reports.length === 0) {
          throw new ValidationError('Report bundle contains zero reports.');
        }
        const importedList: Report[] = [];
        for (let i = 0; i < parsed.reports.length; i += 1) {
          const entry = parsed.reports[i];
          if (!isRecord(entry)) continue;
          const singleName =
            params.name && parsed.reports.length === 1
              ? params.name
              : undefined;
          const rpt = await importStructuredReportObject(db, entry, {
            nameOverride: singleName,
            platformNameOverride: params.platformName,
            datasetIdOverride: params.datasetId,
            datasetNameOverride: params.datasetName,
            regrade: params.regrade,
            fallbackTitle: `${fallbackTitle}-${i + 1}`,
            fetchImpl: params.fetchImpl,
          });
          importedList.push(rpt);
        }
        return { importedCount: importedList.length, reports: importedList };
      }

      const targetObj = isRecord(parsed.report) ? parsed.report : parsed;
      const imported = await importStructuredReportObject(db, targetObj, {
        nameOverride: params.name,
        platformNameOverride: params.platformName,
        datasetIdOverride: params.datasetId,
        datasetNameOverride: params.datasetName,
        regrade: params.regrade,
        fallbackTitle,
        fetchImpl: params.fetchImpl,
      });
      return { importedCount: 1, reports: [imported] };
    }
  }

  const csvItems = parseCsvReportItems(rawText);
  const imported = await importStructuredReportObject(
    db,
    { items: csvItems },
    {
      nameOverride: params.name,
      platformNameOverride: params.platformName,
      datasetIdOverride: params.datasetId,
      datasetNameOverride: params.datasetName,
      regrade: params.regrade,
      fallbackTitle,
      fetchImpl: params.fetchImpl,
    },
  );
  return { importedCount: 1, reports: [imported] };
}
