import type {
  CreateEvaluationReq,
  Evaluation,
  EvaluationPackage,
  EvaluationPage,
  EvaluationStatus,
  IntegrationMode,
  SubmitEvaluationAnswersReq,
  SubmittedAnswerItem,
} from "@ontology-evaluation/api/types";
import { getDb, getSqliteClient } from "../db/index.js";
import {
  ApiHttpError,
  makeId,
  nowIso,
  optionalString,
  requireString,
} from "../lib/errors.js";
import {
  parseCombinedAnswersFile,
  parseSingleStageAnswersFile,
} from "../lib/parsers.js";
import { gradeBeforeAfterWithActiveJudge } from "../settings/judge-store.js";
import { executeHttpConnectorEvaluation } from "./connector-runner.js";
import {
  getDataset,
  listDatasetFilesWithContent,
} from "./datasets-service.js";
import {
  getPlatformInternal,
  isHttpIntegrationMode,
} from "./platforms-service.js";
import { upsertEvaluationReport } from "./reports-service.js";

interface EvaluationRow {
  id: string;
  name: string;
  description: string;
  dataset_id: string;
  dataset_name: string;
  platform_id: string;
  platform_name: string;
  integration_mode: IntegrationMode;
  status: EvaluationStatus;
  error_message: string | null;
  external_task_id: string | null;
  report_id: string | null;
  before_accuracy: number | null;
  after_accuracy: number | null;
  accuracy_delta: number | null;
  created_at: string;
  updated_at: string;
}

