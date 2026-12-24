import path from 'node:path';
import {
  ConnectorId,
  ReportExportFormat,
  ReportSourceType,
  type DatasetDocument,
  type QualityGateConfig,
  type Report,
  type ReportItemComparison,
  type ReportSnapshot,
  type ReportSummary,
} from '@ontology-evaluation/api/types';
import type { AppDatabase } from '../db/index.js';
import type { FileDownloadPayload } from '../shared/http-utils.js';
import { ReportNotFoundError, ReportValidationError } from './errors.js';
import { buildStandaloneHtmlReport } from './report-html-renderer.js';
import { getReport, getReportsByIds } from './report-store.js';
import { createZipArchive, extractZipEntries } from './zip-archive.js';

export const REPORT_SNAPSHOT_FORMAT = 'ontology-evaluation/report';
export const REPORT_SNAPSHOT_SCHEMA_VERSION = 1;
export const MAX_REPORT_IMPORT_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_REPORT_IMPORT_COUNT = 200;
export const MAX_REPORT_JSON_ENTRY_BYTES = 2 * 1024 * 1024;
export const MAX_REPORT_TOTAL_UNCOMPRESSED_BYTES = 50 * 1024 * 1024;

const VALID_CONNECTOR_IDS = new Set<string>(Object.values(ConnectorId));
const VALID_SOURCE_TYPES = new Set<string>(Object.values(ReportSourceType));

export interface ImportedReportSeed {
  readonly name: string;
  readonly evaluationName: string;
  readonly platformId: string;
  readonly platformName: string;
  readonly connectorId: ConnectorId | null;
  readonly datasetId: string;
  readonly datasetName: string;
  readonly createdAt?: string;
  readonly sourceType?: ReportSourceType;
  readonly modelingSummary?: string;
  readonly ontologyFileName?: string;
  readonly ontologyText?: string;
  readonly tags?: string[];
  readonly notes?: string;
  readonly qualityGate?: QualityGateConfig | null;
  readonly sourceDocuments?: DatasetDocument[];
  readonly summary?: ReportSummary;
  readonly items?: ReportItemComparison[];
}

export function buildReportSnapshot(
  report: Report,
  exportedAt: string = new Date().toISOString(),
): ReportSnapshot {
  return {
    format: REPORT_SNAPSHOT_FORMAT,
    schemaVersion: REPORT_SNAPSHOT_SCHEMA_VERSION,
    exportedAt,
    report,
  };
}

