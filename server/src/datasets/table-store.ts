import { randomBytes } from 'node:crypto';
import type {
  CreateDatasetTablesReq,
  DataSourceType,
  DatasetTable,
  DatasetTableList,
  DatasetTablePage,
} from '@ontology-evaluation/api/types';
import { and, asc, count, eq } from 'drizzle-orm';
import { dataSource } from '../data-sources/data-source-store.js';
import type { AppDatabase } from '../db/index.js';
import { datasetExists } from './dataset-store.js';
import {
  DatasetConflictError,
  DatasetNotFoundError,
  DatasetValidationError,
} from './errors.js';
import { dataset, datasetTable } from './schema.js';

interface JoinedDatasetTableRow {
  id: string;
  datasetId: string;
  dataSourceId: string;
  dataSourceName: string;
  dataSourceType: DataSourceType;
  schemaName: string;
  tableName: string;
  createdAt: string;
}

let lastIdTimestampMs = 0;
let monotonicCounter = 0;

function generateSortableTableId(): string {
  const nowMs = Date.now();
  if (nowMs <= lastIdTimestampMs) {
    if (monotonicCounter >= 0xffff) {
      lastIdTimestampMs += 1;
      monotonicCounter = 0;
    } else {
      monotonicCounter += 1;
    }
  } else {
    lastIdTimestampMs = nowMs;
    monotonicCounter = 0;
  }
  const timeHex = lastIdTimestampMs.toString(16).padStart(12, '0').slice(-12);
  const seqHex = monotonicCounter.toString(16).padStart(4, '0');
  const randHex = randomBytes(2).toString('hex');
  return `tbl_${timeHex}${seqHex}${randHex}`;
}

function toPublicDatasetTable(row: JoinedDatasetTableRow): DatasetTable {
  return {
    id: row.id,
    datasetId: row.datasetId,
    dataSourceId: row.dataSourceId,
    dataSourceName: row.dataSourceName,
    dataSourceType: row.dataSourceType,
    schemaName: row.schemaName,
    tableName: row.tableName,
    createdAt: row.createdAt,
  };
}

export function listDatasetTables(
  db: AppDatabase,
  datasetId: string,
  limit: number,
  offset: number,
): DatasetTablePage | null {
  if (!datasetExists(db, datasetId)) {
    return null;
  }

  const totalRow = db
    .select({ total: count() })
    .from(datasetTable)
    .where(eq(datasetTable.datasetId, datasetId))
    .get();

  const rows = db
    .select({
      id: datasetTable.id,
      datasetId: datasetTable.datasetId,
      dataSourceId: datasetTable.dataSourceId,
      dataSourceName: dataSource.name,
      dataSourceType: dataSource.type,
      schemaName: datasetTable.schemaName,
      tableName: datasetTable.tableName,
      createdAt: datasetTable.createdAt,
    })
    .from(datasetTable)
    .innerJoin(dataSource, eq(datasetTable.dataSourceId, dataSource.id))
    .where(eq(datasetTable.datasetId, datasetId))
    .orderBy(asc(datasetTable.createdAt), asc(datasetTable.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicDatasetTable),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDatasetTable(
  db: AppDatabase,
  datasetId: string,
  tableId: string,
): DatasetTable | null {
  const row = db
    .select({
      id: datasetTable.id,
      datasetId: datasetTable.datasetId,
      dataSourceId: datasetTable.dataSourceId,
      dataSourceName: dataSource.name,
      dataSourceType: dataSource.type,
      schemaName: datasetTable.schemaName,
      tableName: datasetTable.tableName,
      createdAt: datasetTable.createdAt,
    })
    .from(datasetTable)
    .innerJoin(dataSource, eq(datasetTable.dataSourceId, dataSource.id))
    .where(
      and(
        eq(datasetTable.datasetId, datasetId),
        eq(datasetTable.id, tableId),
      ),
    )
    .get();

  return row ? toPublicDatasetTable(row) : null;
}

export function createDatasetTables(
  db: AppDatabase,
  datasetId: string,
  req: CreateDatasetTablesReq,
): DatasetTableList {
  return db.transaction((tx) => {
    const dsExists = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!dsExists) {
      throw new DatasetNotFoundError('Dataset not found.');
    }

    const dataSourceId = req.dataSourceId.trim();
    const targetSource = tx
      .select({
        id: dataSource.id,
        name: dataSource.name,
        type: dataSource.type,
      })
      .from(dataSource)
      .where(eq(dataSource.id, dataSourceId))
      .get();
    if (!targetSource) {
      throw new DatasetNotFoundError('Data source not found.');
    }

    if (req.tables.length === 0) {
      throw new DatasetValidationError(
        'At least one table must be selected.',
      );
    }

    const seenInPayload = new Set<string>();
    const normalizedTables = req.tables.map((item) => {
      const schemaName = item.schemaName.trim();
      const tableName = item.tableName.trim();
      if (!schemaName || !tableName) {
        throw new DatasetValidationError(
          'schemaName and tableName are required for each table.',
        );
      }

      const key = `${schemaName}\0${tableName}`;
      if (seenInPayload.has(key)) {
        throw new DatasetValidationError(
          `Duplicate table '${schemaName}.${tableName}' in request.`,
        );
      }
      seenInPayload.add(key);

      return { schemaName, tableName };
    });

    for (const item of normalizedTables) {
      const existing = tx
        .select({ id: datasetTable.id })
        .from(datasetTable)
        .where(
          and(
            eq(datasetTable.datasetId, datasetId),
            eq(datasetTable.dataSourceId, dataSourceId),
            eq(datasetTable.schemaName, item.schemaName),
            eq(datasetTable.tableName, item.tableName),
          ),
        )
        .get();
      if (existing) {
        throw new DatasetConflictError(
          `Table '${item.schemaName}.${item.tableName}' from this data source already exists in the dataset.`,
        );
      }
    }

    const now = new Date().toISOString();
    const createdItems: DatasetTable[] = [];

    for (const item of normalizedTables) {
      const id = generateSortableTableId();
      tx.insert(datasetTable)
        .values({
          id,
          datasetId,
          dataSourceId,
          schemaName: item.schemaName,
          tableName: item.tableName,
          createdAt: now,
        })
        .run();

      createdItems.push({
        id,
        datasetId,
        dataSourceId,
        dataSourceName: targetSource.name,
        dataSourceType: targetSource.type,
        schemaName: item.schemaName,
        tableName: item.tableName,
        createdAt: now,
      });
    }

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return { items: createdItems };
  });
}

export function deleteDatasetTable(
  db: AppDatabase,
  datasetId: string,
  tableId: string,
): boolean {
  return db.transaction((tx) => {
    const result = tx
      .delete(datasetTable)
      .where(
        and(
          eq(datasetTable.datasetId, datasetId),
          eq(datasetTable.id, tableId),
        ),
      )
      .run();

    if (result.changes === 0) {
      return false;
    }

    tx.update(dataset)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(dataset.id, datasetId))
      .run();

    return true;
  });
}
