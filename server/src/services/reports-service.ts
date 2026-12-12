import type {
  CreateReportReq,
  DatasetFile,
  DatasetQuestion,
  IntegrationMode,
  Report,
  ReportPage,
  ReportQuestionComparison,
  ReportSummary,
} from "@ontology-evaluation/api/types";
import { getDb, getSqliteClient } from "../db/index.js";
import {
  ApiHttpError,
  makeId,
  nowIso,
  optionalString,
  requireString,
} from "../lib/errors.js";
import { gradeBeforeAfterWithActiveJudge } from "../settings/judge-store.js";
import { getDataset } from "./datasets-service.js";
import { getPlatform } from "./platforms-service.js";

interface ReportRow {
  id: string;
  name: string;
  evaluation_id: string;
  dataset_id: string;
  dataset_name: string;
  platform_id: string;
  platform_name: string;
  integration_mode: IntegrationMode;
  modeling_summary: string;
  source_files_json: string;
  summary_json: string;
  items_json: string;
  created_at: string;
  updated_at: string;
}

interface ExistingEvalLookupRow {
  id: string;
  name: string;
  dataset_id: string;
  dataset_name: string;
  platform_id: string;
  platform_name: string;
  integration_mode: IntegrationMode;
}

function mapReportRow(row: ReportRow, includeDetails: boolean): Report {
  const summary = JSON.parse(row.summary_json) as ReportSummary;
  const sourceFiles = JSON.parse(row.source_files_json) as DatasetFile[];
  return {
    id: row.id,
    name: row.name,
    evaluationId: row.evaluation_id,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    platformId: row.platform_id,
    platformName: row.platform_name,
    integrationMode: row.integration_mode,
    modelingSummary: row.modeling_summary,
    sourceFiles,
    summary,
    ...(includeDetails
      ? { items: JSON.parse(row.items_json) as ReportQuestionComparison[] }
      : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function upsertEvaluationReport(params: {
  name: string;
  evaluationId: string;
  datasetId: string;
  datasetName: string;
  platformId: string;
  platformName: string;
  integrationMode: IntegrationMode;
  modelingSummary: string;
  sourceFiles: DatasetFile[];
  summary: ReportSummary;
  items: ReportQuestionComparison[];
}): Report {
  const db = getSqliteClient();
  const existing = db
    .prepare("SELECT id FROM reports WHERE evaluation_id = ?")
    .get(params.evaluationId) as { id: string } | undefined;

  const now = nowIso();
  const sourceFilesJson = JSON.stringify(params.sourceFiles);
  const summaryJson = JSON.stringify(params.summary);
  const itemsJson = JSON.stringify(params.items);

  if (existing) {
    db.prepare(
      `UPDATE reports
       SET name = ?, dataset_id = ?, dataset_name = ?, platform_id = ?, platform_name = ?,
           integration_mode = ?, modeling_summary = ?, source_files_json = ?,
           summary_json = ?, items_json = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      params.name,
      params.datasetId,
      params.datasetName,
      params.platformId,
      params.platformName,
      params.integrationMode,
      params.modelingSummary,
      sourceFilesJson,
      summaryJson,
      itemsJson,
      now,
      existing.id,
    );
    return getReport(existing.id);
  }

  const id = makeId("rpt");
  db.prepare(
    `INSERT INTO reports
      (id, name, evaluation_id, dataset_id, dataset_name, platform_id, platform_name,
       integration_mode, modeling_summary, source_files_json, summary_json, items_json,
       created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    params.name,
    params.evaluationId,
    params.datasetId,
    params.datasetName,
    params.platformId,
    params.platformName,
    params.integrationMode,
    params.modelingSummary,
    sourceFilesJson,
    summaryJson,
    itemsJson,
    now,
    now,
  );
  return getReport(id);
}

/**
 * Directly creates or updates a Before-Modeling vs After-Modeling Report (via REST API or MCP write_report).
 * Supports binding to an existing evaluationId / datasetId or writing a standalone one-shot report.
 */
export async function createDirectReport(
  input: CreateReportReq,
): Promise<Report> {
  const name = requireString(input.name, "name", 32);
  const rawItems = input.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new ApiHttpError(
      400,
      "Field 'items' must be a non-empty array of before/after question items.",
    );
  }

  const db = getSqliteClient();
  const now = nowIso();
  const modelingSummary =
    optionalString(input.modelingSummary, "modelingSummary", 4000) ?? "";

  let evaluationId = optionalString(input.evaluationId, "evaluationId", 32) ?? "";
  let datasetId = optionalString(input.datasetId, "datasetId", 32) ?? "";
  let datasetName = optionalString(input.datasetName, "datasetName", 64) ?? "";
  let platformId = optionalString(input.platformId, "platformId", 32) ?? "";
  let platformName = optionalString(input.platformName, "platformName", 64) ?? "";
  let integrationMode: IntegrationMode = input.integrationMode ?? "mcp";

  let existingEval: ExistingEvalLookupRow | undefined;
  if (evaluationId) {
    existingEval = db
      .prepare(
        `SELECT id, name, dataset_id, dataset_name, platform_id, platform_name, integration_mode
         FROM evaluations WHERE id = ?`,
      )
      .get(evaluationId) as ExistingEvalLookupRow | undefined;
    if (!existingEval) {
      throw new ApiHttpError(404, `Evaluation '${evaluationId}' was not found.`);
    }
    datasetId = datasetId || existingEval.dataset_id;
    datasetName = datasetName || existingEval.dataset_name;
    platformId = platformId || existingEval.platform_id;
    platformName = platformName || existingEval.platform_name;
    if (!input.integrationMode) {
      integrationMode = existingEval.integration_mode;
    }
  }

  if (platformId && !existingEval) {
    const plat = getPlatform(platformId);
    platformName = platformName || plat.name || platformId;
    if (!input.integrationMode && plat.integrationMode) {
      integrationMode = plat.integrationMode;
    }
  }
  if (!platformId) {
    platformId = "plat_mcp";
  }
  if (!platformName) {
    platformName = "MCP Agent";
  }

  let questions: DatasetQuestion[] = [];
  let sourceFiles: DatasetFile[] = [];

  // Check whether datasetId points to an uploaded Dataset in SQLite
  if (datasetId) {
    const dsExists = db
      .prepare("SELECT id FROM datasets WHERE id = ?")
      .get(datasetId) as { id: string } | undefined;
    if (dsExists) {
      const ds = getDataset(datasetId);
      datasetName = datasetName || ds.name || datasetId;
      sourceFiles = ds.files ?? [];
      questions = ds.questions ?? [];
    } else if (!existingEval) {
      throw new ApiHttpError(404, `Dataset '${datasetId}' was not found.`);
    }
  }

  if (!datasetId) {
    datasetId = "ds_adhoc";
  }
  if (!datasetName) {
    datasetName = name;
  }

  if (
    sourceFiles.length === 0 &&
    Array.isArray(input.sourceFileNames) &&
    input.sourceFileNames.length > 0
  ) {
    sourceFiles = input.sourceFileNames
      .map(fn => String(fn).trim())
      .filter(Boolean)
      .map((filename, idx) => ({
        id: `src_${idx + 1}`,
        datasetId,
        filename,
        mimeType: "text/plain",
        sizeBytes: 0,
        createdAt: now,
      }));
  }

  // If no dataset questions exist (standalone ad-hoc report), construct questions directly from items
  if (questions.length === 0) {
    questions = rawItems.map((item, idx) => {
      const qText = (item.question ?? "").trim();
      if (!qText) {
        throw new ApiHttpError(
          400,
          `Item at index ${idx} is missing 'question' (required when writing a standalone report without a dataset).`,
        );
      }
      return {
        id: item.questionId?.trim() || `q_${idx + 1}`,
        datasetId,
        question: qText,
        expectedAnswer: (item.expectedAnswer ?? "").trim(),
        createdAt: now,
      };
    });
  }

  // Ensure every standalone item carries a questionId matching our constructed question list if omitted
  const normalizedItems = rawItems.map((item, idx) => ({
    ...item,
    questionId: item.questionId?.trim() || questions[idx]?.id || `q_${idx + 1}`,
  }));

  const graded = await gradeBeforeAfterWithActiveJudge(
    getDb(),
    questions,
    normalizedItems,
  );

  if (!evaluationId) {
    evaluationId = makeId("eval");
    db.prepare(
      `INSERT INTO evaluations
        (id, name, description, dataset_id, dataset_name, platform_id, platform_name,
         integration_mode, status, error_message, external_task_id, report_id,
         before_accuracy, after_accuracy, accuracy_delta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'completed', NULL, NULL, NULL, ?, ?, ?, ?, ?)`,
    ).run(
      evaluationId,
      name,
      modelingSummary.slice(0, 1024),
      datasetId,
      datasetName,
      platformId,
      platformName,
      integrationMode,
      graded.summary.beforeAccuracy ?? 0,
      graded.summary.afterAccuracy ?? 0,
      graded.summary.accuracyDelta ?? 0,
      now,
      now,
    );
  }

  const report = upsertEvaluationReport({
    name,
    evaluationId,
    datasetId,
    datasetName,
    platformId,
    platformName,
    integrationMode,
    modelingSummary,
    sourceFiles,
    summary: graded.summary,
    items: graded.items,
  });

  db.prepare(
    `UPDATE evaluations
     SET name = ?, platform_name = ?, dataset_name = ?, integration_mode = ?,
         status = 'completed', error_message = NULL, report_id = ?,
         before_accuracy = ?, after_accuracy = ?, accuracy_delta = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    name,
    platformName,
    datasetName,
    integrationMode,
    report.id ?? null,
    graded.summary.beforeAccuracy ?? 0,
    graded.summary.afterAccuracy ?? 0,
    graded.summary.accuracyDelta ?? 0,
    now,
    evaluationId,
  );

  return report;
}

export function listReports(limit: number, offset: number): ReportPage {
  const db = getSqliteClient();
  const total = (
    db.prepare("SELECT COUNT(*) AS c FROM reports").get() as { c: number }
  ).c;
  const rows = db
    .prepare(
      "SELECT * FROM reports ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?",
    )
    .all(limit, offset) as unknown as ReportRow[];

  return {
    items: rows.map(row => mapReportRow(row, false)),
    total,
    limit,
    offset,
  };
}

export function getReport(reportId: string): Report {
  const row = getSqliteClient()
    .prepare("SELECT * FROM reports WHERE id = ?")
    .get(reportId) as ReportRow | undefined;
  if (!row) {
    throw new ApiHttpError(404, `Report '${reportId}' was not found.`);
  }
  return mapReportRow(row, true);
}

export function deleteReport(reportId: string): void {
  const existing = getSqliteClient()
    .prepare("SELECT evaluation_id FROM reports WHERE id = ?")
    .get(reportId) as { evaluation_id: string } | undefined;
  if (!existing) {
    throw new ApiHttpError(404, `Report '${reportId}' was not found.`);
  }
  const db = getSqliteClient();
  db.prepare("DELETE FROM reports WHERE id = ?").run(reportId);
  db.prepare("UPDATE evaluations SET report_id = NULL WHERE id = ?").run(
    existing.evaluation_id,
  );
}

export async function regradeReport(reportId: string): Promise<Report> {
  const existing = getReport(reportId);
  const existingItems = existing.items ?? [];
  const questions: DatasetQuestion[] = existingItems.map((item, idx) => ({
    id: item.questionId || `q_${idx + 1}`,
    datasetId: existing.datasetId,
    question: item.question ?? "",
    expectedAnswer: item.expectedAnswer ?? "",
  }));

  const submitted = existingItems.map((item, idx) => ({
    questionId: item.questionId || `q_${idx + 1}`,
    question: item.question ?? "",
    expectedAnswer: item.expectedAnswer ?? "",
    beforeAnswer: item.beforeAnswer ?? "",
    afterAnswer: item.afterAnswer ?? "",
  }));

  const db = getSqliteClient();
  const graded = await gradeBeforeAfterWithActiveJudge(
    getDb(),
    questions,
    submitted,
  );
  const now = nowIso();

  db.prepare(
    `UPDATE reports
     SET summary_json = ?, items_json = ?, updated_at = ?
     WHERE id = ?`,
  ).run(
    JSON.stringify(graded.summary),
    JSON.stringify(graded.items),
    now,
    reportId,
  );

  if (existing.evaluationId) {
    db.prepare(
      `UPDATE evaluations
       SET before_accuracy = ?, after_accuracy = ?, accuracy_delta = ?, updated_at = ?
       WHERE id = ?`,
    ).run(
      graded.summary.beforeAccuracy ?? 0,
      graded.summary.afterAccuracy ?? 0,
      graded.summary.accuracyDelta ?? 0,
      now,
      existing.evaluationId,
    );
  }

  return getReport(reportId);
}