function sanitizeFileSlug(raw: string, fallback: string): string {
  const cleaned = raw
    .trim()
    .replace(/[\x00-\x1F\x7F\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64)
    .replace(/-+$/g, '');

  return cleaned || fallback;
}

export function buildReportJsonFileName(report: Report): string {
  const slug = sanitizeFileSlug(report.name ?? '', 'report');
  const idPart = report.id ? `-${sanitizeFileSlug(report.id, 'id')}` : '';
  return `${slug}${idPart}.json`;
}

export function buildReportsZipFileName(now: Date = new Date()): string {
  const stamp = now
    .toISOString()
    .replace(/\.\d{3}Z$/, 'Z')
    .replace(/[-:]/g, '')
    .replace('T', '-')
    .replace('Z', '');
  return `ontology-evaluation-reports-${stamp}.zip`;
}

export function exportReportsZip(
  db: AppDatabase,
  rawReportIds: readonly string[],
  now: Date = new Date(),
): { fileName: string; buffer: Buffer } {
  const uniqueIds: string[] = [];
  const seenIds = new Set<string>();

  for (const rawId of rawReportIds) {
    const id = rawId.trim();
    if (!id) {
      throw new ReportValidationError('Report ID must not be empty.');
    }
    if (!seenIds.has(id)) {
      seenIds.add(id);
      uniqueIds.push(id);
    }
  }

  if (uniqueIds.length === 0) {
    throw new ReportValidationError(
      'At least one report ID is required for export.',
    );
  }
  if (uniqueIds.length > MAX_REPORT_IMPORT_COUNT) {
    throw new ReportValidationError(
      `Cannot export more than ${MAX_REPORT_IMPORT_COUNT} reports at once.`,
    );
  }

  const foundMap = getReportsByIds(db, uniqueIds);
  const exportedAt = now.toISOString();
  const usedNames = new Set<string>();
  const zipEntries = uniqueIds.map((id) => {
    const found = foundMap.get(id);
    if (!found) {
      throw new ReportNotFoundError(`Report '${id}' was not found.`);
    }

    const baseFileName = buildReportJsonFileName(found);
    let entryName = baseFileName;
    if (usedNames.has(entryName)) {
      const stem = baseFileName.slice(0, -5);
      let suffix = 2;
      while (usedNames.has(`${stem}-${suffix}.json`)) {
        suffix += 1;
      }
      entryName = `${stem}-${suffix}.json`;
    }
    usedNames.add(entryName);

    const snapshot = buildReportSnapshot(found, exportedAt);
    const jsonText = `${JSON.stringify(snapshot, null, 2)}\n`;
    return {
      name: entryName,
      data: Buffer.from(jsonText, 'utf8'),
    };
  });

  return {
    fileName: buildReportsZipFileName(now),
    buffer: createZipArchive(zipEntries, now),
  };
}

function readRequiredString(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  location: string,
): string {
  const raw = record[field];
  if (typeof raw !== 'string') {
    throw new ReportValidationError(
      `${location}: '${field}' must be a string.`,
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new ReportValidationError(
      `${location}: '${field}' must not be empty.`,
    );
  }
  if (trimmed.length > maxLength) {
    throw new ReportValidationError(
      `${location}: '${field}' exceeds maximum length of ${maxLength} characters.`,
    );
  }
  return trimmed;
}

function readOptionalString(
  record: Record<string, unknown>,
  field: string,
  maxLength: number,
  location: string,
): string {
  const raw = record[field];
  if (raw === undefined || raw === null) {
    return '';
  }
  if (typeof raw !== 'string') {
    throw new ReportValidationError(
      `${location}: '${field}' must be a string.`,
    );
  }
  const trimmed = raw.trim();
  if (trimmed.length > maxLength) {
    throw new ReportValidationError(
      `${location}: '${field}' exceeds maximum length of ${maxLength} characters.`,
    );
  }
  return trimmed;
}

function parseReportRecord(
  rawReport: unknown,
  location: string,
): ImportedReportSeed {
  if (!rawReport || typeof rawReport !== 'object' || Array.isArray(rawReport)) {
    throw new ReportValidationError(
      `${location}: expected a report JSON object.`,
    );
  }
  const record = rawReport as Record<string, unknown>;

  const name = readRequiredString(record, 'name', 128, location);
  const evaluationName = readOptionalString(
    record,
    'evaluationName',
    128,
    location,
  );
  const platformId = readRequiredString(record, 'platformId', 32, location);
  const platformName = readRequiredString(record, 'platformName', 64, location);
  const datasetId = readRequiredString(record, 'datasetId', 32, location);
  const datasetName = readRequiredString(record, 'datasetName', 64, location);

  let connectorId: ConnectorId | null = null;
  if (record.connectorId !== undefined && record.connectorId !== null) {
    if (typeof record.connectorId !== 'string') {
      throw new ReportValidationError(
        `${location}: 'connectorId' must be a string.`,
      );
    }
    const trimmedConnector = record.connectorId.trim();
    if (trimmedConnector.length > 0) {
      if (!VALID_CONNECTOR_IDS.has(trimmedConnector)) {
        throw new ReportValidationError(
          `${location}: unsupported connectorId '${trimmedConnector}'.`,
        );
      }
      connectorId = trimmedConnector as ConnectorId;
    }
  }

  let createdAt: string | undefined;
  if (record.createdAt !== undefined && record.createdAt !== null) {
    if (typeof record.createdAt !== 'string') {
      throw new ReportValidationError(
        `${location}: 'createdAt' must be an ISO-8601 timestamp string.`,
      );
    }
    const trimmedCreatedAt = record.createdAt.trim();
    if (trimmedCreatedAt.length > 0) {
      const parsedMs = Date.parse(trimmedCreatedAt);
      if (Number.isNaN(parsedMs)) {
        throw new ReportValidationError(
          `${location}: 'createdAt' is not a valid timestamp.`,
        );
      }
      createdAt = new Date(parsedMs).toISOString();
    }
  }

  const rawSourceType =
    typeof record.sourceType === 'string' &&
    VALID_SOURCE_TYPES.has(record.sourceType)
      ? (record.sourceType as ReportSourceType)
      : ReportSourceType.imported;

  const modelingSummary =
    typeof record.modelingSummary === 'string'
      ? record.modelingSummary.slice(0, 4000)
      : undefined;
  const ontologyFileName =
    typeof record.ontologyFileName === 'string'
      ? record.ontologyFileName.slice(0, 128)
      : undefined;
  const ontologyText =
    typeof record.ontologyText === 'string'
      ? record.ontologyText.slice(0, 524288)
      : undefined;
  const notes =
    typeof record.notes === 'string' ? record.notes.slice(0, 4000) : undefined;
  const tags = Array.isArray(record.tags)
    ? record.tags
        .map((t) => String(t ?? '').trim().slice(0, 32))
        .filter(Boolean)
        .slice(0, 20)
    : undefined;
  const qualityGate =
    record.qualityGate &&
    typeof record.qualityGate === 'object' &&
    !Array.isArray(record.qualityGate)
      ? (record.qualityGate as QualityGateConfig)
      : undefined;
  const sourceDocuments = Array.isArray(record.sourceDocuments)
    ? (record.sourceDocuments as DatasetDocument[])
    : undefined;
  const summary =
    record.summary &&
    typeof record.summary === 'object' &&
    !Array.isArray(record.summary)
      ? (record.summary as ReportSummary)
      : undefined;
  const items = Array.isArray(record.items)
    ? (record.items as ReportItemComparison[])
    : undefined;

  return {
    name,
    evaluationName,
    platformId,
    platformName,
    connectorId,
    datasetId,
    datasetName,
    createdAt,
    sourceType: rawSourceType,
    modelingSummary,
    ontologyFileName,
    ontologyText,
    tags,
    notes,
    qualityGate,
    sourceDocuments,
    summary,
    items,
  };
}

function parseSingleSnapshotOrReport(
  rawEntry: unknown,
  location: string,
): ImportedReportSeed {
  if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
    throw new ReportValidationError(`${location}: expected a JSON object.`);
  }
  const obj = rawEntry as Record<string, unknown>;

  const hasEnvelopeFields =
    'format' in obj || 'schemaVersion' in obj || 'report' in obj;

  if (hasEnvelopeFields) {
    if (obj.format !== undefined && obj.format !== REPORT_SNAPSHOT_FORMAT) {
      throw new ReportValidationError(
        `${location}: unsupported snapshot format '${String(obj.format)}'.`,
      );
    }
    if (
      obj.schemaVersion !== undefined &&
      obj.schemaVersion !== REPORT_SNAPSHOT_SCHEMA_VERSION
    ) {
      throw new ReportValidationError(
        `${location}: unsupported snapshot schemaVersion '${String(obj.schemaVersion)}'.`,
      );
    }
    if (!('report' in obj)) {
      throw new ReportValidationError(
        `${location}: missing 'report' object in snapshot.`,
      );
    }
    return parseReportRecord(obj.report, location);
  }

  return parseReportRecord(obj, location);
}

function parseReportJsonDocument(
  text: string,
  location: string,
): ImportedReportSeed[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new ReportValidationError(`${location}: file is not valid JSON.`);
  }

  if (Array.isArray(parsed)) {
    if (parsed.length === 0) {
      throw new ReportValidationError(
        `${location}: report list must not be empty.`,
      );
    }
    return parsed.map((item, idx) =>
      parseSingleSnapshotOrReport(item, `${location} (item ${idx + 1})`),
    );
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new ReportValidationError(`${location}: expected a JSON object.`);
  }

  const obj = parsed as Record<string, unknown>;
  if ('reports' in obj) {
    if (!Array.isArray(obj.reports) || obj.reports.length === 0) {
      throw new ReportValidationError(
        `${location}: 'reports' must be a non-empty array.`,
      );
    }
    return obj.reports.map((item, idx) =>
      parseSingleSnapshotOrReport(item, `${location} (report ${idx + 1})`),
    );
  }

  return [parseSingleSnapshotOrReport(obj, location)];
}

