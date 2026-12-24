import {
  ConnectorId,
  ReportSourceType,
  type BatchDeleteReportsReq,
  type BatchDeleteReportsResp,
  type CreateReportReq,
  type DatasetDocument,
  type QaPairDifficulty,
  type QualityGateConfig,
  type Report,
  type ReportItemComparison,
  type ReportPage,
  type ReportSummary,
} from '@ontology-evaluation/api/types';
import { count, desc, eq, inArray, like, or } from 'drizzle-orm';
import { getDataset } from '../datasets/dataset-store.js';
import { listDatasetDocuments } from '../datasets/document-store.js';
import { listAllDatasetQaPairs } from '../datasets/qa-pair-store.js';
import type { AppDatabase } from '../db/index.js';
import { getPlatform } from '../platforms/platform-store.js';
import { gradeWithActiveJudge } from '../settings/judge-store.js';
import {
  generateId,
  NotFoundError,
  nowIso,
  ValidationError,
} from '../shared/errors.js';
import {
  evaluateQualityGate,
  normalizeQualityGate,
} from '../shared/quality-gate.js';
import {
  computeSummaryMetrics,
  type GradedQaComparison,
  type ScorableQaCase,
  type SubmittedQaAnswer,
} from '../shared/scorer.js';
import type { ImportedReportSeed } from './report-io.js';
import { ensureReportTable, report } from './schema.js';

export type ReportRow = typeof report.$inferSelect;

const VALID_CONNECTOR_IDS = new Set<string>(Object.values(ConnectorId));

function normalizeTags(rawTags?: readonly string[]): string[] {
  if (!Array.isArray(rawTags)) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of rawTags) {
    const clean = String(raw ?? '').trim().slice(0, 32);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= 20) {
        break;
      }
    }
  }
  return out;
}

