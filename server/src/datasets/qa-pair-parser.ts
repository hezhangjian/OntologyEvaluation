import path from 'node:path';
import {
  QaPairDifficulty,
  type CreateDatasetQaPairReq,
} from '@ontology-evaluation/api/types';
import { DatasetValidationError } from './errors.js';

export const MAX_QA_QUESTION_LENGTH = 4096;
export const MAX_QA_ANSWER_LENGTH = 8192;
export const MAX_QA_CATEGORY_LENGTH = 64;
export const MAX_QA_RUBRIC_LENGTH = 2048;
export const MAX_QA_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_QA_IMPORT_ITEMS = 10_000;

const VALID_DIFFICULTIES = new Set<string>(Object.values(QaPairDifficulty));
const OPTIONAL_CSV_COLUMNS = new Set([
  'category',
  'difficulty',
  'tags',
  'grading_rubric',
  'gradingRubric',
]);

function normalizeOptionalMetadata(
  raw: {
    category?: unknown;
    difficulty?: unknown;
    tags?: unknown;
    gradingRubric?: unknown;
  },
  location: string,
): Pick<
  CreateDatasetQaPairReq,
  'category' | 'difficulty' | 'tags' | 'gradingRubric'
> {
  const category =
    typeof raw.category === 'string'
      ? raw.category.trim().slice(0, MAX_QA_CATEGORY_LENGTH)
      : undefined;

  let difficulty: QaPairDifficulty | undefined;
  if (raw.difficulty !== undefined && raw.difficulty !== null && raw.difficulty !== '') {
    if (
      typeof raw.difficulty !== 'string' ||
      !VALID_DIFFICULTIES.has(raw.difficulty.trim().toLowerCase())
    ) {
      throw new DatasetValidationError(
        `${location}: 'difficulty' must be one of easy, medium, hard.`,
      );
    }
    difficulty = raw.difficulty.trim().toLowerCase() as QaPairDifficulty;
  }

  let tags: string[] | undefined;
  if (Array.isArray(raw.tags)) {
    tags = raw.tags
      .map((t) => String(t ?? '').trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 16);
  } else if (typeof raw.tags === 'string' && raw.tags.trim()) {
    tags = raw.tags
      .split(/[;|,]/)
      .map((t) => t.trim().slice(0, 32))
      .filter(Boolean)
      .slice(0, 16);
  }

  const gradingRubric =
    typeof raw.gradingRubric === 'string'
      ? raw.gradingRubric.trim().slice(0, MAX_QA_RUBRIC_LENGTH)
      : undefined;

  return {
    ...(category ? { category } : {}),
    ...(difficulty ? { difficulty } : {}),
    ...(tags && tags.length > 0 ? { tags } : {}),
    ...(gradingRubric ? { gradingRubric } : {}),
  };
}

function validateQaPairFields(
  rawQuestion: unknown,
  rawAnswer: unknown,
  location: string,
  extra?: {
    category?: unknown;
    difficulty?: unknown;
    tags?: unknown;
    gradingRubric?: unknown;
  },
): CreateDatasetQaPairReq {
  if (typeof rawQuestion !== 'string') {
    throw new DatasetValidationError(
      `${location}: 'question' must be a string.`,
    );
  }
  if (typeof rawAnswer !== 'string') {
    throw new DatasetValidationError(`${location}: 'answer' must be a string.`);
  }

  const question = rawQuestion.trim();
  const answer = rawAnswer.trim();

  if (question.length === 0) {
    throw new DatasetValidationError(
      `${location}: 'question' must not be empty.`,
    );
  }
  if (question.length > MAX_QA_QUESTION_LENGTH) {
    throw new DatasetValidationError(
      `${location}: 'question' exceeds maximum length of ${MAX_QA_QUESTION_LENGTH} characters.`,
    );
  }
  if (answer.length === 0) {
    throw new DatasetValidationError(
      `${location}: 'answer' must not be empty.`,
    );
  }
  if (answer.length > MAX_QA_ANSWER_LENGTH) {
    throw new DatasetValidationError(
      `${location}: 'answer' exceeds maximum length of ${MAX_QA_ANSWER_LENGTH} characters.`,
    );
  }

  return {
    question,
    answer,
    ...(extra ? normalizeOptionalMetadata(extra, location) : {}),
  };
}

