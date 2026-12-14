import path from 'node:path';
import type { CreateDatasetQaPairReq } from '@ontology-evaluation/api/types';
import { DatasetValidationError } from './errors.js';

export const MAX_QA_QUESTION_LENGTH = 4096;
export const MAX_QA_ANSWER_LENGTH = 8192;
export const MAX_QA_IMPORT_FILE_BYTES = 10 * 1024 * 1024;
export const MAX_QA_IMPORT_ITEMS = 10_000;

function validateQaPairFields(
  rawQuestion: unknown,
  rawAnswer: unknown,
  location: string,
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

  return { question, answer };
}

function parseCsvRows(text: string): string[][] {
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
  if (header.length !== 2 || header[0] !== 'question' || header[1] !== 'answer') {
    throw new DatasetValidationError(
      "CSV header must be exactly 'question,answer'.",
    );
  }

  const items: CreateDatasetQaPairReq[] = [];
  for (let idx = 1; idx < rows.length; idx += 1) {
    const row = rows[idx]!;
    const rowNumber = idx + 1;
    if (row.length !== 2) {
      throw new DatasetValidationError(
        `CSV row ${rowNumber}: expected 2 columns, got ${row.length}.`,
      );
    }
    items.push(validateQaPairFields(row[0], row[1], `CSV row ${rowNumber}`));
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
  return validateQaPairFields(record.question, record.answer, location);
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