export function parseReportImportFile(
  fileName: string,
  content: Buffer,
): ImportedReportSeed[] {
  const ext = path.extname(fileName).toLowerCase();
  if (ext !== '.json' && ext !== '.zip') {
    throw new ReportValidationError(
      'Unsupported file format. Expected a .json or .zip file.',
    );
  }

  let seeds: ImportedReportSeed[];

  if (ext === '.json') {
    if (content.byteLength > MAX_REPORT_JSON_ENTRY_BYTES) {
      throw new ReportValidationError(
        'JSON import file exceeds maximum size of 2 MB.',
      );
    }
    seeds = parseReportJsonDocument(content.toString('utf8'), 'JSON file');
  } else {
    const entries = extractZipEntries(content, {
      maxEntries: MAX_REPORT_IMPORT_COUNT,
      maxEntryBytes: MAX_REPORT_JSON_ENTRY_BYTES,
      maxTotalUncompressedBytes: MAX_REPORT_TOTAL_UNCOMPRESSED_BYTES,
    });

    if (entries.length === 0) {
      throw new ReportValidationError(
        'ZIP archive contains no report JSON files.',
      );
    }

    seeds = [];
    for (const entry of entries) {
      if (path.posix.extname(entry.name).toLowerCase() !== '.json') {
        throw new ReportValidationError(
          `ZIP archive entry '${entry.name}' is not a .json file.`,
        );
      }
      const parsedEntries = parseReportJsonDocument(
        entry.data.toString('utf8'),
        `ZIP entry '${entry.name}'`,
      );
      seeds.push(...parsedEntries);
      if (seeds.length > MAX_REPORT_IMPORT_COUNT) {
        throw new ReportValidationError(
          `Import exceeds maximum of ${MAX_REPORT_IMPORT_COUNT} reports.`,
        );
      }
    }
  }

  if (seeds.length === 0) {
    throw new ReportValidationError('Import file contains no reports.');
  }
  if (seeds.length > MAX_REPORT_IMPORT_COUNT) {
    throw new ReportValidationError(
      `Import exceeds maximum of ${MAX_REPORT_IMPORT_COUNT} reports.`,
    );
  }

  return seeds;
}