export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;
  let fieldStarted = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
      continue;
    }

    if (ch === '"') {
      if (fieldStarted && currentField.trim().length > 0) {
        throw new DatasetValidationError(
          'Invalid CSV syntax: unexpected quote inside unquoted field.',
        );
      }
      inQuotes = true;
      fieldStarted = true;
      continue;
    }

    if (ch === ',') {
      currentRow.push(currentField);
      currentField = '';
      fieldStarted = false;
      continue;
    }

    if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') {
        i += 1;
      }
      currentRow.push(currentField);
      rows.push(currentRow);
      currentRow = [];
      currentField = '';
      fieldStarted = false;
      continue;
    }

    currentField += ch;
    fieldStarted = true;
  }

  if (inQuotes) {
    throw new DatasetValidationError(
      'Invalid CSV syntax: unclosed quoted field.',
    );
  }

  if (fieldStarted || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

function parseCsvQaPairs(text: string): CreateDatasetQaPairReq[] {
  const rows = parseCsvRows(text).filter(
    (row) => !(row.length === 1 && row[0]?.trim() === ''),
  );

  if (rows.length === 0) {
    throw new DatasetValidationError('CSV file is empty.');
  }

  const header = rows[0]!.map((col) => col.trim());
  if (
    header.length < 2 ||
    header[0] !== 'question' ||
    header[1] !== 'answer' ||
    header.slice(2).some((col) => !OPTIONAL_CSV_COLUMNS.has(col))
  ) {
    throw new DatasetValidationError(
      "CSV header must start with 'question,answer' (with optional category,difficulty,tags,gradingRubric columns).",
    );
  }

  const categoryIdx = header.indexOf('category');
  const difficultyIdx = header.indexOf('difficulty');
  const tagsIdx = header.indexOf('tags');
  const rubricIdx =
    header.indexOf('gradingRubric') >= 0
      ? header.indexOf('gradingRubric')
      : header.indexOf('grading_rubric');

  const items: CreateDatasetQaPairReq[] = [];
  for (let idx = 1; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const rowNumber = idx + 1;
    if (row.length !== header.length) {
      throw new DatasetValidationError(
        `CSV row ${rowNumber}: expected ${header.length} columns, got ${row.length}.`,
      );
    }
    items.push(
      validateQaPairFields(row[0], row[1], `CSV row ${rowNumber}`, {
        category: categoryIdx >= 0 ? row[categoryIdx] : undefined,
        difficulty: difficultyIdx >= 0 ? row[difficultyIdx] : undefined,
        tags: tagsIdx >= 0 ? row[tagsIdx] : undefined,
        gradingRubric: rubricIdx >= 0 ? row[rubricIdx] : undefined,
      }),
    );
  }

  return items;
}

function parseJsonObjectQaPair(
  raw: unknown,
  location: string,
): CreateDatasetQaPairReq {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new DatasetValidationError(`${location}: expected a JSON object.`);
  }
  const record = raw as Record<string, unknown>;
  return validateQaPairFields(record.question, record.answer, location, {
    category: record.category,
    difficulty: record.difficulty,
    tags: record.tags,
    gradingRubric: record.gradingRubric ?? record.grading_rubric,
  });
}

function parseJsonQaPairs(text: string): CreateDatasetQaPairReq[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new DatasetValidationError('File is not valid JSON.');
  }

  if (!Array.isArray(parsed)) {
    throw new DatasetValidationError(
      'JSON import file must contain a top-level array of { question, answer } objects.',
    );
  }

  return parsed.map((entry, idx) =>
    parseJsonObjectQaPair(entry, `JSON item ${idx + 1}`),
  );
}

function parseJsonlQaPairs(text: string): CreateDatasetQaPairReq[] {
  const lines = text.split(/\r?\n/);
  const items: CreateDatasetQaPairReq[] = [];

  for (let idx = 0; idx < lines.length; idx += 1) {
    const trimmed = lines[idx]!.trim();
    if (!trimmed) {
      continue;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new DatasetValidationError(
        `JSONL line ${idx + 1}: invalid JSON syntax.`,
      );
    }

    items.push(parseJsonObjectQaPair(parsed, `JSONL line ${idx + 1}`));
  }

  return items;
}

export function parseQaPairsImportFile(
  fileName: string,
  content: Buffer,
): CreateDatasetQaPairReq[] {
  const ext = path.extname(fileName).toLowerCase();
  if (ext !== '.csv' && ext !== '.json' && ext !== '.jsonl') {
    throw new DatasetValidationError(
      'Unsupported file format. Expected a .csv, .json, or .jsonl file.',
    );
  }

  const text = content.toString('utf8').replace(/^\uFEFF/, '');
  let items: CreateDatasetQaPairReq[];

  if (ext === '.csv') {
    items = parseCsvQaPairs(text);
  } else if (ext === '.json') {
    items = parseJsonQaPairs(text);
  } else {
    items = parseJsonlQaPairs(text);
  }

  if (items.length === 0) {
    throw new DatasetValidationError('Import file contains no QA pairs.');
  }
  if (items.length > MAX_QA_IMPORT_ITEMS) {
    throw new DatasetValidationError(
      `Import file exceeds maximum of ${MAX_QA_IMPORT_ITEMS} QA pairs.`,
    );
  }

  return items;
}
