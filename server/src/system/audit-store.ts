import type { AuditEvent, AuditEventPage } from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import type { AppDatabase } from '../db/index.js';
import { generateSortableId, nowIso } from '../shared/errors.js';
import { auditEvent, ensureSystemTables } from './schema.js';

const MAX_AUDIT_ROWS = 1000;

export function recordAuditEvent(
  db: AppDatabase,
  params: {
    action: string;
    entityType: string;
    entityId?: string | null;
    summary: string;
  },
): void {
  try {
    ensureSystemTables(db);
    db.insert(auditEvent)
      .values({
        id: generateSortableId('evt'),
        action: params.action.slice(0, 64),
        entityType: params.entityType.slice(0, 32),
        entityId: params.entityId ? params.entityId.slice(0, 64) : null,
        summary: params.summary.slice(0, 512),
        createdAt: nowIso(),
      })
      .run();

    db.$client
      .prepare(
        `DELETE FROM audit_event
         WHERE id IN (
           SELECT id FROM audit_event
           ORDER BY created_at DESC, id DESC
           LIMIT -1 OFFSET ?
         )`,
      )
      .run(MAX_AUDIT_ROWS);
  } catch {
    // Audit logging must never interrupt primary API operations.
  }
}

export function listAuditEvents(
  db: AppDatabase,
  params: {
    limit: number;
    offset: number;
    entityType?: string;
  },
): AuditEventPage {
  ensureSystemTables(db);
  const cleanType = params.entityType?.trim();
  const whereClause = cleanType
    ? eq(auditEvent.entityType, cleanType)
    : undefined;

  const totalRow = db
    .select({ total: count().mapWith(Number) })
    .from(auditEvent)
    .where(whereClause)
    .get();
  const rows = db
    .select()
    .from(auditEvent)
    .where(whereClause)
    .orderBy(desc(auditEvent.createdAt), desc(auditEvent.id))
    .limit(params.limit)
    .offset(params.offset)
    .all();

  const items: AuditEvent[] = rows.map((row) => ({
    id: row.id,
    action: row.action,
    entityType: row.entityType,
    entityId: row.entityId,
    summary: row.summary,
    createdAt: row.createdAt,
  }));

  return {
    items,
    total: Number(totalRow?.total ?? 0),
    limit: params.limit,
    offset: params.offset,
  };
}

interface ClassifiedAuditRoute {
  action: string;
  entityType: string;
  entityId: string | null;
  summary: string;
}

const EPHEMERAL_ROUTE_FRAGMENTS = [
  '/connection-probes',
  '/connection-tests',
  '/webhook-tests',
  '/api/v1/ontology/',
  '/api/v1/settings/judge/tests',
  '/api/v1/settings/judge/calibrations',
  '/api/v1/reports/comparisons',
  '/api/v1/reports/bundle-exports',
  '/api/v1/system/restore',
] as const;

