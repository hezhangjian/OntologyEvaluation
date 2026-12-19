import { randomBytes } from 'node:crypto';
import type {
  BatchDeleteDatasetQaPairsReq,
  BatchDeleteDatasetQaPairsResp,
  BatchUpdateDatasetQaPairsReq,
  BatchUpdateDatasetQaPairsResp,
  CreateDatasetQaPairReq,
  DatasetQaPair,
  DatasetQaPairImportMode,
  DatasetQaPairPage,
  ImportDatasetQaPairsResp,
  QaPairDifficulty,
  ReorderDatasetQaPairsReq,
  UpdateDatasetQaPairReq,
} from '@ontology-evaluation/api/types';
import { and, asc, count, eq, inArray, sql } from 'drizzle-orm';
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

export function generateSortableQaPairId(): string {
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

function normalizeTags(tags?: readonly string[]): string[] {
  if (!Array.isArray(tags)) {
    return [];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of tags) {
    const cleaned = String(raw ?? '').trim().slice(0, 32);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      out.push(cleaned);
    }
    if (out.length >= 16) {
      break;
    }
  }
  return out;
}

function toPublicDatasetQaPair(row: DatasetQaPairRow): DatasetQaPair {
  return {
    id: row.id,
    datasetId: row.datasetId,
    sortOrder: row.sortOrder,
    question: row.question,
    answer: row.answer,
    ...(row.category ? { category: row.category } : {}),
    ...(row.difficulty
      ? { difficulty: row.difficulty as QaPairDifficulty }
      : {}),
    tags: Array.isArray(row.tags) ? row.tags : [],
    ...(row.gradingRubric ? { gradingRubric: row.gradingRubric } : {}),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listAllDatasetQaPairs(
  db: AppDatabase,
  datasetId: string,
): DatasetQaPair[] {
  const rows = db
    .select()
    .from(datasetQaPair)
    .where(eq(datasetQaPair.datasetId, datasetId))
    .orderBy(
      asc(datasetQaPair.sortOrder),
      asc(datasetQaPair.createdAt),
      asc(datasetQaPair.id),
    )
    .all();
  return rows.map(toPublicDatasetQaPair);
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
    .orderBy(
      asc(datasetQaPair.sortOrder),
      asc(datasetQaPair.createdAt),
      asc(datasetQaPair.id),
    )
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
  const category = (req.category ?? '').trim();
  const difficulty = req.difficulty ?? '';
  const tags = normalizeTags(req.tags);
  const gradingRubric = (req.gradingRubric ?? '').trim();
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

    const maxOrderRow = tx
      .select({
        maxOrder: sql<number>`coalesce(max(${datasetQaPair.sortOrder}), 0)`.mapWith(
          Number,
        ),
      })
      .from(datasetQaPair)
      .where(eq(datasetQaPair.datasetId, datasetId))
      .get();
    const sortOrder = Number(maxOrderRow?.maxOrder ?? 0) + 1;

    tx.insert(datasetQaPair)
      .values({
        id,
        datasetId,
        sortOrder,
        question,
        answer,
        category,
        difficulty,
        tags,
        gradingRubric,
        createdAt: now,
        updatedAt: now,
      })
      .run();

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return toPublicDatasetQaPair({
      id,
      datasetId,
      sortOrder,
      question,
      answer,
      category,
      difficulty,
      tags,
      gradingRubric,
      createdAt: now,
      updatedAt: now,
    });
  });
}

