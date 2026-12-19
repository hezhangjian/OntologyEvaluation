import type {
  CreatePlatformReq,
  DatasetBundle,
  Platform,
  Report,
  WorkspaceBackup,
  WorkspaceRestoreResult,
} from '@ontology-evaluation/api/types';
import {
  exportDatasetBundle,
  importDatasetBundle,
} from '../datasets/bundle.js';
import { ensureDatasetTables } from '../datasets/schema.js';
import type { AppDatabase } from '../db/index.js';
import { resolvePlatformPrimaryAddress } from '../platforms/platform-config.js';
import { createPlatform, listPlatforms } from '../platforms/platform-store.js';
import {
  getReport,
  insertImportedReportSnapshot,
} from '../reports/report-store.js';
import { ensureReportTable } from '../reports/schema.js';
import { nowIso, ValidationError } from '../shared/errors.js';
import { recordAuditEvent } from './audit-store.js';

export const WORKSPACE_BACKUP_FORMAT =
  'ontology-evaluation-workspace-backup/v1';

function toRedactedPlatformBackup(platform: Platform): CreatePlatformReq {
  const base: CreatePlatformReq = {
    name: platform.name ?? 'Platform',
    ...(platform.description ? { description: platform.description } : {}),
  };
  if (!platform.connectorId) {
    return base;
  }

  switch (platform.connectorId) {
    case 'autoontology':
      return {
        ...base,
        connectorId: 'autoontology',
        autoOntologyConfig: {
          baseUrl: platform.autoOntologyConfig?.baseUrl ?? '',
        },
      };
    case 'dataarts':
      return {
        ...base,
        connectorId: 'dataarts',
        dataArtsConfig: {
          endpoint: platform.dataArtsConfig?.endpoint ?? '',
          projectId: platform.dataArtsConfig?.projectId ?? '',
          workspaceId: platform.dataArtsConfig?.workspaceId ?? '',
        },
      };
    case 'semantica':
      return {
        ...base,
        connectorId: 'semantica',
        semanticaConfig: {
          baseUrl: platform.semanticaConfig?.baseUrl ?? '',
        },
      };
    case 'http':
      return {
        ...base,
        connectorId: 'http',
        httpConfig: {
          protocol: platform.httpConfig?.protocol ?? 'sync',
          baseUrl: platform.httpConfig?.baseUrl ?? '',
          timeoutSeconds: platform.httpConfig?.timeoutSeconds ?? 60,
          maxRetries: platform.httpConfig?.maxRetries ?? 2,
          customHeaders: { ...(platform.httpConfig?.customHeaders ?? {}) },
        },
      };
  }
}

function platformDedupeSignature(input: {
  name?: string;
  connectorId?: Platform['connectorId'];
  autoOntologyConfig?: { baseUrl?: string };
  dataArtsConfig?: { endpoint?: string };
  semanticaConfig?: { baseUrl?: string };
  httpConfig?: { baseUrl?: string };
}): string {
  const name = (input.name ?? '').trim().toLowerCase();
  const connector = input.connectorId ?? '';
  const address = resolvePlatformPrimaryAddress(input as Platform)
    .trim()
    .toLowerCase();
  return `${name}|${connector}|${address}`;
}

export function exportWorkspaceBackup(
  db: AppDatabase,
  storageDir: string,
): WorkspaceBackup {
  ensureDatasetTables(db);
  ensureReportTable(db);

  const datasetRows = db.$client
    .prepare('SELECT id FROM dataset ORDER BY updated_at DESC, id DESC')
    .all() as Array<{ id: string }>;
  const datasets: DatasetBundle[] = datasetRows.map((row) =>
    exportDatasetBundle(db, storageDir, row.id),
  );

  const platformPage = listPlatforms(db, 500, 0);
  const platforms: CreatePlatformReq[] = (platformPage.items ?? []).map(
    toRedactedPlatformBackup,
  );

  const reportRows = db.$client
    .prepare('SELECT id FROM report ORDER BY updated_at DESC, id DESC')
    .all() as Array<{ id: string }>;
  const reports: Report[] = reportRows.map((row) => getReport(db, row.id));

  recordAuditEvent(db, {
    action: 'system.backup_exported',
    entityType: 'system',
    summary: `Exported workspace backup (${datasets.length} datasets, ${platforms.length} platforms, ${reports.length} reports).`,
  });

  return {
    format: WORKSPACE_BACKUP_FORMAT,
    exportedAt: nowIso(),
    datasets,
    platforms,
    reports,
  };
}

