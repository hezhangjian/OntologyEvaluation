import { randomBytes } from 'node:crypto';
import type {
  CreateDatasetQaPairReq,
  DatasetQaPair,
  DatasetQaPairImportMode,
  DatasetQaPairPage,
  ImportDatasetQaPairsResp,
  UpdateDatasetQaPairReq,
} from '@ontology-evaluation/api/types';
import { and, asc, count, eq } from 'drizzle-orm';
import type { AppDatabase } from '../db/index.js';
import { datasetExists } from './dataset-store.js';
import {
  DatasetNotFoundError,
  DatasetValidationError,
} from './errors.js';
import { dataset, datasetQaPair } from './schema.js';

type DatasetQaPairRow = typeof datasetQaPair.$inferSelect;

let lastIdTimestampMs = 0;
let monotonicCounter = 0;

function generateSortableQaPairId(): string {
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
  return `qa_${timeHex}${seqHex}${randHex}`;
}

function toPublicDatasetQaPair(row: DatasetQaPairRow): DatasetQaPair {
  return {
    id: row.id,
    datasetId: row.datasetId,
    question: row.question,
    answer: row.answer,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listDatasetQaPairs(
  db: AppDatabase,
  datasetId: string,
  limit: number,
  offset: number,
): DatasetQaPairPage | null {
  if (!datasetExists(db, datasetId)) {
    return null;
  }

  const totalRow = db
    .select({ total: count() })
    .from(datasetQaPair)
    .where(eq(datasetQaPair.datasetId, datasetId))
    .get();

  const rows = db
    .select()
    .from(datasetQaPair)
    .where(eq(datasetQaPair.datasetId, datasetId))
    .orderBy(asc(datasetQaPair.createdAt), asc(datasetQaPair.id))
    .limit(limit)
    .offset(offset)
    .all();

  return {
    items: rows.map(toPublicDatasetQaPair),
    total: totalRow?.total ?? 0,
    limit,
    offset,
  };
}

export function getDatasetQaPair(
  db: AppDatabase,
  datasetId: string,
  qaPairId: string,
): DatasetQaPair | null {
  const row = db
    .select()
    .from(datasetQaPair)
    .where(
      and(
        eq(datasetQaPair.datasetId, datasetId),
        eq(datasetQaPair.id, qaPairId),
      ),
    )
    .get();

  return row ? toPublicDatasetQaPair(row) : null;
}

export function createDatasetQaPair(
  db: AppDatabase,
  datasetId: string,
  req: CreateDatasetQaPairReq,
): DatasetQaPair | null {
  const question = req.question.trim();
  const answer = req.answer.trim();
  const id = generateSortableQaPairId();
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    const parent = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!parent) {
      return null;
    }

    tx.insert(datasetQaPair)
      .values({
        id,
        datasetId,
        question,
        answer,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return {
      id,
      datasetId,
      question,
      answer,
      createdAt: now,
      updatedAt: now,
    };
  });
}

export function updateDatasetQaPair(
  db: AppDatabase,
  datasetId: string,
  qaPairId: string,
  req: UpdateDatasetQaPairReq,
): DatasetQaPair | null {
  if (req.question === undefined && req.answer === undefined) {
    throw new DatasetValidationError(
      "At least one of 'question' or 'answer' must be provided.",
    );
  }

  const now = new Date().toISOString();
  const updates: Partial<typeof datasetQaPair.$inferInsert> = {
    updatedAt: now,
  };
  if (req.question !== undefined) {
    updates.question = req.question.trim();
  }
  if (req.answer !== undefined) {
    updates.answer = req.answer.trim();
  }

  return db.transaction((tx) => {
    const updated = tx
      .update(datasetQaPair)
      .set(updates)
      .where(
        and(
          eq(datasetQaPair.datasetId, datasetId),
          eq(datasetQaPair.id, qaPairId),
        ),
      )
      .returning()
      .get();

    if (!updated) {
      return null;
    }

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return toPublicDatasetQaPair(updated);
  });
}

export function deleteDatasetQaPair(
  db: AppDatabase,
  datasetId: string,
  qaPairId: string,
): boolean {
  return db.transaction((tx) => {
    const result = tx
      .delete(datasetQaPair)
      .where(
        and(
          eq(datasetQaPair.datasetId, datasetId),
          eq(datasetQaPair.id, qaPairId),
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

export function importDatasetQaPairsBatch(
  db: AppDatabase,
  datasetId: string,
  items: readonly CreateDatasetQaPairReq[],
  mode: DatasetQaPairImportMode,
): ImportDatasetQaPairsResp {
  const now = new Date().toISOString();

  return db.transaction((tx) => {
    const parent = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!parent) {
      throw new DatasetNotFoundError();
    }

    if (mode === 'replace') {
      tx.delete(datasetQaPair)
        .where(eq(datasetQaPair.datasetId, datasetId))
        .run();
    }

    const insertStmt = db.$client.prepare(`
      INSERT INTO dataset_qa_pair (id, dataset_id, question, answer, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `);

    for (const item of items) {
      insertStmt.run(
        generateSortableQaPairId(),
        datasetId,
        item.question,
        item.answer,
        now,
        now,
      );
    }

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return { importedCount: items.length };
  });
}
