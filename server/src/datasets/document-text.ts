import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import { inflateRawSync } from 'node:zlib';
import {
  defaultDataSourceInspector,
  type DataSourceInspector,
} from '../data-sources/data-source-inspector.js';
import { getStoredDataSource } from '../data-sources/data-source-store.js';
import type { AppDatabase } from '../db/index.js';
import { getDataset } from './dataset-store.js';
import { listAllDatasetDocuments } from './document-store.js';
import {
  isTextDocumentBuffer,
  readDocumentBuffer,
  resolveDocumentFilePath,
} from './storage.js';
import { listDatasetTables } from './table-store.js';

const execFileAsync = promisify(execFile);

const PYTHON_PDF_EXTRACT_SCRIPT = `
import json, sys

pdf_path = sys.argv[1]
pages = []

try:
    import fitz
    doc = fitz.open(pdf_path)
    for idx, page in enumerate(doc):
        txt = (page.get_text("text") or "").strip()
        if txt:
            pages.append(f"[Page {idx + 1}]\\n{txt}")
    print(json.dumps({"pageCount": len(doc), "text": "\\n\\n".join(pages)}, ensure_ascii=False))
    sys.exit(0)
except ImportError:
    pass

try:
    import pypdf
    reader = pypdf.PdfReader(pdf_path)
    for idx, page in enumerate(reader.pages):
        txt = (page.extract_text() or "").strip()
        if txt:
            pages.append(f"[Page {idx + 1}]\\n{txt}")
    print(json.dumps({"pageCount": len(reader.pages), "text": "\\n\\n".join(pages)}, ensure_ascii=False))
    sys.exit(0)
except ImportError:
    pass

import PyPDF2
reader = PyPDF2.PdfReader(pdf_path)
for idx, page in enumerate(reader.pages):
    txt = (page.extract_text() or "").strip()
    if txt:
        pages.append(f"[Page {idx + 1}]\\n{txt}")
print(json.dumps({"pageCount": len(reader.pages), "text": "\\n\\n".join(pages)}, ensure_ascii=False))
`.trim();

export interface ExtractedDocumentText {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  pageCount?: number;
  text: string;
}

export interface ExtractedTableSchema {
  dataSourceName: string;
  dataSourceType: string;
  schemaName: string;
  tableName: string;
  columns: Array<{
    name: string;
    dataType: string;
    nullable: boolean;
  }>;
}

export interface DatasetModelingInputs {
  datasetId: string;
  datasetName: string;
  datasetDescription: string;
  documents: ExtractedDocumentText[];
  tables: ExtractedTableSchema[];
}

function resolvePythonCandidates(): string[] {
  const candidates: string[] = [];
  const configured = process.env.OE_PYTHON_BIN?.trim();
  if (configured) {
    candidates.push(configured);
  }
  const pyenvDefault = '/Users/akka/dev/pyenv/bin/python3';
  if (existsSync(pyenvDefault)) {
    candidates.push(pyenvDefault);
  }
  candidates.push('python3');
  return [...new Set(candidates)];
}

