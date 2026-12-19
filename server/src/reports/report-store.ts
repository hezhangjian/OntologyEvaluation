import { randomBytes } from 'node:crypto';
import type {
  CreateReportReq,
  Report,
  ReportPage,
} from '@ontology-evaluation/api/types';
import { count, desc, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { report } from './schema.js';

type ReportRow = typeof report.$inferSelect;

function toPublicReport(row: ReportRow): Report {
  const result: Report = {
    id: row.id,
    name: row.name,
    evaluationName: row.evaluationName,
    platformId: row.platformId,
    platformName: row.platformName,
    datasetId: row.datasetId,
    datasetName: row.datasetName,
    createdAt: row.createdAt,
  };
  if (row.connectorId) {
    result.connectorId = row.connectorId;
  }
  return result;
}

export function listReports(
  db: AppDatabase,
  limit: number,
  offset: number,
): ReportPage {
  const totalRow = db.select({ total: count() }).from(report).get();
  const rows = db
    .select()
    .from(report)
    .orderBy(desc(report.createdAt), desc(report.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicReport),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getReport(db: AppDatabase, id: string): Report | null {
  const row = db.select().from(report).where(eq(report.id, id)).get();
  return row ? toPublicReport(row) : null;
}

export function createReport(db: AppDatabase, req: CreateReportReq): Report {
  const id = `rpt_${randomBytes(6).toString('hex')}`;
  const name = req.name.trim();
  const evaluationName = (req.evaluationName ?? '').trim();
  const platformId = req.platformId.trim();
  const platformName = req.platformName.trim();
  const connectorId = req.connectorId ?? null;
  const datasetId = req.datasetId.trim();
  const datasetName = req.datasetName.trim();
  const now = new Date().toISOString();

  db.insert(report)
    .values({
      id,
      name,
      evaluationName,
      platformId,
      platformName,
      connectorId,
      datasetId,
      datasetName,
      createdAt: now,
      updatedAt: now,
    })
    .run();

  const created: Report = {
    id,
    name,
    evaluationName,
    platformId,
    platformName,
    datasetId,
    datasetName,
    createdAt: now,
  };
  if (connectorId) {
    created.connectorId = connectorId;
  }
  return created;
}

export function deleteReport(db: AppDatabase, id: string): boolean {
  const result = db.delete(report).where(eq(report.id, id)).run();
  return result.changes > 0;
}
