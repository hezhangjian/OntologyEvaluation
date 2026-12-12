import type {
  CreateDatasetQuestionReq,
  CreateDatasetReq,
  Dataset,
  DatasetFile,
  DatasetPage,
  DatasetQuestion,
  UpdateDatasetReq,
} from "@ontology-evaluation/api/types";
import { count, desc, eq } from "drizzle-orm";
import { sqliteTable, text } from "drizzle-orm/sqlite-core";
import { getDb, getSqliteClient } from "../db/index.js";
import {
  ApiHttpError,
  makeId,
  nowIso,
  optionalString,
  requireString,
} from "../lib/errors.js";
import { parseQuestionsFile } from "../lib/parsers.js";

interface StoredDatasetData {
  name: string;
  description: string;
  createdAt?: string;
}

interface DatasetRow {
  id: string;
  name: string;
  description: string;
  created_at: string;
  updated_at: string;
}

interface DatasetFileMetaRow {
  id: string;
  dataset_id: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  preview_text: string | null;
  created_at: string;
}

interface DatasetQuestionRow {
  id: string;
  dataset_id: string;
  sort_order: number;
  question: string;
  expected_answer: string;
  created_at: string;
}

const datasetsTable = sqliteTable("datasets", {
  id: text("id").primaryKey(),
  data: text("data", { mode: "json" }).$type<StoredDatasetData>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

const TEXT_EXTENSIONS = new Set([
  ".csv",
  ".tsv",
  ".json",
  ".jsonl",
  ".txt",
  ".md",
  ".sql",
  ".yaml",
  ".yml",
  ".ttl",
  ".owl",
  ".rdf",
  ".xml",
]);

function inferMimeType(filename: string, providedMime: string): string {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv")) return "text/csv";
  if (lower.endsWith(".json") || lower.endsWith(".jsonl")) {
    return "application/json";
  }
  if (lower.endsWith(".sql")) return "application/sql";
  if (lower.endsWith(".md")) return "text/markdown";
  if (lower.endsWith(".txt")) return "text/plain";
  if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
    return "application/yaml";
  }
  if (lower.endsWith(".ttl")) return "text/turtle";
  if (
    lower.endsWith(".owl") ||
    lower.endsWith(".rdf") ||
    lower.endsWith(".xml")
  ) {
    return "application/xml";
  }
  if (lower.endsWith(".sqlite") || lower.endsWith(".db")) {
    return "application/vnd.sqlite3";
  }
  return providedMime || "application/octet-stream";
}

export function isLikelyTextBuffer(
  filename: string,
  mimeType: string,
  buf: Buffer,
): boolean {
  if (buf.length === 0) return true;
  const checkLen = Math.min(buf.length, 8192);
  for (let i = 0; i < checkLen; i += 1) {
    if (buf[i] === 0) return false;
  }
  const lower = filename.toLowerCase();
  for (const ext of TEXT_EXTENSIONS) {
    if (lower.endsWith(ext)) return true;
  }
  return (
    mimeType.startsWith("text/") ||
    mimeType.includes("json") ||
    mimeType.includes("xml") ||
    mimeType.includes("yaml") ||
    mimeType.includes("sql")
  );
}

function mapFileRow(row: DatasetFileMetaRow): DatasetFile {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes,
    previewText: row.preview_text,
    createdAt: row.created_at,
  };
}

function mapQuestionRow(row: DatasetQuestionRow): DatasetQuestion {
  return {
    id: row.id,
    datasetId: row.dataset_id,
    question: row.question,
    expectedAnswer: row.expected_answer,
    createdAt: row.created_at,
  };
}

function toDatasetRow(row: {
  id: string;
  data: StoredDatasetData;
  updatedAt: string;
}): DatasetRow {
  const d = row.data ?? { name: "", description: "" };
  return {
    id: row.id,
    name: d.name ?? "",
    description: d.description ?? "",
    created_at: d.createdAt ?? row.updatedAt,
    updated_at: row.updatedAt,
  };
}

function requireDatasetRow(datasetId: string): DatasetRow {
  const row = getDb()
    .select()
    .from(datasetsTable)
    .where(eq(datasetsTable.id, datasetId))
    .get();
  if (!row) {
    throw new ApiHttpError(404, `Dataset '${datasetId}' was not found.`);
  }
  return toDatasetRow(row);
}

function touchDataset(datasetId: string): void {
  getDb()
    .update(datasetsTable)
    .set({ updatedAt: nowIso() })
    .where(eq(datasetsTable.id, datasetId))
    .run();
}