function formatPct(value?: number): string {
  return `${((value ?? 0) * 100).toFixed(1)}%`;
}

function formatSignedPct(value?: number): string {
  const pct = (value ?? 0) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

function escapeCsvCell(value: string): string {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  if (/[",\r\n]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildMarkdownReport(report: Report): string {
  const s = report.summary ?? {};
  const items = report.items ?? [];
  const total = s.totalQuestions ?? items.length;
  return [
    `# ${report.name} — Before vs After Ontology Modeling Report`,
    '',
    `- **Platform**: ${report.platformName ?? '—'}`,
    `- **Dataset**: ${report.datasetName ?? '—'}`,
    `- **Judge Mode**: ${s.judgeMode === 'llm' ? 'LLM Semantic Judge' : 'Deterministic Text Grader'}`,
    `- **Source Documents**: ${(report.sourceDocuments ?? []).map((f) => f.fileName).join(', ') || '—'}`,
    ...(report.ontologyFileName
      ? [`- **Generated Ontology Artifact**: \`${report.ontologyFileName}\``]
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
  const found = getReport(db, reportId);
  const base = sanitizeFileSlug(found.name ?? reportId, 'report');

  if (format === ReportExportFormat.markdown) {
    return {
      fileName: `${base}.md`,
      mimeType: 'text/markdown; charset=utf-8',
      content: Buffer.from(buildMarkdownReport(found), 'utf8'),
    };
  }
  if (format === ReportExportFormat.csv) {
    return {
      fileName: `${base}.csv`,
      mimeType: 'text/csv; charset=utf-8',
      content: Buffer.from(buildCsvReport(found), 'utf8'),
    };
  }
  if (format === ReportExportFormat.html) {
    return {
      fileName: `${base}.oeval.html`,
      mimeType: 'text/html; charset=utf-8',
      content: Buffer.from(
        buildStandaloneHtmlReport(found, REPORT_SNAPSHOT_FORMAT),
        'utf8',
      ),
    };
  }

  const snapshot = buildReportSnapshot(found);
  return {
    fileName: buildReportJsonFileName(found),
    mimeType: 'application/json; charset=utf-8',
    content: Buffer.from(`${JSON.stringify(snapshot, null, 2)}\n`, 'utf8'),
  };
}