export async function restoreWorkspaceBackup(
  db: AppDatabase,
  storageDir: string,
  backup: WorkspaceBackup,
): Promise<WorkspaceRestoreResult> {
  if (!backup || typeof backup !== 'object' || Array.isArray(backup)) {
    throw new ValidationError('Backup payload must be a JSON object.');
  }
  if (backup.format !== WORKSPACE_BACKUP_FORMAT) {
    throw new ValidationError(
      `Unsupported backup format '${String(backup.format ?? '')}'. Expected '${WORKSPACE_BACKUP_FORMAT}'.`,
    );
  }

  const datasets = Array.isArray(backup.datasets) ? backup.datasets : [];
  const platforms = Array.isArray(backup.platforms) ? backup.platforms : [];
  const reports = Array.isArray(backup.reports) ? backup.reports : [];

  if (datasets.length > 100) {
    throw new ValidationError('Workspace backup cannot exceed 100 datasets.');
  }
  if (platforms.length > 100) {
    throw new ValidationError('Workspace backup cannot exceed 100 platforms.');
  }
  if (reports.length > 500) {
    throw new ValidationError('Workspace backup cannot exceed 500 reports.');
  }

  const warnings: string[] = [];
  let datasetsImported = 0;
  let platformsImported = 0;
  let platformsSkipped = 0;
  let reportsImported = 0;

  for (const ds of datasets) {
    try {
      await importDatasetBundle(db, storageDir, ds);
      datasetsImported += 1;
    } catch (err) {
      warnings.push(
        `Skipped dataset '${ds?.name ?? 'unknown'}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  const existingPlatforms = listPlatforms(db, 500, 0).items ?? [];
  const existingKeys = new Set(existingPlatforms.map(platformDedupeSignature));

  for (const plat of platforms) {
    const name = (plat?.name ?? '').trim().slice(0, 32);
    if (!name) continue;
    const dedupeKey = platformDedupeSignature({ ...plat, name });
    if (existingKeys.has(dedupeKey)) {
      platformsSkipped += 1;
      continue;
    }
    try {
      createPlatform(db, {
        ...plat,
        name,
        description: plat.description
          ? plat.description.slice(0, 1024)
          : undefined,
      });
      existingKeys.add(dedupeKey);
      platformsImported += 1;
    } catch (err) {
      warnings.push(
        `Skipped platform '${name}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  for (const r of reports) {
    const items = Array.isArray(r?.items) ? r.items : [];
    if (items.length === 0) {
      warnings.push(`Skipped empty report '${r?.name ?? 'unknown'}'.`);
      continue;
    }
    try {
      insertImportedReportSnapshot(db, {
        name: (r.name ?? 'Restored Report').trim().slice(0, 64),
        datasetId: r.datasetId,
        datasetName: r.datasetName ?? 'Restored Dataset',
        platformId: r.platformId,
        platformName: r.platformName ?? 'Restored Platform',
        connectorId: r.connectorId ?? null,
        modelingSummary: r.modelingSummary,
        notes: r.notes,
        tags: r.tags,
        qualityGate: r.qualityGate ?? null,
        ontologyText: r.ontologyText ?? null,
        ontologyFileName: r.ontologyFileName ?? null,
        sourceDocuments: r.sourceDocuments,
        summary: r.summary ?? {},
        items,
      });
      reportsImported += 1;
    } catch (err) {
      warnings.push(
        `Skipped report '${r?.name ?? 'unknown'}': ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  recordAuditEvent(db, {
    action: 'system.backup_restored',
    entityType: 'system',
    summary: `Restored workspace backup (+${datasetsImported} datasets, +${platformsImported} platforms [${platformsSkipped} skipped], +${reportsImported} reports).`,
  });

  return {
    datasetsImported,
    platformsImported,
    platformsSkipped,
    reportsImported,
    warnings,
  };
}