export function toPublicReport(row: ReportRow, includeDetails: boolean): Report {
  const ontologyText = row.ontologyText ?? '';
  const ontologyFileName = row.ontologyFileName ?? '';
  const qualityGate = row.qualityGate ?? null;
  const gateResult = evaluateQualityGate(qualityGate, row.summary);

  const result: Report = {
    id: row.id,
    name: row.name,
    evaluationName: row.evaluationName ?? '',
    sourceType: row.sourceType ?? ReportSourceType.evaluation,
    datasetId: row.datasetId,
    datasetName: row.datasetName,
    platformId: row.platformId,
    platformName: row.platformName,
    modelingSummary: row.modelingSummary ?? '',
    ...(ontologyFileName ? { ontologyFileName } : {}),
    ...(includeDetails && ontologyText ? { ontologyText } : {}),
    tags: Array.isArray(row.tags) ? row.tags : [],
    notes: row.notes ?? '',
    sourceDocuments: Array.isArray(row.sourceDocuments)
      ? row.sourceDocuments
      : [],
    summary: row.summary,
    qualityGate,
    gateResult,
    ...(includeDetails
      ? { items: Array.isArray(row.items) ? row.items : [] }
      : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
  if (row.connectorId) {
    result.connectorId = row.connectorId;
  }
  return result;
}

export function createReport(db: AppDatabase, req: CreateReportReq): Report {
  ensureReportTable(db);
  const name = req.name?.trim();
  if (!name) {
    throw new ValidationError("Field 'name' must not be empty.");
  }
  const platformId = req.platformId?.trim() || '';
  const platformName = req.platformName?.trim() || '';
  const datasetId = req.datasetId?.trim() || '';
  const datasetName = req.datasetName?.trim() || '';
  if (!platformId || !platformName || !datasetId || !datasetName) {
    throw new ValidationError(
      "Fields 'platformId', 'platformName', 'datasetId', and 'datasetName' are required when 'items' is omitted.",
    );
  }
  const connectorId: ConnectorId | null = req.connectorId ?? null;
  if (connectorId !== null && !VALID_CONNECTOR_IDS.has(connectorId)) {
    throw new ValidationError(
      `Unsupported connectorId '${String(connectorId)}'.`,
    );
  }

  const id = generateId('rpt');
  const now = nowIso();
  const evaluationName = (req.evaluationName ?? '').trim().slice(0, 128);
  const modelingSummary = (req.modelingSummary ?? '').trim().slice(0, 4000);
  const ontologyText = (req.ontologyText ?? '').slice(0, 524288);
  const ontologyFileName = (
    req.ontologyFileName?.trim() || (ontologyText ? 'generated-ontology.ttl' : '')
  ).slice(0, 128);
  const qualityGate = normalizeQualityGate(req.qualityGate ?? null);
  const summary = computeSummaryMetrics([], 'text');
  const sourceDocuments =
    datasetId && datasetId !== 'ds_adhoc' && datasetId !== 'ds_imported'
      ? (listDatasetDocuments(db, datasetId, 200, 0)?.items ?? [])
      : [];

  db.insert(report)
    .values({
      id,
      name: name.slice(0, 128),
      evaluationName,
      sourceType: ReportSourceType.evaluation,
      platformId,
      platformName: platformName.slice(0, 64),
      connectorId,
      datasetId,
      datasetName: datasetName.slice(0, 64),
      modelingSummary,
      notes: '',
      tags: [],
      qualityGate,
      ontologyFileName,
      ontologyText,
      sourceDocuments,
      summary,
      items: [],
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return getReport(db, id);
}

export function insertImportedReportSnapshot(
  db: AppDatabase,
  params: {
    name: string;
    evaluationName?: string;
    datasetId?: string;
    datasetName: string;
    platformId?: string;
    platformName: string;
    connectorId?: ConnectorId | null;
    modelingSummary?: string;
    notes?: string;
    tags?: readonly string[];
    qualityGate?: QualityGateConfig | null;
    ontologyText?: string | null;
    ontologyFileName?: string | null;
    sourceDocuments?: DatasetDocument[];
    summary: ReportSummary;
    items: ReportItemComparison[];
  },
): Report {
  ensureReportTable(db);
  const id = generateId('rpt');
  const now = nowIso();
  const qualityGate = normalizeQualityGate(params.qualityGate ?? null);
  const ontologyText =
    typeof params.ontologyText === 'string'
      ? params.ontologyText.slice(0, 524288)
      : '';
  const ontologyFileName =
    typeof params.ontologyFileName === 'string'
      ? params.ontologyFileName.slice(0, 255)
      : '';
  const connectorId =
    params.connectorId && VALID_CONNECTOR_IDS.has(params.connectorId)
      ? params.connectorId
      : null;

  db.insert(report)
    .values({
      id,
      name: params.name.slice(0, 128),
      evaluationName: (params.evaluationName ?? '').slice(0, 128),
      sourceType: ReportSourceType.imported,
      datasetId: params.datasetId || 'ds_imported',
      datasetName: params.datasetName || params.name,
      platformId: params.platformId || 'plat_imported',
      platformName: params.platformName || 'External Platform',
      connectorId,
      modelingSummary: (params.modelingSummary ?? '').slice(0, 4000),
      notes: (params.notes ?? '').slice(0, 4000),
      tags: normalizeTags(params.tags),
      qualityGate,
      ontologyFileName,
      ontologyText,
      sourceDocuments: params.sourceDocuments ?? [],
      summary: params.summary,
      items: params.items,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return getReport(db, id);
}

export async function createDirectReport(
  db: AppDatabase,
  req: CreateReportReq,
  options?: {
    sourceType?: ReportSourceType;
    fetchImpl?: typeof globalThis.fetch;
  },
): Promise<Report> {
  ensureReportTable(db);
  if (!Array.isArray(req.items) || req.items.length === 0) {
    return createReport(db, req);
  }

  const name = req.name?.trim();
  if (!name) {
    throw new ValidationError("Field 'name' must not be empty.");
  }

  const now = nowIso();
  const evaluationName = (req.evaluationName ?? '').trim().slice(0, 128);
  const modelingSummary = (req.modelingSummary ?? '').trim().slice(0, 4000);
  const ontologyText = (req.ontologyText ?? '').slice(0, 524288);
  const ontologyFileName = (
    req.ontologyFileName?.trim() || (ontologyText ? 'generated-ontology.ttl' : '')
  ).slice(0, 128);

  let datasetId = req.datasetId?.trim() || '';
  let datasetName = req.datasetName?.trim() || '';
  let platformId = req.platformId?.trim() || '';
  let platformName = req.platformName?.trim() || '';
  let connectorId: ConnectorId | null = req.connectorId ?? null;
  if (connectorId !== null && !VALID_CONNECTOR_IDS.has(connectorId)) {
    throw new ValidationError(`Unsupported connectorId '${String(connectorId)}'.`);
  }
  const qualityGate = normalizeQualityGate(req.qualityGate ?? null);

  if (platformId) {
    const plat = getPlatform(db, platformId);
    if (plat) {
      platformName = platformName || plat.name || platformId;
      if (req.connectorId === undefined) {
        connectorId = plat.connectorId ?? null;
      }
    }
  }
  if (!platformId) {
    platformId =
      options?.sourceType === ReportSourceType.mcp
        ? 'plat_mcp'
        : 'plat_external';
  }
  if (!platformName) {
    platformName =
      options?.sourceType === ReportSourceType.mcp
        ? 'MCP Agent'
        : 'External Platform';
  }

  let qaCases: ScorableQaCase[] = [];
  let sourceDocuments: DatasetDocument[] = [];

  if (datasetId && datasetId !== 'ds_adhoc' && datasetId !== 'ds_imported') {
    const ds = getDataset(db, datasetId);
    if (ds) {
      datasetName = datasetName || ds.name || datasetId;
      const docPage = listDatasetDocuments(db, datasetId, 200, 0);
      sourceDocuments = docPage?.items ?? [];
      qaCases = listAllDatasetQaPairs(db, datasetId).map((qa) => ({
        id: qa.id,
        question: qa.question ?? '',
        answer: qa.answer ?? '',
        category: qa.category,
        difficulty: qa.difficulty,
        tags: qa.tags,
        gradingRubric: qa.gradingRubric,
      }));
    } else {
      throw new NotFoundError(`Dataset '${datasetId}' was not found.`);
    }
  }

  if (!datasetId) {
    datasetId = 'ds_adhoc';
  }
  if (!datasetName) {
    datasetName = name;
  }

  if (
    sourceDocuments.length === 0 &&
    Array.isArray(req.sourceDocumentNames) &&
    req.sourceDocumentNames.length > 0
  ) {
    sourceDocuments = req.sourceDocumentNames
      .map((fn) => String(fn).trim())
      .filter(Boolean)
      .map((fileName, idx) => ({
        id: `doc_${idx + 1}`,
        datasetId,
        fileName,
        mimeType: 'text/plain',
        sizeBytes: 0,
        createdAt: now,
      }));
  }

  if (qaCases.length === 0) {
    qaCases = req.items.map((item, idx) => {
      const qText = (item.question ?? '').trim();
      if (!qText) {
        throw new ValidationError(
          `Item at index ${idx} is missing 'question' (required when writing a standalone report without a dataset).`,
        );
      }
      return {
        id: item.qaPairId?.trim() || `qa_${idx + 1}`,
        question: qText,
        answer: (item.answer ?? '').trim(),
      };
    });
  }

  const submitted: SubmittedQaAnswer[] = req.items.map((item, idx) => {
    const explicitId = item.qaPairId?.trim();
    const hasQuestionText = Boolean(item.question?.trim());
    const resolvedId =
      explicitId ||
      (hasQuestionText ? undefined : qaCases[idx]?.id || `qa_${idx + 1}`);
    return {
      ...(resolvedId ? { qaPairId: resolvedId } : {}),
      question: item.question,
      answer: item.answer,
      beforeAnswer: item.beforeAnswer,
      afterAnswer: item.afterAnswer,
      beforeStatus: item.beforeStatus,
      beforeScore: item.beforeScore,
      afterStatus: item.afterStatus,
      afterScore: item.afterScore,
      beforeLatencyMs: item.beforeLatencyMs,
      afterLatencyMs: item.afterLatencyMs,
    };
  });

  const graded = await gradeWithActiveJudge(
    db,
    qaCases,
    submitted,
    options?.fetchImpl,
  );

  const items: ReportItemComparison[] = graded.items.map((item) => ({
    ...item,
    ...(item.difficulty
      ? { difficulty: item.difficulty as QaPairDifficulty }
      : { difficulty: undefined }),
  }));

  const sourceType = options?.sourceType ?? ReportSourceType.mcp;
  const reportId = generateId('rpt');

  db.insert(report)
    .values({
      id: reportId,
      name: name.slice(0, 128),
      evaluationName,
      sourceType,
      datasetId,
      datasetName: datasetName.slice(0, 64),
      platformId,
      platformName: platformName.slice(0, 64),
      connectorId,
      modelingSummary,
      notes: '',
      tags: [],
      qualityGate,
      ontologyFileName,
      ontologyText,
      sourceDocuments,
      summary: graded.summary,
      items,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  return getReport(db, reportId);
}

export function listReports(
  db: AppDatabase,
  limit: number,
  offset: number,
  query?: string,
): ReportPage {
  ensureReportTable(db);
  const needle = query?.trim();
  const whereClause = needle
    ? or(
        like(report.name, `%${needle}%`),
        like(report.evaluationName, `%${needle}%`),
        like(report.datasetName, `%${needle}%`),
        like(report.platformName, `%${needle}%`),
        like(report.notes, `%${needle}%`),
      )
    : undefined;

  const totalRow = db
    .select({ total: count() })
    .from(report)
    .where(whereClause)
    .get();

  const rows = db
    .select()
    .from(report)
    .where(whereClause)
    .orderBy(desc(report.updatedAt), desc(report.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map((row) => toPublicReport(row, false)),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getReport(db: AppDatabase, reportId: string): Report {
  ensureReportTable(db);
  const row = db
    .select()
    .from(report)
    .where(eq(report.id, reportId))
    .get();
  if (!row) {
    throw new NotFoundError(`Report '${reportId}' was not found.`);
  }
  return toPublicReport(row, true);
}

export function getReportsByIds(
  db: AppDatabase,
  ids: readonly string[],
): Map<string, Report> {
  ensureReportTable(db);
  const result = new Map<string, Report>();
  if (ids.length === 0) {
    return result;
  }

  const rows = db.select().from(report).where(inArray(report.id, [...ids])).all();
  for (const row of rows) {
    result.set(row.id, toPublicReport(row, true));
  }
  return result;
}

export function importReportsBatch(
  db: AppDatabase,
  seeds: readonly ImportedReportSeed[],
): Report[] {
  ensureReportTable(db);
  const now = nowIso();

  return db.transaction((tx) => {
    const createdItems: Report[] = [];

    for (const seed of seeds) {
      const id = generateId('rpt');
      const createdAt = seed.createdAt ?? now;
      const items = seed.items ?? [];
      const summary =
        seed.summary ??
        computeSummaryMetrics(items as unknown as GradedQaComparison[], 'text');
      const qualityGate = normalizeQualityGate(seed.qualityGate ?? null);
      const tags = normalizeTags(seed.tags);

      const values: typeof report.$inferInsert = {
        id,
        name: seed.name,
        evaluationName: seed.evaluationName,
        sourceType: seed.sourceType ?? ReportSourceType.imported,
        datasetId: seed.datasetId,
        datasetName: seed.datasetName,
        platformId: seed.platformId,
        platformName: seed.platformName,
        connectorId: seed.connectorId,
        modelingSummary: seed.modelingSummary ?? '',
        tags,
        notes: seed.notes ?? '',
        qualityGate,
        ontologyFileName: seed.ontologyFileName ?? '',
        ontologyText: seed.ontologyText ?? '',
        sourceDocuments: seed.sourceDocuments ?? [],
        summary,
        items,
        createdAt,
        updatedAt: now,
      };

      tx.insert(report).values(values).run();
      createdItems.push(toPublicReport(values as ReportRow, false));
    }

    return createdItems;
  });
}

export function deleteReport(db: AppDatabase, reportId: string): void {
  ensureReportTable(db);
  const existing = db
    .select({ id: report.id })
    .from(report)
    .where(eq(report.id, reportId))
    .get();
  if (!existing) {
    throw new NotFoundError(`Report '${reportId}' was not found.`);
  }

  db.delete(report).where(eq(report.id, reportId)).run();
}

export function batchDeleteReports(
  db: AppDatabase,
  req: BatchDeleteReportsReq,
): BatchDeleteReportsResp {
  ensureReportTable(db);
  const ids = [
    ...new Set(
      req.reportIds.map((id) => String(id ?? '').trim()).filter(Boolean),
    ),
  ].slice(0, 200);
  if (ids.length === 0) {
    throw new ValidationError("Field 'reportIds' must not be empty.");
  }

  return db.transaction((tx) => {
    const existingRows = tx
      .select({ id: report.id })
      .from(report)
      .where(inArray(report.id, ids))
      .all();
    if (existingRows.length === 0) {
      return { deletedCount: 0 };
    }

    const result = tx
      .delete(report)
      .where(
        inArray(
          report.id,
          existingRows.map((r) => r.id),
        ),
      )
      .run();

    return { deletedCount: Number(result.changes) };
  });
}