function classifyHttpMutation(
  method: string,
  routeUrl: string,
  params: Record<string, string | undefined>,
): ClassifiedAuditRoute | null {
  if (!routeUrl.startsWith('/api/v1/')) {
    return null;
  }
  for (const fragment of EPHEMERAL_ROUTE_FRAGMENTS) {
    if (routeUrl.includes(fragment)) {
      return null;
    }
  }

  if (routeUrl.startsWith('/api/v1/datasets')) {
    const id = params.datasetId ?? null;
    if (routeUrl === '/api/v1/datasets' && method === 'POST') {
      return {
        action: 'dataset.created',
        entityType: 'dataset',
        entityId: id,
        summary: 'Created evaluation dataset.',
      };
    }
    if (routeUrl === '/api/v1/datasets/samples') {
      return {
        action: 'dataset.sample_created',
        entityType: 'dataset',
        entityId: id,
        summary: 'Provisioned built-in sample benchmark dataset.',
      };
    }
    if (routeUrl === '/api/v1/datasets/imports') {
      return {
        action: 'dataset.bundle_imported',
        entityType: 'dataset',
        entityId: id,
        summary: 'Imported portable dataset bundle.',
      };
    }
    if (routeUrl.endsWith('/clones')) {
      return {
        action: 'dataset.cloned',
        entityType: 'dataset',
        entityId: id,
        summary: `Cloned dataset ${id ?? ''}.`.trim(),
      };
    }
    if (routeUrl.includes('/documents')) {
      return {
        action:
          method === 'DELETE'
            ? 'dataset.document_deleted'
            : 'dataset.document_uploaded',
        entityType: 'dataset',
        entityId: id,
        summary:
          method === 'DELETE'
            ? `Deleted document ${params.documentId ?? ''} from dataset ${id ?? ''}.`.trim()
            : `Uploaded document to dataset ${id ?? ''}.`.trim(),
      };
    }
    if (routeUrl.includes('/snapshots')) {
      const snapAction =
        method === 'DELETE'
          ? 'dataset.snapshot_deleted'
          : routeUrl.endsWith('/restores')
            ? 'dataset.snapshot_restored'
            : 'dataset.snapshot_created';
      return {
        action: snapAction,
        entityType: 'dataset',
        entityId: id,
        summary: `Executed ${snapAction} on dataset ${id ?? ''}.`.trim(),
      };
    }
    if (routeUrl.includes('/qa-pairs')) {
      const qaAction = routeUrl.endsWith('/import')
        ? 'dataset.qa_pairs_imported'
        : routeUrl.endsWith('/batch-delete')
          ? 'dataset.qa_pairs_batch_deleted'
          : routeUrl.endsWith('/batch-update')
            ? 'dataset.qa_pairs_batch_updated'
            : routeUrl.endsWith('/order')
              ? 'dataset.qa_pairs_reordered'
              : method === 'DELETE'
                ? 'dataset.qa_pair_deleted'
                : method === 'PATCH'
                  ? 'dataset.qa_pair_updated'
                  : 'dataset.qa_pair_created';
      return {
        action: qaAction,
        entityType: 'dataset',
        entityId: id,
        summary: `Executed ${qaAction} on dataset ${id ?? ''}.`.trim(),
      };
    }
    if (routeUrl.endsWith('/generated-qa-pairs')) {
      return {
        action: 'dataset.qa_pairs_generated',
        entityType: 'dataset',
        entityId: id,
        summary: `Synthesized candidate QA pairs for dataset ${id ?? ''}.`.trim(),
      };
    }
    if (routeUrl.endsWith('/ontology-drafts')) {
      return {
        action: 'dataset.ontology_synthesized',
        entityType: 'dataset',
        entityId: id,
        summary: `Synthesized W3C Turtle ontology draft for dataset ${id ?? ''}.`.trim(),
      };
    }
    return {
      action: method === 'DELETE' ? 'dataset.deleted' : 'dataset.updated',
      entityType: 'dataset',
      entityId: id,
      summary:
        method === 'DELETE'
          ? `Deleted dataset ${id ?? ''}.`.trim()
          : `Updated dataset ${id ?? ''}.`.trim(),
    };
  }

  if (routeUrl.startsWith('/api/v1/platforms')) {
    const id = params.platformId ?? null;
    const action = routeUrl.endsWith('/clones')
      ? 'platform.cloned'
      : method === 'POST'
        ? 'platform.created'
        : method === 'DELETE'
          ? 'platform.deleted'
          : 'platform.updated';
    return {
      action,
      entityType: 'platform',
      entityId: id,
      summary: `Executed ${action}${id ? ` (${id})` : ''}.`,
    };
  }

  if (routeUrl.startsWith('/api/v1/tasks')) {
    const id = params.taskId ?? null;
    const action = routeUrl.endsWith('/runs')
      ? 'task.run_started'
      : routeUrl.endsWith('/cancellations')
        ? 'task.cancelled'
        : method === 'POST'
          ? 'task.created'
          : method === 'DELETE'
            ? 'task.deleted'
            : 'task.updated';
    return {
      action,
      entityType: 'task',
      entityId: id,
      summary: `Executed ${action}${id ? ` (${id})` : ''}.`,
    };
  }

  if (routeUrl.startsWith('/api/v1/reports')) {
    const id = params.reportId ?? null;
    const action =
      routeUrl === '/api/v1/reports/batch-deletes'
        ? 'report.batch_deleted'
        : routeUrl === '/api/v1/reports/imports'
          ? 'report.imported'
          : routeUrl.includes('/items/')
            ? 'report.item_reviewed'
            : routeUrl.endsWith('/regrades')
              ? 'report.regraded'
              : routeUrl.endsWith('/failure-datasets')
                ? 'report.failure_dataset_created'
                : method === 'POST'
                  ? 'report.created'
                  : method === 'DELETE'
                    ? 'report.deleted'
                    : 'report.updated';
    return {
      action,
      entityType: 'report',
      entityId: id,
      summary: `Executed ${action}${id ? ` (${id})` : ''}.`,
    };
  }

  if (routeUrl.startsWith('/api/v1/settings')) {
    const action = routeUrl.includes('/judge')
      ? 'settings.judge_updated'
      : 'settings.llm_updated';
    return {
      action,
      entityType: 'settings',
      entityId: null,
      summary: `Updated ${routeUrl.includes('/judge') ? 'LLM-as-Judge' : 'LLM provider'} settings.`,
    };
  }

  return null;
}

export function installHttpAuditHook(app: FastifyInstance): void {
  app.addHook('onResponse', async (request, reply) => {
    const method = request.method.toUpperCase();
    if (
      method !== 'POST' &&
      method !== 'PATCH' &&
      method !== 'PUT' &&
      method !== 'DELETE'
    ) {
      return;
    }
    if (reply.statusCode < 200 || reply.statusCode >= 300) {
      return;
    }
    const routeUrl = request.routeOptions.url ?? request.url.split('?')[0] ?? '';
    const params = (request.params ?? {}) as Record<string, string | undefined>;
    const classified = classifyHttpMutation(method, routeUrl, params);
    if (!classified) {
      return;
    }
    recordAuditEvent(app.db, classified);
  });
}