export function listDatasets(limit: number, offset: number): DatasetPage {
  const db = getDb();
  const client = getSqliteClient();
  const totalRow = db.select({ total: count() }).from(datasetsTable).get();
  const rows = db
    .select()
    .from(datasetsTable)
    .orderBy(desc(datasetsTable.updatedAt))
    .limit(limit)
    .offset(offset)
    .all();

  const fileCountStmt = client.prepare(
    "SELECT COUNT(*) AS c FROM dataset_files WHERE dataset_id = ?",
  );
  const questionCountStmt = client.prepare(
    "SELECT COUNT(*) AS c FROM dataset_questions WHERE dataset_id = ?",
  );

  const items: Dataset[] = rows.map((raw) => {
    const row = toDatasetRow(raw);
    return {
      id: row.id,
      name: row.name,
      description: row.description,
      fileCount: (fileCountStmt.get(row.id) as { c: number }).c,
      questionCount: (questionCountStmt.get(row.id) as { c: number }).c,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  });

  return { items, total: totalRow?.total ?? 0, limit, offset };
}

export function getDataset(datasetId: string): Dataset {
  const client = getSqliteClient();
  const row = requireDatasetRow(datasetId);
  const fileRows = client
    .prepare(
      `SELECT id, dataset_id, filename, mime_type, size_bytes, preview_text, created_at
       FROM dataset_files
       WHERE dataset_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(datasetId) as unknown as DatasetFileMetaRow[];

  const questionRows = client
    .prepare(
      `SELECT id, dataset_id, sort_order, question, expected_answer, created_at
       FROM dataset_questions
       WHERE dataset_id = ?
       ORDER BY sort_order ASC, created_at ASC, id ASC`,
    )
    .all(datasetId) as unknown as DatasetQuestionRow[];

  const files = fileRows.map(mapFileRow);
  const questions = questionRows.map(mapQuestionRow);

  return {
    id: row.id,
    name: row.name,
    description: row.description,
    fileCount: files.length,
    questionCount: questions.length,
    files,
    questions,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function createDataset(input: CreateDatasetReq): Dataset {
  const name = requireString(input.name, "name", 32);
  const description =
    optionalString(input.description, "description", 1024) ?? "";
  const id = makeId("ds");
  const now = nowIso();
  const data: StoredDatasetData = {
    name,
    description,
    createdAt: now,
  };

  getDb()
    .insert(datasetsTable)
    .values({ id, data, updatedAt: now })
    .run();

  return getDataset(id);
}

export function updateDataset(
  datasetId: string,
  input: UpdateDatasetReq,
): Dataset {
  const existing = requireDatasetRow(datasetId);
  const name =
    input.name !== undefined
      ? requireString(input.name, "name", 32)
      : existing.name;
  const description =
    input.description !== undefined
      ? (optionalString(input.description, "description", 1024) ?? "")
      : existing.description;

  const data: StoredDatasetData = {
    name,
    description,
    createdAt: existing.created_at,
  };

  getDb()
    .update(datasetsTable)
    .set({ data, updatedAt: nowIso() })
    .where(eq(datasetsTable.id, datasetId))
    .run();

  return getDataset(datasetId);
}

export function deleteDataset(datasetId: string): void {
  requireDatasetRow(datasetId);
  getDb().delete(datasetsTable).where(eq(datasetsTable.id, datasetId)).run();
}

export function uploadDatasetFile(
  datasetId: string,
  upload: { filename: string; mimeType: string; content: Buffer },
): DatasetFile {
  requireDatasetRow(datasetId);
  const cleanName = upload.filename.trim() || "source-file.dat";
  const mimeType = inferMimeType(cleanName, upload.mimeType);
  const isText = isLikelyTextBuffer(cleanName, mimeType, upload.content);
  const previewText = isText
    ? upload.content.toString("utf8").slice(0, 2000)
    : null;

  const id = makeId("file");
  const now = nowIso();

  getSqliteClient()
    .prepare(
      `INSERT INTO dataset_files
        (id, dataset_id, filename, mime_type, size_bytes, content_blob, preview_text, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      id,
      datasetId,
      cleanName,
      mimeType,
      upload.content.byteLength,
      upload.content,
      previewText,
      now,
    );

  touchDataset(datasetId);

  return {
    id,
    datasetId,
    filename: cleanName,
    mimeType,
    sizeBytes: upload.content.byteLength,
    previewText,
    createdAt: now,
  };
}

export function getDatasetFileBinary(
  datasetId: string,
  fileId: string,
): { filename: string; mimeType: string; content: Buffer } {
  requireDatasetRow(datasetId);
  const row = getSqliteClient()
    .prepare(
      `SELECT filename, mime_type, content_blob
       FROM dataset_files
       WHERE id = ? AND dataset_id = ?`,
    )
    .get(fileId, datasetId) as
    | { filename: string; mime_type: string; content_blob: Uint8Array }
    | undefined;

  if (!row) {
    throw new ApiHttpError(
      404,
      `File '${fileId}' was not found in Dataset '${datasetId}'.`,
    );
  }

  return {
    filename: row.filename,
    mimeType: row.mime_type,
    content: Buffer.from(row.content_blob),
  };
}

export function listDatasetFilesWithContent(datasetId: string): Array<{
  meta: DatasetFile;
  inlineText: string | null;
}> {
  const rows = getSqliteClient()
    .prepare(
      `SELECT id, dataset_id, filename, mime_type, size_bytes, content_blob, preview_text, created_at
       FROM dataset_files
       WHERE dataset_id = ?
       ORDER BY created_at ASC, id ASC`,
    )
    .all(datasetId) as unknown as Array<
    DatasetFileMetaRow & { content_blob: Uint8Array }
  >;

  return rows.map((row) => {
    const buf = Buffer.from(row.content_blob);
    const canInline =
      buf.byteLength <= 512 * 1024 &&
      isLikelyTextBuffer(row.filename, row.mime_type, buf);
    return {
      meta: mapFileRow(row),
      inlineText: canInline ? buf.toString("utf8") : null,
    };
  });
}

export function deleteDatasetFile(datasetId: string, fileId: string): void {
  requireDatasetRow(datasetId);
  const res = getSqliteClient()
    .prepare("DELETE FROM dataset_files WHERE id = ? AND dataset_id = ?")
    .run(fileId, datasetId);
  if (res.changes === 0) {
    throw new ApiHttpError(404, `File '${fileId}' was not found.`);
  }
  touchDataset(datasetId);
}

export function importDatasetQuestionsFromFile(
  datasetId: string,
  filename: string,
  content: Buffer,
  mode: "append" | "replace" = "replace",
): Dataset {
  requireDatasetRow(datasetId);
  const parsed = parseQuestionsFile(filename, content);
  const client = getSqliteClient();

  let startOrder = 0;
  if (mode === "replace") {
    client
      .prepare("DELETE FROM dataset_questions WHERE dataset_id = ?")
      .run(datasetId);
  } else {
    const maxRow = client
      .prepare(
        "SELECT COALESCE(MAX(sort_order), 0) AS m FROM dataset_questions WHERE dataset_id = ?",
      )
      .get(datasetId) as { m: number };
    startOrder = maxRow.m;
  }

  const insertStmt = client.prepare(
    `INSERT INTO dataset_questions
      (id, dataset_id, sort_order, question, expected_answer, created_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  );
  const now = nowIso();
  parsed.forEach((item, idx) => {
    insertStmt.run(
      makeId("q"),
      datasetId,
      startOrder + idx + 1,
      item.question.slice(0, 2000),
      item.expectedAnswer.slice(0, 4000),
      now,
    );
  });

  touchDataset(datasetId);
  return getDataset(datasetId);
}

export function createDatasetQuestion(
  datasetId: string,
  input: CreateDatasetQuestionReq,
): DatasetQuestion {
  requireDatasetRow(datasetId);
  const question = requireString(input.question, "question", 2000);
  const expectedAnswer = requireString(
    input.expectedAnswer,
    "expectedAnswer",
    4000,
  );
  const client = getSqliteClient();

  const maxRow = client
    .prepare(
      "SELECT COALESCE(MAX(sort_order), 0) AS m FROM dataset_questions WHERE dataset_id = ?",
    )
    .get(datasetId) as { m: number };

  const id = makeId("q");
  const now = nowIso();
  client
    .prepare(
      `INSERT INTO dataset_questions
        (id, dataset_id, sort_order, question, expected_answer, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    )
    .run(id, datasetId, maxRow.m + 1, question, expectedAnswer, now);

  touchDataset(datasetId);

  return {
    id,
    datasetId,
    question,
    expectedAnswer,
    createdAt: now,
  };
}

export function deleteDatasetQuestion(
  datasetId: string,
  questionId: string,
): void {
  requireDatasetRow(datasetId);
  const res = getSqliteClient()
    .prepare("DELETE FROM dataset_questions WHERE id = ? AND dataset_id = ?")
    .run(questionId, datasetId);
  if (res.changes === 0) {
    throw new ApiHttpError(404, `Question '${questionId}' was not found.`);
  }
  touchDataset(datasetId);
}