async function extractPdfTextFromFile(
  filePath: string,
): Promise<{ pageCount?: number; text: string }> {
  let lastError: unknown;
  for (const pythonBin of resolvePythonCandidates()) {
    try {
      const { stdout } = await execFileAsync(
        pythonBin,
        ['-c', PYTHON_PDF_EXTRACT_SCRIPT, filePath],
        {
          timeout: 30_000,
          maxBuffer: 16 * 1024 * 1024,
        },
      );
      const parsed = JSON.parse(stdout.trim()) as {
        pageCount?: number;
        text?: string;
      };
      return {
        pageCount: parsed.pageCount,
        text: (parsed.text ?? '').trim(),
      };
    } catch (err) {
      lastError = err;
    }
  }
  throw new Error(
    `Failed to extract text from PDF document: ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
  );
}

function decodeXmlEntities(raw: string): string {
  return raw
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

function extractZipEntryBuffer(zip: Buffer, targetName: string): Buffer | null {
  // Locate End of Central Directory (EOCD) signature 0x06054b50.
  const minOffset = Math.max(0, zip.length - 65_557);
  let eocdOffset = -1;
  for (let i = zip.length - 22; i >= minOffset; i -= 1) {
    if (zip.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) {
    return null;
  }

  const totalEntries = zip.readUInt16LE(eocdOffset + 10);
  let cdOffset = zip.readUInt32LE(eocdOffset + 16);

  for (let idx = 0; idx < totalEntries; idx += 1) {
    if (
      cdOffset + 46 > zip.length ||
      zip.readUInt32LE(cdOffset) !== 0x02014b50
    ) {
      break;
    }
    const compressionMethod = zip.readUInt16LE(cdOffset + 10);
    const compressedSize = zip.readUInt32LE(cdOffset + 20);
    const fileNameLength = zip.readUInt16LE(cdOffset + 28);
    const extraLength = zip.readUInt16LE(cdOffset + 30);
    const commentLength = zip.readUInt16LE(cdOffset + 32);
    const localHeaderOffset = zip.readUInt32LE(cdOffset + 42);
    const entryName = zip
      .subarray(cdOffset + 46, cdOffset + 46 + fileNameLength)
      .toString('utf8');

    cdOffset += 46 + fileNameLength + extraLength + commentLength;

    if (entryName !== targetName) {
      continue;
    }
    if (
      localHeaderOffset + 30 > zip.length ||
      zip.readUInt32LE(localHeaderOffset) !== 0x04034b50
    ) {
      return null;
    }
    const localNameLen = zip.readUInt16LE(localHeaderOffset + 26);
    const localExtraLen = zip.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const compressed = zip.subarray(dataStart, dataStart + compressedSize);

    if (compressionMethod === 0) {
      return compressed;
    }
    if (compressionMethod === 8) {
      return inflateRawSync(compressed);
    }
    return null;
  }

  return null;
}

function extractDocxTextFromBuffer(buffer: Buffer): string {
  const xmlBuf = extractZipEntryBuffer(buffer, 'word/document.xml');
  if (!xmlBuf) {
    throw new Error('Invalid .docx archive: missing word/document.xml.');
  }
  const xml = xmlBuf.toString('utf8');
  const paragraphs = xml.split(/<\/w:p>/i);
  const lines: string[] = [];
  for (const paragraph of paragraphs) {
    const matches = paragraph.matchAll(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>/gi);
    let line = '';
    for (const m of matches) {
      line += decodeXmlEntities(m[1] ?? '');
    }
    const cleaned = line.trim();
    if (cleaned) {
      lines.push(cleaned);
    }
  }
  return lines.join('\n');
}

export async function extractDatasetModelingInputs(params: {
  db: AppDatabase;
  storageDir: string;
  datasetId: string;
  inspector?: DataSourceInspector;
}): Promise<DatasetModelingInputs> {
  const { db, storageDir, datasetId } = params;
  const inspector = params.inspector ?? defaultDataSourceInspector;

  const ds = getDataset(db, datasetId);
  if (!ds) {
    throw new Error(`Dataset '${datasetId}' was not found.`);
  }

  const storedDocs = listAllDatasetDocuments(db, datasetId);
  const documents: ExtractedDocumentText[] = [];

  for (const doc of storedDocs) {
    if (!doc.id) {
      continue;
    }
    const fileName = doc.fileName ?? doc.id;
    const mimeType = doc.mimeType ?? 'application/octet-stream';
    const ext = path.extname(fileName).toLowerCase();
    const filePath = resolveDocumentFilePath(storageDir, datasetId, doc.id);
    const buffer = readDocumentBuffer(storageDir, datasetId, doc.id);
    if (!buffer) {
      continue;
    }

    if (ext === '.pdf' || mimeType.toLowerCase() === 'application/pdf') {
      const pdf = await extractPdfTextFromFile(filePath);
      if (pdf.text) {
        documents.push({
          id: doc.id,
          fileName,
          mimeType,
          sizeBytes: doc.sizeBytes ?? buffer.byteLength,
          pageCount: pdf.pageCount,
          text: pdf.text,
        });
      }
      continue;
    }

    if (
      ext === '.docx' ||
      mimeType.toLowerCase() ===
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      const text = extractDocxTextFromBuffer(buffer);
      if (text) {
        documents.push({
          id: doc.id,
          fileName,
          mimeType,
          sizeBytes: doc.sizeBytes ?? buffer.byteLength,
          text,
        });
      }
      continue;
    }

    if (isTextDocumentBuffer(fileName, mimeType, buffer)) {
      const text = buffer.toString('utf8').trim();
      if (text) {
        documents.push({
          id: doc.id,
          fileName,
          mimeType,
          sizeBytes: doc.sizeBytes ?? buffer.byteLength,
          text,
        });
      }
    }
  }

  const tablePage = listDatasetTables(db, datasetId, 200, 0);
  const boundTables = tablePage?.items ?? [];
  const tables: ExtractedTableSchema[] = [];

  if (boundTables.length > 0) {
    const byDataSourceId = new Map<string, typeof boundTables>();
    for (const item of boundTables) {
      if (!item.dataSourceId) {
        continue;
      }
      const list = byDataSourceId.get(item.dataSourceId) ?? [];
      list.push(item);
      byDataSourceId.set(item.dataSourceId, list);
    }

    for (const [dataSourceId, requestedTables] of byDataSourceId) {
      const storedSource = getStoredDataSource(db, dataSourceId);
      if (!storedSource) {
        continue;
      }
      try {
        const discovered = await inspector.listTables({
          type: storedSource.type,
          config: storedSource.config,
        } as Parameters<DataSourceInspector['listTables']>[0]);
        const discoveredMap = new Map(
          discovered.map((t) => [`${t.schemaName}\0${t.tableName}`, t]),
        );

        for (const reqTable of requestedTables) {
          const key = `${reqTable.schemaName ?? ''}\0${reqTable.tableName ?? ''}`;
          const meta = discoveredMap.get(key);
          tables.push({
            dataSourceName: storedSource.name,
            dataSourceType: storedSource.type,
            schemaName: reqTable.schemaName ?? '',
            tableName: reqTable.tableName ?? '',
            columns: (meta?.columns ?? []).map((col) => ({
              name: col.name ?? '',
              dataType: col.dataType ?? 'unknown',
              nullable: Boolean(col.nullable),
            })),
          });
        }
      } catch {
        for (const reqTable of requestedTables) {
          tables.push({
            dataSourceName: storedSource.name,
            dataSourceType: storedSource.type,
            schemaName: reqTable.schemaName ?? '',
            tableName: reqTable.tableName ?? '',
            columns: [],
          });
        }
      }
    }
  }

  return {
    datasetId,
    datasetName: ds.name ?? datasetId,
    datasetDescription: ds.description ?? '',
    documents,
    tables,
  };
}

export function formatDatasetModelingContext(
  inputs: DatasetModelingInputs,
  maxTotalChars = 120_000,
): string {
  const sections: string[] = [
    `# Dataset: ${inputs.datasetName}`,
    ...(inputs.datasetDescription
      ? [`Description: ${inputs.datasetDescription}`]
      : []),
  ];

  if (inputs.tables.length > 0) {
    const tableLines: string[] = ['## Relational Table Schemas'];
    for (const tbl of inputs.tables) {
      const qualified = tbl.schemaName
        ? `${tbl.schemaName}.${tbl.tableName}`
        : tbl.tableName;
      tableLines.push(
        `### Table ${qualified} (${tbl.dataSourceType}: ${tbl.dataSourceName})`,
      );
      if (tbl.columns.length === 0) {
        tableLines.push('(column metadata unavailable)');
      } else {
        for (const col of tbl.columns) {
          tableLines.push(
            `- ${col.name}: ${col.dataType}${col.nullable ? ' NULL' : ' NOT NULL'}`,
          );
        }
      }
    }
    sections.push(tableLines.join('\n'));
  }

  if (inputs.documents.length > 0) {
    const perDocBudget = Math.max(
      4_000,
      Math.floor(maxTotalChars / Math.max(1, inputs.documents.length)),
    );
    const docLines: string[] = ['## Reference Documents'];
    for (const doc of inputs.documents) {
      const pageTag = doc.pageCount ? `, ${doc.pageCount} pages` : '';
      docLines.push(`### Document: ${doc.fileName} (${doc.mimeType}${pageTag})`);
      if (doc.text.length <= perDocBudget) {
        docLines.push(doc.text);
      } else {
        docLines.push(
          `${doc.text.slice(0, perDocBudget)}\n...[truncated at ${perDocBudget} chars of ${doc.text.length}]`,
        );
      }
    }
    sections.push(docLines.join('\n\n'));
  }

  return sections.join('\n\n');
}
