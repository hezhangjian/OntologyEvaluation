import { createReadStream, existsSync } from 'node:fs';
import {
  AnswerMatchStatus,
  DatasetQaPairImportMode,
  FailureDatasetMode,
  type CreateDatasetQaPairReq,
  type CreateFailureDatasetReq,
  type Dataset,
  type DatasetQaPair,
  type ReportItemComparison,
} from '@ontology-evaluation/api/types';
import { createDataset, getDataset } from '../datasets/dataset-store.js';
import {
  listDatasetDocuments,
  uploadDatasetDocument,
} from '../datasets/document-store.js';
import {
  importDatasetQaPairsBatch,
  listAllDatasetQaPairs,
} from '../datasets/qa-pair-store.js';
import { resolveDocumentFilePath } from '../datasets/storage.js';
import type { AppDatabase } from '../db/index.js';
import { ValidationError } from '../shared/errors.js';
import { getReport } from './report-store.js';

const VALID_MODES = new Set<string>(Object.values(FailureDatasetMode));

function selectFailureItems(
  items: readonly ReportItemComparison[],
  mode: FailureDatasetMode,
  explicitIds?: readonly string[],
): ReportItemComparison[] {
  if (explicitIds && explicitIds.length > 0) {
    const idSet = new Set(
      explicitIds.map((id) => String(id ?? '').trim()).filter(Boolean),
    );
    return items.filter(
      (item) =>
        (item.qaPairId && idSet.has(item.qaPairId)) ||
        (item.question && idSet.has(item.question)),
    );
  }

  return items.filter((item) => {
    const before = item.beforeStatus ?? AnswerMatchStatus.wrong;
    const after = item.afterStatus ?? AnswerMatchStatus.wrong;
    if (mode === FailureDatasetMode.regressed) {
      return (
        before === AnswerMatchStatus.correct &&
        after !== AnswerMatchStatus.correct
      );
    }
    if (mode === FailureDatasetMode.all_non_correct) {
      return (
        after !== AnswerMatchStatus.correct ||
        before !== AnswerMatchStatus.correct
      );
    }
    return after !== AnswerMatchStatus.correct;
  });
}

export async function createFailureDatasetFromReport(
  db: AppDatabase,
  storageDir: string,
  reportId: string,
  req?: CreateFailureDatasetReq,
): Promise<Dataset> {
  const report = getReport(db, reportId);
  const mode = req?.mode ?? FailureDatasetMode.failed_after;
  if (!VALID_MODES.has(mode)) {
    throw new ValidationError(
      "Field 'mode' must be one of: failed_after, regressed, all_non_correct.",
    );
  }

  const allItems = report.items ?? [];
  const selected = selectFailureItems(allItems, mode, req?.qaPairIds);
  if (selected.length === 0) {
    throw new ValidationError(
      'No matching failing test cases found in this report to generate a hard-case dataset.',
    );
  }

  const defaultName =
    `${(report.name ?? 'Report').slice(0, 21).trim()} Hard Cases`.slice(0, 32);
  const datasetName =
    req?.name !== undefined && req.name.trim().length > 0
      ? req.name.trim().slice(0, 32)
      : defaultName;

  const includeSourceDocuments = req?.includeSourceDocuments !== false;
  const sourceMetaById = new Map<string, DatasetQaPair>();
  const sourceMetaByQuestion = new Map<string, DatasetQaPair>();

  if (
    report.datasetId &&
    report.datasetId !== 'ds_adhoc' &&
    report.datasetId !== 'ds_imported'
  ) {
    for (const qa of listAllDatasetQaPairs(db, report.datasetId)) {
      if (qa.id) {
        sourceMetaById.set(qa.id, qa);
      }
      if (qa.question) {
        sourceMetaByQuestion.set(qa.question.trim().toLowerCase(), qa);
      }
    }
  }

  const description =
    `Hard-case regression suite generated from report '${report.name ?? reportId}' (${selected.length} case(s), mode=${mode}).`.slice(
      0,
      1024,
    );

  const created = createDataset(db, { name: datasetName, description });
  const createdId = created.id!;

  if (
    includeSourceDocuments &&
    report.datasetId &&
    report.datasetId !== 'ds_adhoc' &&
    report.datasetId !== 'ds_imported'
  ) {
    const docs = listDatasetDocuments(db, report.datasetId, 200, 0)?.items ?? [];
    for (const doc of docs) {
      if (!doc.id || !doc.fileName) continue;
      const srcPath = resolveDocumentFilePath(storageDir, report.datasetId, doc.id);
      if (!existsSync(srcPath)) continue;
      await uploadDatasetDocument(db, storageDir, createdId, {
        fileName: doc.fileName,
        mimeType: doc.mimeType ?? 'application/octet-stream',
        stream: createReadStream(srcPath),
      });
    }
  }

  const qaPayloads: CreateDatasetQaPairReq[] = selected.map((item) => {
    const qText = (item.question ?? '').trim() || (item.qaPairId ?? 'Question');
    const meta =
      (item.qaPairId ? sourceMetaById.get(item.qaPairId) : undefined) ??
      sourceMetaByQuestion.get(qText.toLowerCase());
    return {
      question: qText,
      answer: (item.answer ?? '').trim() || '—',
      category: item.category || meta?.category,
      difficulty: item.difficulty || meta?.difficulty,
      tags: item.tags ?? meta?.tags,
      gradingRubric: meta?.gradingRubric,
    };
  });

  importDatasetQaPairsBatch(
    db,
    createdId,
    qaPayloads,
    DatasetQaPairImportMode.append,
  );

  return getDataset(db, createdId)!;
}