function mapEvaluationRow(row: EvaluationRow): Evaluation {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    datasetId: row.dataset_id,
    datasetName: row.dataset_name,
    platformId: row.platform_id,
    platformName: row.platform_name,
    integrationMode: row.integration_mode,
    status: row.status,
    errorMessage: row.error_message,
    externalTaskId: row.external_task_id,
    reportId: row.report_id,
    beforeAccuracy: row.before_accuracy,
    afterAccuracy: row.after_accuracy,
    accuracyDelta: row.accuracy_delta,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function requireEvaluationRow(evaluationId: string): EvaluationRow {
  const row = getSqliteClient()
    .prepare("SELECT * FROM evaluations WHERE id = ?")
    .get(evaluationId) as EvaluationRow | undefined;
  if (!row) {
    throw new ApiHttpError(404, `Evaluation '${evaluationId}' was not found.`);
  }
  return row;
}

export function listEvaluations(limit: number, offset: number): EvaluationPage {
  const db = getSqliteClient();
  const total = (
    db.prepare("SELECT COUNT(*) AS c FROM evaluations").get() as { c: number }
  ).c;
  const rows = db
    .prepare(
      "SELECT * FROM evaluations ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?",
    )
    .all(limit, offset) as unknown as EvaluationRow[];

  return {
    items: rows.map(mapEvaluationRow),
    total,
    limit,
    offset,
  };
}

export function getEvaluation(evaluationId: string): Evaluation {
  return mapEvaluationRow(requireEvaluationRow(evaluationId));
}

export function deleteEvaluation(evaluationId: string): void {
  requireEvaluationRow(evaluationId);
  getSqliteClient().prepare("DELETE FROM evaluations WHERE id = ?").run(evaluationId);
}

export function getEvaluationPackage(
  evaluationId: string,
  serverOrigin: string,
): EvaluationPackage {
  const ev = requireEvaluationRow(evaluationId);
  const dataset = getDataset(ev.dataset_id);
  const filesWithContent = listDatasetFilesWithContent(ev.dataset_id);
  const cleanOrigin = serverOrigin.replace(/\/+$/, "");

  return {
    evaluationId: ev.id,
    evaluationName: ev.name,
    datasetId: ev.dataset_id,
    datasetName: dataset.name ?? ev.dataset_name,
    submitUrl: `${cleanOrigin}/api/v1/evaluations/${ev.id}/submissions`,
    files: filesWithContent.map(({ meta, inlineText }) => ({
      id: meta.id,
      filename: meta.filename,
      mimeType: meta.mimeType,
      sizeBytes: meta.sizeBytes,
      content: inlineText,
      downloadUrl: `${cleanOrigin}/api/v1/datasets/${ev.dataset_id}/files/${meta.id}`,
    })),
    questions: (dataset.questions ?? []).map(q => ({
      id: q.id,
      question: q.question,
    })),
  };
}

async function finalizeEvaluationWithAnswers(
  evaluationId: string,
  answers: readonly SubmittedAnswerItem[],
  modelingSummary = "",
): Promise<Evaluation> {
  const ev = requireEvaluationRow(evaluationId);
  const dataset = getDataset(ev.dataset_id);
  const questions = dataset.questions ?? [];
  if (questions.length === 0) {
    throw new ApiHttpError(
      400,
      `Dataset '${dataset.name}' has no evaluation questions. Upload or add questions first.`,
    );
  }

  const db = getSqliteClient();
  const graded = await gradeBeforeAfterWithActiveJudge(getDb(), questions, answers);
  const report = upsertEvaluationReport({
    name: ev.name,
    evaluationId: ev.id,
    datasetId: ev.dataset_id,
    datasetName: dataset.name ?? ev.dataset_name,
    platformId: ev.platform_id,
    platformName: ev.platform_name,
    integrationMode: ev.integration_mode,
    modelingSummary,
    sourceFiles: dataset.files ?? [],
    summary: graded.summary,
    items: graded.items,
  });

  getSqliteClient()
    .prepare(
      `UPDATE evaluations
       SET status = 'completed',
           error_message = NULL,
           report_id = ?,
           before_accuracy = ?,
           after_accuracy = ?,
           accuracy_delta = ?,
           updated_at = ?
       WHERE id = ?`,
    )
    .run(
      report.id ?? null,
      graded.summary.beforeAccuracy ?? 0,
      graded.summary.afterAccuracy ?? 0,
      graded.summary.accuracyDelta ?? 0,
      nowIso(),
      evaluationId,
    );

  return getEvaluation(evaluationId);
}

function markEvaluationFailed(evaluationId: string, errorMessage: string): void {
  getSqliteClient()
    .prepare(
      `UPDATE evaluations
       SET status = 'failed', error_message = ?, updated_at = ?
       WHERE id = ?`,
    )
    .run(errorMessage.slice(0, 1024), nowIso(), evaluationId);
}

export async function createEvaluation(
  input: CreateEvaluationReq,
  serverOrigin: string,
): Promise<Evaluation> {
  const name = requireString(input.name, "name", 32);
  const description = optionalString(input.description, "description", 1024) ?? "";
  const datasetId = requireString(input.datasetId, "datasetId", 32);
  const platformId = requireString(input.platformId, "platformId", 32);

  const dataset = getDataset(datasetId);
  if ((dataset.questionCount ?? 0) === 0) {
    throw new ApiHttpError(
      400,
      `Dataset '${dataset.name}' has 0 evaluation questions. Upload a questions CSV/JSON file first.`,
    );
  }
  const platform = getPlatformInternal(platformId);

  const shouldStartHttp =
    input.autoStart !== false && isHttpIntegrationMode(platform.integration_mode);
  const initialStatus: EvaluationStatus = shouldStartHttp
    ? "running"
    : "awaiting_submission";

  const id = makeId("eval");
  const now = nowIso();
  getSqliteClient()
    .prepare(
      `INSERT INTO evaluations
        (id, name, description, dataset_id, dataset_name, platform_id, platform_name,
         integration_mode, status, error_message, external_task_id, report_id,
         before_accuracy, after_accuracy, accuracy_delta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, NULL, NULL, NULL, NULL, ?, ?)`,
    )
    .run(
      id,
      name,
      description,
      datasetId,
      dataset.name ?? datasetId,
      platformId,
      platform.name,
      platform.integration_mode,
      initialStatus,
      now,
      now,
    );

  if (shouldStartHttp) {
    launchBackgroundHttpRun(id, serverOrigin);
  }

  return getEvaluation(id);
}

function launchBackgroundHttpRun(evaluationId: string, serverOrigin: string): void {
  const ev = requireEvaluationRow(evaluationId);
  const platform = getPlatformInternal(ev.platform_id);
  const pkg = getEvaluationPackage(evaluationId, serverOrigin);

  void executeHttpConnectorEvaluation(platform, pkg, {
    isStillRunning: () => {
      const row = getSqliteClient()
        .prepare("SELECT status FROM evaluations WHERE id = ?")
        .get(evaluationId) as { status: string } | undefined;
      return row?.status === "running";
    },
    onExternalTaskId: (taskId: string) => {
      getSqliteClient()
        .prepare(
          "UPDATE evaluations SET external_task_id = ?, updated_at = ? WHERE id = ?",
        )
        .run(taskId, nowIso(), evaluationId);
    },
    onComplete: ({ answers, modelingSummary }) => {
      void finalizeEvaluationWithAnswers(
        evaluationId,
        answers,
        modelingSummary,
      ).catch(err => {
        markEvaluationFailed(
          evaluationId,
          err instanceof Error ? err.message : "Failed to grade platform answers.",
        );
      });
    },
    onFail: (errorMessage: string) => {
      markEvaluationFailed(evaluationId, errorMessage);
    },
  });
}

export function runEvaluation(
  evaluationId: string,
  serverOrigin: string,
): Evaluation {
  const ev = requireEvaluationRow(evaluationId);
  const platform = getPlatformInternal(ev.platform_id);
  if (!isHttpIntegrationMode(platform.integration_mode)) {
    throw new ApiHttpError(
      400,
      `Platform '${platform.name}' uses '${platform.integration_mode}' mode. Submit answers via API or file upload instead.`,
    );
  }
  const dataset = getDataset(ev.dataset_id);
  if ((dataset.questionCount ?? 0) === 0) {
    throw new ApiHttpError(
      400,
      `Dataset '${dataset.name}' has 0 evaluation questions.`,
    );
  }

  getSqliteClient()
    .prepare(
      `UPDATE evaluations
       SET platform_name = ?, integration_mode = ?, status = 'running',
           error_message = NULL, external_task_id = NULL, updated_at = ?
       WHERE id = ?`,
    )
    .run(platform.name, platform.integration_mode, nowIso(), evaluationId);

  launchBackgroundHttpRun(evaluationId, serverOrigin);
  return getEvaluation(evaluationId);
}

export async function submitEvaluationAnswers(
  evaluationId: string,
  input: SubmitEvaluationAnswersReq,
): Promise<Evaluation> {
  requireEvaluationRow(evaluationId);

  if (input.status === "failed") {
    const msg =
      optionalString(input.errorMessage, "errorMessage", 1024) ??
      "External platform reported evaluation failure.";
    markEvaluationFailed(evaluationId, msg);
    return getEvaluation(evaluationId);
  }

  const answers = input.answers ?? [];
  if (!Array.isArray(answers) || answers.length === 0) {
    throw new ApiHttpError(
      400,
      "Field 'answers' must be a non-empty array of { questionId, beforeAnswer, afterAnswer }.",
    );
  }
  const modelingSummary =
    optionalString(input.modelingSummary, "modelingSummary", 4000) ?? "";

  return finalizeEvaluationWithAnswers(evaluationId, answers, modelingSummary);
}

export async function uploadEvaluationResults(
  evaluationId: string,
  files: {
    combinedFile?: { filename: string; content: Buffer };
    beforeFile?: { filename: string; content: Buffer };
    afterFile?: { filename: string; content: Buffer };
  },
): Promise<Evaluation> {
  requireEvaluationRow(evaluationId);

  if (files.combinedFile) {
    const rows = parseCombinedAnswersFile(
      files.combinedFile.filename,
      files.combinedFile.content,
    );
    return finalizeEvaluationWithAnswers(evaluationId, rows);
  }

  if (files.beforeFile && files.afterFile) {
    const beforeRows = parseSingleStageAnswersFile(
      files.beforeFile.filename,
      files.beforeFile.content,
      "before",
    );
    const afterRows = parseSingleStageAnswersFile(
      files.afterFile.filename,
      files.afterFile.content,
      "after",
    );

    const mergedMap = new Map<string, SubmittedAnswerItem>();
    for (const b of beforeRows) {
      const key = (b.questionId || b.question || "").trim();
      if (!key) continue;
      mergedMap.set(key, {
        questionId: b.questionId,
        question: b.question,
        beforeAnswer: b.answer,
        afterAnswer: "",
      });
    }
    for (const a of afterRows) {
      const key = (a.questionId || a.question || "").trim();
      if (!key) continue;
      const existing = mergedMap.get(key);
      if (existing) {
        existing.afterAnswer = a.answer;
      } else {
        mergedMap.set(key, {
          questionId: a.questionId,
          question: a.question,
          beforeAnswer: "",
          afterAnswer: a.answer,
        });
      }
    }

    return finalizeEvaluationWithAnswers(evaluationId, [...mergedMap.values()]);
  }

  throw new ApiHttpError(
    400,
    "Upload either 'combinedFile' (containing both beforeAnswer and afterAnswer) or both 'beforeFile' and 'afterFile'.",
  );
}
