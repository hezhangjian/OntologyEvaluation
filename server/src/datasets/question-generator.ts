import {
  DatasetQaPairImportMode,
  type GeneratedQaPairCandidate,
  type GenerateDatasetQaPairsReq,
  type GenerateDatasetQaPairsResp,
} from '@ontology-evaluation/api/types';
import type { AppDatabase } from '../db/index.js';
import { analyzeOntologyContent } from '../ontology/analyzer.js';
import { getDataset } from './dataset-store.js';
import { loadDatasetDocumentsWithContent } from './document-store.js';
import { DatasetNotFoundError, DatasetValidationError } from './errors.js';
import {
  importDatasetQaPairsBatch,
  listAllDatasetQaPairs,
} from './qa-pair-store.js';

interface ParsedCsvTable {
  fileName: string;
  tableName: string;
  headers: string[];
  rows: Array<Record<string, string>>;
}

function splitCsvLines(rawText: string): string[][] {
  const text = rawText
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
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
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\n') {
      row.push(field.trim());
      field = '';
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function parseCsvTable(fileName: string, text: string): ParsedCsvTable | null {
  const matrix = splitCsvLines(text);
  if (matrix.length < 2) {
    return null;
  }
  const headers = matrix[0]!.map((h) => h.trim()).filter(Boolean);
  if (headers.length < 2) {
    return null;
  }

  const rows: Array<Record<string, string>> = [];
  for (let i = 1; i < matrix.length; i += 1) {
    const line = matrix[i]!;
    if (line.every((c) => !c.trim())) {
      continue;
    }
    const rec: Record<string, string> = {};
    headers.forEach((h, idx) => {
      rec[h] = (line[idx] ?? '').trim();
    });
    rows.push(rec);
  }
  if (rows.length === 0) {
    return null;
  }

  return {
    fileName,
    tableName: fileName.replace(/\.[^.]+$/, ''),
    headers,
    rows,
  };
}

function isLikelyIdColumn(col: string): boolean {
  const lower = col.toLowerCase();
  return lower === 'id' || lower.endsWith('_id') || lower.endsWith('id');
}

function isNumericColumn(
  col: string,
  rows: readonly Record<string, string>[],
): boolean {
  if (isLikelyIdColumn(col)) {
    return false;
  }
  let valid = 0;
  for (const r of rows) {
    const val = (r[col] ?? '').replace(/,/g, '').trim();
    if (!val) {
      continue;
    }
    if (/^-?\d+(?:\.\d+)?$/.test(val)) {
      valid += 1;
    } else {
      return false;
    }
  }
  return valid >= 2;
}

function normalizeQuestionKey(q: string): string {
  return q.trim().toLowerCase().replace(/\s+/g, ' ');
}

function generateFromCsvTables(
  tables: readonly ParsedCsvTable[],
): GeneratedQaPairCandidate[] {
  const out: GeneratedQaPairCandidate[] = [];

  for (let i = 0; i < tables.length; i += 1) {
    for (let j = i + 1; j < tables.length; j += 1) {
      const tA = tables[i]!;
      const tB = tables[j]!;
      const sharedKeys = tA.headers.filter(
        (h) => isLikelyIdColumn(h) && tB.headers.includes(h),
      );

      for (const joinKey of sharedKeys) {
        const aUnique =
          new Set(tA.rows.map((r) => r[joinKey])).size === tA.rows.length;
        const bUnique =
          new Set(tB.rows.map((r) => r[joinKey])).size === tB.rows.length;
        const parent =
          aUnique && !bUnique ? tA : bUnique && !aUnique ? tB : tA;
        const child = parent === tA ? tB : tA;

        const parentByKey = new Map<string, Record<string, string>>();
        for (const row of parent.rows) {
          if (row[joinKey]) {
            parentByKey.set(row[joinKey]!, row);
          }
        }

        const childPk =
          child.headers.find((h) => h !== joinKey && isLikelyIdColumn(h)) ??
          child.headers[0]!;
        const parentAttrs = parent.headers.filter((h) => h !== joinKey);

        for (const childRow of child.rows.slice(0, 3)) {
          const fkVal = childRow[joinKey];
          const childPkVal = childRow[childPk];
          const parentRow = fkVal ? parentByKey.get(fkVal) : undefined;
          if (!parentRow || !childPkVal) {
            continue;
          }

          const attr = parentAttrs[0];
          const secondAttr = parentAttrs[1];
          if (attr && parentRow[attr]) {
            out.push({
              question: `For ${child.tableName} record ${childPk}=${childPkVal}, what is the linked ${parent.tableName}'s ${attr}?`,
              answer: parentRow[attr],
              category: 'cross_table_join',
              difficulty: 'medium',
              tags: [
                'auto-generated',
                'join',
                child.tableName,
                parent.tableName,
              ],
              gradingRubric: `Must join ${child.fileName} (${childPk}=${childPkVal}, ${joinKey}=${fkVal}) with ${parent.fileName} to return '${parentRow[attr]}'.`,
              sourceDocument: `${child.fileName} + ${parent.fileName}`,
            });
          }
          if (secondAttr && parentRow[secondAttr]) {
            out.push({
              question: `Joining ${child.tableName} and ${parent.tableName}, what is the ${secondAttr} for ${childPk}=${childPkVal}?`,
              answer: parentRow[secondAttr],
              category: 'cross_table_join',
              difficulty: 'hard',
              tags: ['auto-generated', 'multi-hop', parent.tableName],
              gradingRubric: `Must resolve ${joinKey}=${fkVal} in ${parent.fileName} and extract ${secondAttr}='${parentRow[secondAttr]}'.`,
              sourceDocument: `${child.fileName} + ${parent.fileName}`,
            });
          }
        }
      }
    }
  }

  for (const table of tables) {
    const pkCol = table.headers.find(isLikelyIdColumn) ?? table.headers[0]!;
    const numericCols = table.headers.filter((h) =>
      isNumericColumn(h, table.rows),
    );
    const nonIdCols = table.headers.filter(
      (h) => h !== pkCol && !isLikelyIdColumn(h),
    );

    for (const numCol of numericCols.slice(0, 1)) {
      const total = table.rows.reduce(
        (sum, r) => sum + Number((r[numCol] ?? '0').replace(/,/g, '')),
        0,
      );
      if (Number.isFinite(total)) {
        out.push({
          question: `What is the total sum of ${numCol} across all records in ${table.tableName}?`,
          answer: String(Number(total.toFixed(2))),
          category: 'aggregation',
          difficulty: 'hard',
          tags: ['auto-generated', 'numeric', 'aggregation'],
          gradingRubric: `Exact numeric sum across all ${table.rows.length} rows of ${table.fileName} must equal ${Number(total.toFixed(2))}.`,
          sourceDocument: table.fileName,
        });
      }
    }

    if (nonIdCols.length > 0 && table.rows.length > 0) {
      const sampleRow = table.rows[0]!;
      const attr = nonIdCols[0]!;
      if (sampleRow[pkCol] && sampleRow[attr]) {
        out.push({
          question: `In ${table.tableName}, what is the ${attr} for ${pkCol}=${sampleRow[pkCol]}?`,
          answer: sampleRow[attr],
          category: 'entity_lookup',
          difficulty: 'easy',
          tags: ['auto-generated', 'lookup', table.tableName],
          gradingRubric: '',
          sourceDocument: table.fileName,
        });
      }
    }
  }

  return out;
}

function generateFromOntologyDoc(
  fileName: string,
  text: string,
): GeneratedQaPairCandidate[] {
  const out: GeneratedQaPairCandidate[] = [];
  let analysis;
  try {
    analysis = analyzeOntologyContent({ fileName, content: text });
  } catch {
    return out;
  }

  const nodeLabelMap = new Map<string, string>();
  for (const node of analysis.nodes ?? []) {
    if (node.id) {
      nodeLabelMap.set(node.id, node.label || node.id);
    }
  }

  for (const edge of analysis.edges ?? []) {
    if (!edge.source || !edge.target) {
      continue;
    }
    const srcLabel = nodeLabelMap.get(edge.source) ?? edge.source;
    const dstLabel = nodeLabelMap.get(edge.target) ?? edge.target;

    if (edge.kind === 'subClassOf') {
      out.push({
        question: `In ${fileName}, what is the parent superclass of '${srcLabel}'?`,
        answer: dstLabel,
        category: 'ontology_hierarchy',
        difficulty: 'medium',
        tags: ['auto-generated', 'ontology', 'subclass'],
        gradingRubric: `Must identify '${dstLabel}' (or '${edge.target}') as the direct rdfs:subClassOf parent of '${srcLabel}'.`,
        sourceDocument: fileName,
      });
    } else if (edge.kind === 'objectProperty' || edge.kind === 'foreignKey') {
      out.push({
        question: `According to ${fileName}, which entity/table does '${srcLabel}' reference via '${edge.label}'?`,
        answer: dstLabel,
        category: 'schema_relation',
        difficulty: 'medium',
        tags: ['auto-generated', 'ontology', 'relation'],
        gradingRubric: `Expected target class/table: '${dstLabel}'.`,
        sourceDocument: fileName,
      });
    } else if (edge.kind === 'relation') {
      out.push({
        question: `In ${fileName}, which entity is connected to '${srcLabel}' through the '${edge.label}' relation?`,
        answer: dstLabel,
        category: 'entity_relation',
        difficulty: 'easy',
        tags: ['auto-generated', 'instance-graph'],
        gradingRubric: '',
        sourceDocument: fileName,
      });
    }
  }

  return out;
}

export function generateDatasetQaPairs(
  db: AppDatabase,
  storageDir: string,
  datasetId: string,
  req?: GenerateDatasetQaPairsReq,
): GenerateDatasetQaPairsResp {
  const found = getDataset(db, datasetId);
  if (!found) {
    throw new DatasetNotFoundError();
  }

  const loadedDocs = loadDatasetDocumentsWithContent(db, storageDir, datasetId);
  if (loadedDocs.length === 0) {
    throw new DatasetValidationError(
      `Dataset '${found.name}' has no uploaded documents to generate QA pairs from.`,
    );
  }

  const maxCount = Math.max(
    1,
    Math.min(30, Math.round(Number(req?.maxCount) || 10)),
  );
  const dryRun = req?.dryRun !== false;

  const existingQaPairs = listAllDatasetQaPairs(db, datasetId);
  const existingKeys = new Set(
    existingQaPairs.map((qa) => normalizeQuestionKey(qa.question ?? '')),
  );

  const csvTables: ParsedCsvTable[] = [];
  const allCandidates: GeneratedQaPairCandidate[] = [];

  for (const { document, contentText } of loadedDocs) {
    const fileName = document.fileName ?? '';
    if (!contentText || !fileName) {
      continue;
    }
    const lower = fileName.toLowerCase();
    if (lower.endsWith('.csv') || lower.endsWith('.tsv')) {
      const parsed = parseCsvTable(fileName, contentText);
      if (parsed) {
        csvTables.push(parsed);
      }
    } else if (/\.(ttl|turtle|n3|nt|owl|rdf|xml|jsonld|json|sql|ddl)$/i.test(lower)) {
      allCandidates.push(...generateFromOntologyDoc(fileName, contentText));
    }
  }

  if (csvTables.length > 0) {
    allCandidates.unshift(...generateFromCsvTables(csvTables));
  }

  const seen = new Set<string>(existingKeys);
  const selected: GeneratedQaPairCandidate[] = [];
  for (const cand of allCandidates) {
    const key = normalizeQuestionKey(cand.question ?? '');
    if (!key || seen.has(key)) {
      continue;
    }
    seen.add(key);
    selected.push(cand);
    if (selected.length >= maxCount) {
      break;
    }
  }

  let savedCount = 0;
  if (!dryRun && selected.length > 0) {
    const imported = importDatasetQaPairsBatch(
      db,
      datasetId,
      selected.map((cand) => ({
        question: cand.question!,
        answer: cand.answer!,
        category: cand.category || undefined,
        difficulty: cand.difficulty,
        tags: cand.tags,
        gradingRubric: cand.gradingRubric || undefined,
      })),
      DatasetQaPairImportMode.append,
    );
    savedCount = imported.importedCount ?? selected.length;
  }

  return {
    datasetId,
    saved: !dryRun,
    savedCount,
    candidates: selected,
  };
}
