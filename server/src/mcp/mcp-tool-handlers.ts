import { Readable } from 'node:stream';
import {
  ReportSourceType,
  type AnswerMatchStatus,
  type ConnectorId,
  type CreateReportReq,
  type FailureDatasetMode,
  type OntologyFormat,
  type QaPairDifficulty,
  type SampleDatasetTemplate,
} from '@ontology-evaluation/api/types';
import { listConnectors } from '../connectors/registry.js';
import {
  createDataset,
  getDataset,
  listDatasets,
} from '../datasets/dataset-store.js';
import {
  loadDatasetDocumentsWithContent,
  uploadDatasetDocument,
} from '../datasets/document-store.js';
import { synthesizeDatasetOntologyDraft } from '../datasets/ontology-draft.js';
import {
  createDatasetQaPair,
  listAllDatasetQaPairs,
} from '../datasets/qa-pair-store.js';
import { generateDatasetQaPairs } from '../datasets/question-generator.js';
import { createSampleDataset } from '../datasets/samples.js';
import { ensureDatasetTables } from '../datasets/schema.js';
import {
  createDatasetSnapshot,
  listDatasetSnapshots,
} from '../datasets/snapshots.js';
import type { AppDatabase } from '../db/index.js';
import { analyzeOntologyContent } from '../ontology/analyzer.js';
import { computeOntologyDiff } from '../ontology/diff.js';
import {
  ensurePlatformTable,
  listPlatforms,
} from '../platforms/platform-store.js';
import { getAnalyticsOverview } from '../reports/analytics.js';
import { createFailureDatasetFromReport } from '../reports/failure-dataset.js';
import { compareReports } from '../reports/report-compare.js';
import { regradeReport, updateReportItemReview } from '../reports/report-review.js';
import {
  createDirectReport,
  getReport,
  listReports,
} from '../reports/report-store.js';
import { ensureReportTable } from '../reports/schema.js';
import { ensureSystemSettingTable } from '../settings/llm-store.js';
import { getSystemHealth } from '../system/health.js';
import { ensureSystemTables } from '../system/schema.js';
import { ensureTaskTables } from '../tasks/schema.js';

export interface McpContext {
  db: AppDatabase;
  dbPath: string;
  storageDir: string;
  serverOrigin?: string;
  portalOrigin?: string;
}

export function initializeMcpContext(ctx: McpContext): void {
  ensureSystemSettingTable(ctx.db);
  ensurePlatformTable(ctx.db);
  ensureDatasetTables(ctx.db);
  ensureReportTable(ctx.db);
  ensureTaskTables(ctx.db);
  ensureSystemTables(ctx.db);
}

function isRecord(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function parsePaginationArgs(rawArgs: Record<string, unknown>): {
  limit: number;
  offset: number;
} {
  const rawLimit = Number(rawArgs.limit);
  const rawOffset = Number(rawArgs.offset);
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(200, Math.trunc(rawLimit)))
    : 50;
  const offset = Number.isFinite(rawOffset)
    ? Math.max(0, Math.trunc(rawOffset))
    : 0;
  return { limit, offset };
}

function resolvePortalOrigin(ctx: McpContext): string {
  return (
    ctx.portalOrigin?.trim() ||
    process.env.OE_PORTAL_URL?.trim() ||
    'http://localhost:15051'
  ).replace(/\/+$/, '');
}

function resolveServerOrigin(ctx: McpContext): string {
  return (
    ctx.serverOrigin?.trim() ||
    process.env.OE_SERVER_URL?.trim() ||
    process.env.OE_SERVER_ORIGIN?.trim() ||
    `http://127.0.0.1:${process.env.PORT || '15052'}`
  ).replace(/\/+$/, '');
}

