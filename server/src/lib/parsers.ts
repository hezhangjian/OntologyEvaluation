import { ApiHttpError } from "./errors.js";

export interface ParsedQuestionRow {
  question: string;
  expectedAnswer: string;
}

export interface ParsedCombinedAnswerRow {
  questionId?: string;
  question?: string;
  beforeAnswer: string;
  afterAnswer: string;
}

export interface ParsedSingleStageAnswerRow {
  questionId?: string;
  question?: string;
  answer: string;
}

function stripBom(text: string): string {
  return text.replace(/^\uFEFF/, "");
}

/**
 * Parses RFC-4180 compatible CSV rows supporting quoted fields and newlines.
 */
export function parseCsvRows(rawText: string): string[][] {
  const text = stripBom(rawText).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field.trim());
      field = "";
    } else if (ch === "\n") {
      row.push(field.trim());
      field = "";
      if (row.some(cell => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }

  row.push(field.trim());
  if (row.some(cell => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function normalizeHeader(h: string): string {
  return h.trim().toLowerCase().replace(/[\s_-]+/g, "");
}

function pickRecordValue(obj: Record<string, unknown>, aliases: readonly string[]): string {
  for (const [key, val] of Object.entries(obj)) {
    if (aliases.includes(normalizeHeader(key)) && val !== undefined && val !== null) {
      return String(val).trim();
    }
  }
  return "";
}

const QUESTION_ALIASES = ["question", "prompt", "query", "问题", "题目", "测试问题"];
const EXPECTED_ALIASES = [
  "expectedanswer",
  "expected",
  "groundtruth",
  "referenceanswer",
  "answer",
  "标准答案",
  "期望答案",
  "参考答案",
  "答案",
];
const QUESTION_ID_ALIASES = ["questionid", "qid", "id", "题目id", "问题id"];
const BEFORE_ALIASES = [
  "beforeanswer",
  "beforemodeling",
  "before",
  "baseline",
  "baselineanswer",
  "建模前",
  "建模前回答",
  "建模前答案",
];
const AFTER_ALIASES = [
  "afteranswer",
  "aftermodeling",
  "after",
  "ontologyanswer",
  "建模后",
  "建模后回答",
  "建模后答案",
];
const SINGLE_ANSWER_ALIASES = ["answer", "response", "output", "result", "回答", "答案", "输出"];

function parseJsonObjects(rawText: string): Record<string, unknown>[] {
  const cleaned = stripBom(rawText).trim();
  if (!cleaned) {
    return [];
  }

  try {
    const parsed = JSON.parse(cleaned) as unknown;
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is Record<string, unknown> =>
          item !== null && typeof item === "object" && !Array.isArray(item),
      );
    }
    if (parsed && typeof parsed === "object") {
      const rec = parsed as Record<string, unknown>;
      for (const listKey of ["questions", "answers", "items", "data"]) {
        if (Array.isArray(rec[listKey])) {
          return (rec[listKey] as unknown[]).filter(
            (item): item is Record<string, unknown> =>
              item !== null && typeof item === "object" && !Array.isArray(item),
          );
        }
      }
      // Also support simple { "questionOrId": "answer" } key-value map
      return Object.entries(rec).map(([k, v]) => ({
        questionId: k,
        question: k,
        answer: typeof v === "string" || typeof v === "number" ? String(v) : JSON.stringify(v),
      }));
    }
  } catch {
    // Try JSON Lines (.jsonl)
    const lines = cleaned.split(/\r?\n/).filter(l => l.trim().length > 0);
    const items: Record<string, unknown>[] = [];
    for (const line of lines) {
      const item = JSON.parse(line) as unknown;
      if (item && typeof item === "object" && !Array.isArray(item)) {
        items.push(item as Record<string, unknown>);
      }
    }
    return items;
  }

  return [];
}

function isJsonFile(filename: string, text: string): boolean {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".json") || lower.endsWith(".jsonl")) {
    return true;
  }
  const trimmed = stripBom(text).trim();
  return trimmed.startsWith("[") || trimmed.startsWith("{");
}

export function parseQuestionsFile(filename: string, content: Buffer): ParsedQuestionRow[] {
  const text = content.toString("utf8");
  const results: ParsedQuestionRow[] = [];

  if (isJsonFile(filename, text)) {
    let objects: Record<string, unknown>[];
    try {
      objects = parseJsonObjects(text);
    } catch {
      throw new ApiHttpError(400, "Failed to parse questions JSON file.");
    }
    for (const obj of objects) {
      const question = pickRecordValue(obj, QUESTION_ALIASES);
      const expectedAnswer = pickRecordValue(obj, EXPECTED_ALIASES);
      if (question && expectedAnswer) {
        results.push({ question, expectedAnswer });
      }
    }
  } else {
    const rows = parseCsvRows(text);
    if (rows.length === 0) {
      throw new ApiHttpError(400, "Uploaded questions CSV file is empty.");
    }
    const headers = rows[0].map(normalizeHeader);
    const qIdx = headers.findIndex(h => QUESTION_ALIASES.includes(h));
    const aIdx = headers.findIndex(h => EXPECTED_ALIASES.includes(h));

    if (qIdx >= 0 && aIdx >= 0) {
      for (const row of rows.slice(1)) {
        const question = (row[qIdx] ?? "").trim();
        const expectedAnswer = (row[aIdx] ?? "").trim();
        if (question && expectedAnswer) {
          results.push({ question, expectedAnswer });
        }
      }
    } else if (rows[0].length >= 2) {
      // Fallback for headerless two-column CSV: col0 = question, col1 = expectedAnswer
      for (const row of rows) {
        const question = (row[0] ?? "").trim();
        const expectedAnswer = (row[1] ?? "").trim();
        if (question && expectedAnswer) {
          results.push({ question, expectedAnswer });
        }
      }
    }
  }

  if (results.length === 0) {
    throw new ApiHttpError(
      400,
      "No valid questions found. Provide CSV or JSON with 'question' and 'expectedAnswer' columns.",
    );
  }
  return results;
}