export function updateDatasetQaPair(
  db: AppDatabase,
  datasetId: string,
  qaPairId: string,
  req: UpdateDatasetQaPairReq,
): DatasetQaPair | null {
  const hasAnyUpdate =
    req.question !== undefined ||
    req.answer !== undefined ||
    req.category !== undefined ||
    req.difficulty !== undefined ||
    req.clearDifficulty !== undefined ||
    req.tags !== undefined ||
    req.gradingRubric !== undefined;

  if (!hasAnyUpdate) {
    throw new DatasetValidationError(
      'At least one field must be provided when updating a QA pair.',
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
  if (req.category !== undefined) {
    updates.category = req.category.trim();
  }
  if (req.clearDifficulty) {
    updates.difficulty = '';
  } else if (req.difficulty !== undefined) {
    updates.difficulty = req.difficulty;
  }
  if (req.tags !== undefined) {
    updates.tags = normalizeTags(req.tags);
  }
  if (req.gradingRubric !== undefined) {
    updates.gradingRubric = req.gradingRubric.trim();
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

    if (Number(result.changes) === 0) {
      return false;
    }

    tx.update(dataset)
      .set({ updatedAt: new Date().toISOString() })
      .where(eq(dataset.id, datasetId))
      .run();

    return true;
  });
}

export function batchDeleteDatasetQaPairs(
  db: AppDatabase,
  datasetId: string,
  req: BatchDeleteDatasetQaPairsReq,
): BatchDeleteDatasetQaPairsResp | null {
  const ids = [...new Set(req.qaPairIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) {
    throw new DatasetValidationError('qaPairIds must not be empty.');
  }

  return db.transaction((tx) => {
    const parent = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!parent) {
      return null;
    }

    const result = tx
      .delete(datasetQaPair)
      .where(
        and(
          eq(datasetQaPair.datasetId, datasetId),
          inArray(datasetQaPair.id, ids),
        ),
      )
      .run();

    if (Number(result.changes) > 0) {
      tx.update(dataset)
        .set({ updatedAt: new Date().toISOString() })
        .where(eq(dataset.id, datasetId))
        .run();
    }

    return { deletedCount: Number(result.changes) };
  });
}

export function batchUpdateDatasetQaPairs(
  db: AppDatabase,
  datasetId: string,
  req: BatchUpdateDatasetQaPairsReq,
): BatchUpdateDatasetQaPairsResp | null {
  const ids = [...new Set(req.qaPairIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) {
    throw new DatasetValidationError('qaPairIds must not be empty.');
  }

  const now = new Date().toISOString();
  const updates: Partial<typeof datasetQaPair.$inferInsert> = {
    updatedAt: now,
  };
  let hasField = false;
  if (req.category !== undefined) {
    updates.category = req.category.trim();
    hasField = true;
  }
  if (req.clearDifficulty) {
    updates.difficulty = '';
    hasField = true;
  } else if (req.difficulty !== undefined) {
    updates.difficulty = req.difficulty;
    hasField = true;
  }
  if (req.tags !== undefined) {
    updates.tags = normalizeTags(req.tags);
    hasField = true;
  }
  if (req.gradingRubric !== undefined) {
    updates.gradingRubric = req.gradingRubric.trim();
    hasField = true;
  }
  if (!hasField) {
    throw new DatasetValidationError(
      'At least one metadata field must be provided for batch update.',
    );
  }

  return db.transaction((tx) => {
    const parent = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!parent) {
      return null;
    }

    const result = tx
      .update(datasetQaPair)
      .set(updates)
      .where(
        and(
          eq(datasetQaPair.datasetId, datasetId),
          inArray(datasetQaPair.id, ids),
        ),
      )
      .run();

    if (Number(result.changes) > 0) {
      tx.update(dataset)
        .set({ updatedAt: now })
        .where(eq(dataset.id, datasetId))
        .run();
    }

    return { updatedCount: Number(result.changes) };
  });
}

export function reorderDatasetQaPairs(
  db: AppDatabase,
  datasetId: string,
  req: ReorderDatasetQaPairsReq,
): boolean {
  const requestedIds = req.qaPairIds.map((id) => id.trim()).filter(Boolean);
  if (requestedIds.length === 0) {
    throw new DatasetValidationError('qaPairIds must not be empty.');
  }

  return db.transaction((tx) => {
    const parent = tx
      .select({ id: dataset.id })
      .from(dataset)
      .where(eq(dataset.id, datasetId))
      .get();
    if (!parent) {
      return false;
    }

    const existingRows = tx
      .select({ id: datasetQaPair.id })
      .from(datasetQaPair)
      .where(eq(datasetQaPair.datasetId, datasetId))
      .orderBy(
        asc(datasetQaPair.sortOrder),
        asc(datasetQaPair.createdAt),
        asc(datasetQaPair.id),
      )
      .all();
    const existingSet = new Set(existingRows.map((r) => r.id));

    const ordered: string[] = [];
    const seen = new Set<string>();
    for (const id of requestedIds) {
      if (!existingSet.has(id)) {
        throw new DatasetValidationError(
          `QA pair '${id}' does not belong to dataset '${datasetId}'.`,
        );
      }
      if (!seen.has(id)) {
        seen.add(id);
        ordered.push(id);
      }
    }
    for (const row of existingRows) {
      if (!seen.has(row.id)) {
        ordered.push(row.id);
      }
    }

    const now = new Date().toISOString();
    const stmt = db.$client.prepare(`
      UPDATE dataset_qa_pair
      SET sort_order = ?, updated_at = ?
      WHERE dataset_id = ? AND id = ?
    `);
    ordered.forEach((id, idx) => {
      stmt.run(idx + 1, now, datasetId, id);
    });

    tx.update(dataset)
      .set({ updatedAt: now })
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

    let baseOrder = 0;
    if (mode === 'replace') {
      tx.delete(datasetQaPair)
        .where(eq(datasetQaPair.datasetId, datasetId))
        .run();
    } else {
      const maxOrderRow = tx
        .select({
          maxOrder: sql<number>`coalesce(max(${datasetQaPair.sortOrder}), 0)`.mapWith(
            Number,
          ),
        })
        .from(datasetQaPair)
        .where(eq(datasetQaPair.datasetId, datasetId))
        .get();
      baseOrder = Number(maxOrderRow?.maxOrder ?? 0);
    }

    const insertStmt = db.$client.prepare(`
      INSERT INTO dataset_qa_pair (
        id, dataset_id, sort_order, question, answer,
        category, difficulty, tags, grading_rubric, created_at, updated_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    items.forEach((item, idx) => {
      insertStmt.run(
        generateSortableQaPairId(),
        datasetId,
        baseOrder + idx + 1,
        item.question,
        item.answer,
        (item.category ?? '').trim(),
        item.difficulty ?? '',
        JSON.stringify(normalizeTags(item.tags)),
        (item.gradingRubric ?? '').trim(),
        now,
        now,
      );
    });

    tx.update(dataset)
      .set({ updatedAt: now })
      .where(eq(dataset.id, datasetId))
      .run();

    return { importedCount: items.length };
  });
}