export async function executeMcpTool(
  ctx: McpContext,
  toolName: string,
  rawArgs: Record<string, unknown>,
): Promise<unknown> {
  const portalOrigin = resolvePortalOrigin(ctx);
  const serverOrigin = resolveServerOrigin(ctx);

  switch (toolName) {
    case 'write_report': {
      const rawName = String(rawArgs.name ?? '').trim();
      if (!rawName) {
        throw new Error("Argument 'name' is required.");
      }
      // Cap at 32 characters so verbose agent-generated titles succeed cleanly
      const safeName = rawName.slice(0, 32);
      const rawItems = Array.isArray(rawArgs.items) ? rawArgs.items : [];
      if (rawItems.length === 0) {
        throw new Error("Argument 'items' must be a non-empty array.");
      }

      const items: CreateReportReq['items'] = rawItems.map((entry) => {
        const obj = isRecord(entry) ? entry : {};
        const qaPairId =
          typeof obj.qaPairId === 'string'
            ? obj.qaPairId
            : typeof obj.questionId === 'string'
              ? obj.questionId
              : undefined;
        const answer =
          typeof obj.answer === 'string'
            ? obj.answer
            : typeof obj.expectedAnswer === 'string'
              ? obj.expectedAnswer
              : undefined;

        return {
          ...(qaPairId ? { qaPairId } : {}),
          ...(typeof obj.question === 'string' ? { question: obj.question } : {}),
          ...(answer !== undefined ? { answer } : {}),
          beforeAnswer:
            obj.beforeAnswer !== undefined && obj.beforeAnswer !== null
              ? String(obj.beforeAnswer)
              : '',
          afterAnswer:
            obj.afterAnswer !== undefined && obj.afterAnswer !== null
              ? String(obj.afterAnswer)
              : '',
          ...(typeof obj.beforeStatus === 'string'
            ? { beforeStatus: obj.beforeStatus as AnswerMatchStatus }
            : {}),
          ...(typeof obj.afterStatus === 'string'
            ? { afterStatus: obj.afterStatus as AnswerMatchStatus }
            : {}),
          ...(typeof obj.beforeScore === 'number'
            ? { beforeScore: obj.beforeScore }
            : {}),
          ...(typeof obj.afterScore === 'number'
            ? { afterScore: obj.afterScore }
            : {}),
        };
      });

      const ontologyFileName =
        typeof rawArgs.ontologyFileName === 'string'
          ? rawArgs.ontologyFileName
          : typeof rawArgs.ontologyFilename === 'string'
            ? rawArgs.ontologyFilename
            : undefined;
      const sourceDocNames = Array.isArray(rawArgs.sourceDocumentNames)
        ? rawArgs.sourceDocumentNames.map(String)
        : Array.isArray(rawArgs.sourceFileNames)
          ? rawArgs.sourceFileNames.map(String)
          : undefined;

      const report = await createDirectReport(
        ctx.db,
        {
          name: safeName,
          ...(typeof rawArgs.datasetId === 'string'
            ? { datasetId: rawArgs.datasetId }
            : {}),
          ...(typeof rawArgs.datasetName === 'string'
            ? { datasetName: rawArgs.datasetName.slice(0, 64) }
            : {}),
          ...(typeof rawArgs.platformId === 'string'
            ? { platformId: rawArgs.platformId }
            : {}),
          ...(typeof rawArgs.platformName === 'string'
            ? { platformName: rawArgs.platformName.slice(0, 64) }
            : {}),
          ...(typeof rawArgs.connectorId === 'string'
            ? { connectorId: rawArgs.connectorId as ConnectorId }
            : {}),
          ...(typeof rawArgs.modelingSummary === 'string'
            ? { modelingSummary: rawArgs.modelingSummary }
            : {}),
          ...(typeof rawArgs.ontologyText === 'string'
            ? { ontologyText: rawArgs.ontologyText }
            : {}),
          ...(ontologyFileName ? { ontologyFileName } : {}),
          ...(sourceDocNames ? { sourceDocumentNames: sourceDocNames } : {}),
          items,
        },
        { sourceType: ReportSourceType.mcp },
      );

      return {
        reportId: report.id,
        reportUrl: `${portalOrigin}/reports/${report.id}`,
        name: report.name,
        platformName: report.platformName,
        datasetName: report.datasetName,
        summary: report.summary,
      };
    }

    case 'list_datasets': {
      const { limit, offset } = parsePaginationArgs(rawArgs);
      const q = typeof rawArgs.q === 'string' ? rawArgs.q : undefined;
      return listDatasets(ctx.db, limit, offset, q);
    }

    case 'get_dataset_context': {
      const datasetId = String(rawArgs.datasetId ?? '').trim();
      if (!datasetId) {
        throw new Error("Argument 'datasetId' is required.");
      }
      const includeAnswers =
        rawArgs.includeAnswers === true ||
        rawArgs.includeExpectedAnswers === true;
      const ds = getDataset(ctx.db, datasetId);
      if (!ds) {
        throw new Error(`Dataset '${datasetId}' was not found.`);
      }
      const loadedDocs = loadDatasetDocumentsWithContent(
        ctx.db,
        ctx.storageDir,
        datasetId,
      );
      const qaPairs = listAllDatasetQaPairs(ctx.db, datasetId);

      return {
        datasetId: ds.id,
        name: ds.name,
        description: ds.description,
        documents: loadedDocs.map(({ document, contentText }) => ({
          id: document.id,
          fileName: document.fileName,
          mimeType: document.mimeType,
          sizeBytes: document.sizeBytes,
          content: contentText ?? null,
          downloadUrl: `${serverOrigin}/api/v1/datasets/${datasetId}/documents/${document.id}/content`,
        })),
        qaPairs: qaPairs.map((qa) => ({
          id: qa.id,
          question: qa.question,
          category: qa.category,
          difficulty: qa.difficulty,
          tags: qa.tags,
          ...(includeAnswers ? { answer: qa.answer } : {}),
        })),
      };
    }

    case 'create_dataset': {
      const rawName = String(rawArgs.name ?? '').trim();
      if (!rawName) {
        throw new Error("Argument 'name' is required.");
      }
      const ds = createDataset(ctx.db, {
        name: rawName.slice(0, 32),
        description:
          typeof rawArgs.description === 'string'
            ? rawArgs.description.slice(0, 1024)
            : undefined,
      });
      const dsId = ds.id!;

      const rawDocs = Array.isArray(rawArgs.documents)
        ? rawArgs.documents
        : Array.isArray(rawArgs.files)
          ? rawArgs.files
          : [];
      for (const doc of rawDocs) {
        if (!isRecord(doc)) continue;
        const fileName =
          typeof doc.fileName === 'string'
            ? doc.fileName
            : typeof doc.filename === 'string'
              ? doc.filename
              : '';
        if (!fileName.trim()) continue;
        const text = typeof doc.content === 'string' ? doc.content : '';
        await uploadDatasetDocument(ctx.db, ctx.storageDir, dsId, {
          fileName,
          mimeType: 'text/plain',
          stream: Readable.from(Buffer.from(text, 'utf8')),
        });
      }

      const rawQaPairs = Array.isArray(rawArgs.qaPairs)
        ? rawArgs.qaPairs
        : Array.isArray(rawArgs.questions)
          ? rawArgs.questions
          : [];
      for (const qa of rawQaPairs) {
        if (!isRecord(qa) || typeof qa.question !== 'string') continue;
        const answer =
          typeof qa.answer === 'string'
            ? qa.answer
            : typeof qa.expectedAnswer === 'string'
              ? qa.expectedAnswer
              : null;
        if (answer === null) continue;
        createDatasetQaPair(ctx.db, dsId, {
          question: qa.question,
          answer,
          ...(typeof qa.category === 'string' ? { category: qa.category } : {}),
          ...(typeof qa.difficulty === 'string'
            ? { difficulty: qa.difficulty as QaPairDifficulty }
            : {}),
          ...(Array.isArray(qa.tags)
            ? { tags: qa.tags.map(String) }
            : {}),
          ...(typeof qa.gradingRubric === 'string'
            ? { gradingRubric: qa.gradingRubric }
            : {}),
        });
      }

      return getDataset(ctx.db, dsId);
    }

    case 'seed_sample_dataset': {
      const template = String(rawArgs.template ?? '').trim();
      if (!template) {
        throw new Error("Argument 'template' is required.");
      }
      return createSampleDataset(ctx.db, ctx.storageDir, {
        template: template as SampleDatasetTemplate,
        ...(typeof rawArgs.name === 'string' ? { name: rawArgs.name } : {}),
      });
    }

    case 'generate_dataset_qa_pairs': {
      const datasetId = String(rawArgs.datasetId ?? '').trim();
      if (!datasetId) {
        throw new Error("Argument 'datasetId' is required.");
      }
      return generateDatasetQaPairs(ctx.db, ctx.storageDir, datasetId, {
        maxCount:
          typeof rawArgs.maxCount === 'number' ? rawArgs.maxCount : undefined,
        dryRun:
          typeof rawArgs.dryRun === 'boolean' ? rawArgs.dryRun : undefined,
      });
    }

    case 'synthesize_dataset_ontology': {
      const datasetId = String(rawArgs.datasetId ?? '').trim();
      if (!datasetId) {
        throw new Error("Argument 'datasetId' is required.");
      }
      const fileName =
        typeof rawArgs.fileName === 'string'
          ? rawArgs.fileName
          : typeof rawArgs.filename === 'string'
            ? rawArgs.filename
            : undefined;
      return synthesizeDatasetOntologyDraft(
        ctx.db,
        ctx.storageDir,
        datasetId,
        {
          ...(fileName ? { fileName } : {}),
          saveToDataset: rawArgs.saveToDataset === true,
        },
      );
    }

    case 'list_dataset_snapshots': {
      const datasetId = String(rawArgs.datasetId ?? '').trim();
      if (!datasetId) {
        throw new Error("Argument 'datasetId' is required.");
      }
      const { limit, offset } = parsePaginationArgs(rawArgs);
      return listDatasetSnapshots(ctx.db, datasetId, limit, offset);
    }

    case 'create_dataset_snapshot': {
      const datasetId = String(rawArgs.datasetId ?? '').trim();
      const label = String(rawArgs.label ?? '').trim();
      if (!datasetId || !label) {
        throw new Error("Arguments 'datasetId' and 'label' are required.");
      }
      return createDatasetSnapshot(ctx.db, datasetId, {
        label,
        ...(typeof rawArgs.notes === 'string' ? { notes: rawArgs.notes } : {}),
      });
    }

    case 'list_connectors': {
      const { limit, offset } = parsePaginationArgs(rawArgs);
      return listConnectors(limit, offset);
    }

    case 'list_platforms': {
      const { limit, offset } = parsePaginationArgs(rawArgs);
      const q = typeof rawArgs.q === 'string' ? rawArgs.q : undefined;
      return listPlatforms(ctx.db, limit, offset, q);
    }

    case 'list_reports': {
      const { limit, offset } = parsePaginationArgs(rawArgs);
      const q = typeof rawArgs.q === 'string' ? rawArgs.q : undefined;
      const page = listReports(ctx.db, limit, offset, q);
      return {
        ...page,
        items: (page.items ?? []).map((r) => ({
          ...r,
          reportUrl: `${portalOrigin}/reports/${r.id}`,
        })),
      };
    }

    case 'get_report': {
      const reportId = String(rawArgs.reportId ?? '').trim();
      if (!reportId) {
        throw new Error("Argument 'reportId' is required.");
      }
      const rpt = getReport(ctx.db, reportId);
      return {
        ...rpt,
        reportUrl: `${portalOrigin}/reports/${rpt.id}`,
      };
    }

    case 'compare_reports': {
      const rawIds = Array.isArray(rawArgs.reportIds)
        ? rawArgs.reportIds.map(String)
        : [];
      const comparison = compareReports(ctx.db, rawIds);
      return {
        ...comparison,
        compareUrl: `${portalOrigin}/reports/compare?ids=${encodeURIComponent(rawIds.join(','))}`,
      };
    }

    case 'regrade_report': {
      const reportId = String(rawArgs.reportId ?? '').trim();
      if (!reportId) {
        throw new Error("Argument 'reportId' is required.");
      }
      const updated = await regradeReport(ctx.db, reportId, {
        onlyFallback: rawArgs.onlyFallback === true,
        preserveHumanReviewed: rawArgs.preserveHumanReviewed !== false,
      });
      return {
        ...updated,
        reportUrl: `${portalOrigin}/reports/${updated.id}`,
      };
    }

    case 'review_report_item': {
      const reportId = String(rawArgs.reportId ?? '').trim();
      const qaPairId = String(
        rawArgs.qaPairId ?? rawArgs.questionId ?? '',
      ).trim();
      if (!reportId || !qaPairId) {
        throw new Error("Arguments 'reportId' and 'qaPairId' are required.");
      }
      const updated = updateReportItemReview(ctx.db, reportId, qaPairId, {
        ...(typeof rawArgs.beforeStatus === 'string'
          ? { beforeStatus: rawArgs.beforeStatus as AnswerMatchStatus }
          : {}),
        ...(typeof rawArgs.beforeScore === 'number'
          ? { beforeScore: rawArgs.beforeScore }
          : {}),
        ...(typeof rawArgs.afterStatus === 'string'
          ? { afterStatus: rawArgs.afterStatus as AnswerMatchStatus }
          : {}),
        ...(typeof rawArgs.afterScore === 'number'
          ? { afterScore: rawArgs.afterScore }
          : {}),
        ...(typeof rawArgs.reviewNote === 'string'
          ? { reviewNote: rawArgs.reviewNote }
          : {}),
        humanReviewed: true,
      });
      return {
        reportId: updated.id,
        summary: updated.summary,
        reportUrl: `${portalOrigin}/reports/${updated.id}`,
      };
    }

    case 'create_failure_dataset_from_report': {
      const reportId = String(rawArgs.reportId ?? '').trim();
      if (!reportId) {
        throw new Error("Argument 'reportId' is required.");
      }
      const qaPairIds = Array.isArray(rawArgs.qaPairIds)
        ? rawArgs.qaPairIds.map(String)
        : Array.isArray(rawArgs.questionIds)
          ? rawArgs.questionIds.map(String)
          : undefined;
      const includeSourceDocuments =
        typeof rawArgs.includeSourceDocuments === 'boolean'
          ? rawArgs.includeSourceDocuments
          : typeof rawArgs.includeSourceFiles === 'boolean'
            ? rawArgs.includeSourceFiles
            : undefined;
      const created = await createFailureDatasetFromReport(
        ctx.db,
        ctx.storageDir,
        reportId,
        {
          ...(typeof rawArgs.name === 'string' ? { name: rawArgs.name } : {}),
          ...(typeof rawArgs.mode === 'string'
            ? { mode: rawArgs.mode as FailureDatasetMode }
            : {}),
          ...(qaPairIds ? { qaPairIds } : {}),
          ...(includeSourceDocuments !== undefined
            ? { includeSourceDocuments }
            : {}),
        },
      );
      return {
        ...created,
        datasetUrl: `${portalOrigin}/datasets/${created.id}`,
      };
    }

    case 'analyze_ontology': {
      const content = String(rawArgs.content ?? '');
      if (!content.trim()) {
        throw new Error("Argument 'content' is required.");
      }
      const fileName =
        typeof rawArgs.fileName === 'string'
          ? rawArgs.fileName
          : typeof rawArgs.filename === 'string'
            ? rawArgs.filename
            : undefined;
      return analyzeOntologyContent({
        content,
        fileName,
        format:
          typeof rawArgs.format === 'string'
            ? (rawArgs.format as OntologyFormat)
            : undefined,
      });
    }

    case 'diff_ontologies': {
      const baseContent = String(rawArgs.baseContent ?? '');
      const candidateContent = String(rawArgs.candidateContent ?? '');
      if (!baseContent.trim() || !candidateContent.trim()) {
        throw new Error(
          "Both 'baseContent' and 'candidateContent' are required.",
        );
      }
      const baseFileName =
        typeof rawArgs.baseFileName === 'string'
          ? rawArgs.baseFileName
          : typeof rawArgs.baseFilename === 'string'
            ? rawArgs.baseFilename
            : 'base.ttl';
      const candidateFileName =
        typeof rawArgs.candidateFileName === 'string'
          ? rawArgs.candidateFileName
          : typeof rawArgs.candidateFilename === 'string'
            ? rawArgs.candidateFilename
            : 'candidate.ttl';
      const base = analyzeOntologyContent({
        content: baseContent,
        fileName: baseFileName,
      });
      const candidate = analyzeOntologyContent({
        content: candidateContent,
        fileName: candidateFileName,
      });
      return computeOntologyDiff(base, candidate);
    }

    case 'get_analytics_overview': {
      return getAnalyticsOverview(ctx.db);
    }

    case 'get_system_health': {
      return getSystemHealth(ctx.db, ctx.dbPath);
    }

    default:
      throw new Error(`Unknown MCP tool '${toolName}'.`);
  }
}