export function parseCombinedAnswersFile(
  filename: string,
  content: Buffer,
): ParsedCombinedAnswerRow[] {
  const text = content.toString("utf8");
  const results: ParsedCombinedAnswerRow[] = [];

  if (isJsonFile(filename, text)) {
    let objects: Record<string, unknown>[];
    try {
      objects = parseJsonObjects(text);
    } catch {
      throw new ApiHttpError(400, "Failed to parse combined result JSON file.");
    }
    for (const obj of objects) {
      const questionId = pickRecordValue(obj, QUESTION_ID_ALIASES) || undefined;
      const question = pickRecordValue(obj, QUESTION_ALIASES) || undefined;
      const beforeAnswer = pickRecordValue(obj, BEFORE_ALIASES);
      const afterAnswer = pickRecordValue(obj, AFTER_ALIASES);
      if (questionId || question) {
        results.push({ questionId, question, beforeAnswer, afterAnswer });
      }
    }
  } else {
    const rows = parseCsvRows(text);
    if (rows.length < 2) {
      throw new ApiHttpError(400, "Combined result CSV must contain a header row and at least one data row.");
    }
    const headers = rows[0].map(normalizeHeader);
    const idIdx = headers.findIndex(h => QUESTION_ID_ALIASES.includes(h));
    const qIdx = headers.findIndex(h => QUESTION_ALIASES.includes(h));
    const beforeIdx = headers.findIndex(h => BEFORE_ALIASES.includes(h));
    const afterIdx = headers.findIndex(h => AFTER_ALIASES.includes(h));

    if ((idIdx < 0 && qIdx < 0) || (beforeIdx < 0 && afterIdx < 0)) {
      throw new ApiHttpError(
        400,
        "CSV headers must include 'questionId' (or 'question') plus 'beforeAnswer' and 'afterAnswer'.",
      );
    }

    for (const row of rows.slice(1)) {
      const questionId = idIdx >= 0 ? (row[idIdx] ?? "").trim() || undefined : undefined;
      const question = qIdx >= 0 ? (row[qIdx] ?? "").trim() || undefined : undefined;
      const beforeAnswer = beforeIdx >= 0 ? (row[beforeIdx] ?? "").trim() : "";
      const afterAnswer = afterIdx >= 0 ? (row[afterIdx] ?? "").trim() : "";
      if (questionId || question) {
        results.push({ questionId, question, beforeAnswer, afterAnswer });
      }
    }
  }

  if (results.length === 0) {
    throw new ApiHttpError(400, "No answer rows matched in uploaded result file.");
  }
  return results;
}

export function parseSingleStageAnswersFile(
  filename: string,
  content: Buffer,
  stage: "before" | "after",
): ParsedSingleStageAnswerRow[] {
  const text = content.toString("utf8");
  const stageAliases =
    stage === "before"
      ? [...BEFORE_ALIASES, ...SINGLE_ANSWER_ALIASES]
      : [...AFTER_ALIASES, ...SINGLE_ANSWER_ALIASES];
  const results: ParsedSingleStageAnswerRow[] = [];

  if (isJsonFile(filename, text)) {
    let objects: Record<string, unknown>[];
    try {
      objects = parseJsonObjects(text);
    } catch {
      throw new ApiHttpError(400, `Failed to parse ${stage}-modeling JSON file.`);
    }
    for (const obj of objects) {
      const questionId = pickRecordValue(obj, QUESTION_ID_ALIASES) || undefined;
      const question = pickRecordValue(obj, QUESTION_ALIASES) || undefined;
      const answer = pickRecordValue(obj, stageAliases);
      if (questionId || question) {
        results.push({ questionId, question, answer });
      }
    }
  } else {
    const rows = parseCsvRows(text);
    if (rows.length === 0) {
      throw new ApiHttpError(400, `Uploaded ${stage}-modeling CSV file is empty.`);
    }
    const headers = rows[0].map(normalizeHeader);
    const idIdx = headers.findIndex(h => QUESTION_ID_ALIASES.includes(h));
    const qIdx = headers.findIndex(h => QUESTION_ALIASES.includes(h));
    const ansIdx = headers.findIndex(h => stageAliases.includes(h));

    if ((idIdx >= 0 || qIdx >= 0) && ansIdx >= 0) {
      for (const row of rows.slice(1)) {
        const questionId = idIdx >= 0 ? (row[idIdx] ?? "").trim() || undefined : undefined;
        const question = qIdx >= 0 ? (row[qIdx] ?? "").trim() || undefined : undefined;
        const answer = (row[ansIdx] ?? "").trim();
        if (questionId || question) {
          results.push({ questionId, question, answer });
        }
      }
    } else if (rows[0].length >= 2) {
      for (const row of rows) {
        const key = (row[0] ?? "").trim();
        const answer = (row[1] ?? "").trim();
        if (key) {
          results.push({ questionId: key, question: key, answer });
        }
      }
    }
  }

  if (results.length === 0) {
    throw new ApiHttpError(
      400,
      `No valid rows found in ${stage}-modeling file. Include 'questionId' (or 'question') and 'answer'.`,
    );
  }
  return results;
}
