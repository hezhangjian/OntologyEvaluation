import type { OntologyGraphEdge } from "@ontology-evaluation/api/types";
import { analyzeOntologyContent } from "../../ontology/analyzer.js";
import { generateId } from "../../shared/errors.js";

export interface MockFileInput {
  id?: string;
  fileName?: string;
  filename?: string;
  mimeType?: string;
  contentText?: string | null;
  content?: string | null;
}

function parseCsvRows(rawText: string): string[][] {
  const text = rawText
    .replace(/^\uFEFF/, "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n");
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
      if (row.some((cell) => cell.length > 0)) {
        rows.push(row);
      }
      row = [];
    } else {
      field += ch;
    }
  }
  row.push(field.trim());
  if (row.some((cell) => cell.length > 0)) {
    rows.push(row);
  }
  return rows;
}

export interface MockQuestionInput {
  id?: string;
  question?: string;
}

export interface ModeledEntitySession {
  sessionId: string;
  modelingSummary: string;
  records: Array<Record<string, string>>;
  rawLines: string[];
  nodeLabels: Map<string, string>;
  graphEdges: OntologyGraphEdge[];
  createdAt: number;
}

const MAX_MOCK_ENTRIES = 200;
const MOCK_ENTRY_TTL_MS = 30 * 60 * 1000;

export const mockSessions = new Map<string, ModeledEntitySession>();

export function pruneMapByTtlAndCap<T extends { createdAt: number }>(
  map: Map<string, T>,
): void {
  const cutoff = Date.now() - MOCK_ENTRY_TTL_MS;
  for (const [key, val] of map.entries()) {
    if (val.createdAt < cutoff) {
      map.delete(key);
    }
  }
  while (map.size > MAX_MOCK_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Builds a lightweight in-memory structured model & ontology graph from uploaded
 * CSV/JSON/Turtle/OWL/JSON-LD/SQL files so teams can test HTTP modes out of the box.
 */
export function buildMockSession(
  files: readonly MockFileInput[],
): ModeledEntitySession {
  const sessionId = generateId("sess");
  const tables: Array<{
    name: string;
    headers: string[];
    rows: Array<Record<string, string>>;
  }> = [];
  const rawLines: string[] = [];
  const nodeLabels = new Map<string, string>();
  const graphEdges: OntologyGraphEdge[] = [];

  for (const file of files) {
    const text = (file.contentText ?? file.content ?? "").trim();
    if (!text) continue;
    const fname = file.fileName ?? file.filename ?? "source";
    const lowerFname = fname.toLowerCase();

    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed) rawLines.push(trimmed);
    }

    if (/\.(ttl|turtle|owl|rdf|xml|jsonld|sql|ddl)$/i.test(lowerFname)) {
      try {
        const analysis = analyzeOntologyContent({ fileName: fname, content: text });
        for (const n of analysis.nodes ?? []) {
          if (n.id) nodeLabels.set(n.id, n.label || n.id);
        }
        for (const e of analysis.edges ?? []) {
          graphEdges.push(e);
        }
      } catch {
        // Ignore unparsable ontology files in mock session
      }
    }

    if (
      lowerFname.endsWith(".csv") ||
      (file.mimeType ?? "").toLowerCase().includes("csv")
    ) {
      const rows = parseCsvRows(text);
      if (rows.length >= 2) {
        const headers = rows[0];
        const objRows = rows.slice(1).map((r) => {
          const obj: Record<string, string> = {};
          headers.forEach((h, i) => {
            if (h) obj[h] = r[i] ?? "";
          });
          return obj;
        });
        tables.push({ name: fname, headers, rows: objRows });
      }
    } else if (lowerFname.endsWith(".json")) {
      try {
        const parsed = JSON.parse(text) as unknown;
        if (Array.isArray(parsed)) {
          const objRows: Array<Record<string, string>> = [];
          const headerSet = new Set<string>();
          for (const item of parsed) {
            if (item && typeof item === "object" && !Array.isArray(item)) {
              const rec: Record<string, string> = {};
              for (const [k, v] of Object.entries(item as Record<string, unknown>)) {
                headerSet.add(k);
                rec[k] = v === null || v === undefined ? "" : String(v);
              }
              objRows.push(rec);
            }
          }
          if (objRows.length > 0) {
            tables.push({ name: fname, headers: [...headerSet], rows: objRows });
          }
        }
      } catch {
        // Keep rawLines fallback
      }
    }
  }

  // Perform natural foreign-key join across parsed tables sharing a common ID column
  let joinedRecords: Array<Record<string, string>> = [];
  for (const table of tables) {
    if (joinedRecords.length === 0) {
      joinedRecords = [...table.rows];
      continue;
    }
    const existingKeys = new Set(Object.keys(joinedRecords[0] ?? {}));
    const sharedKey = table.headers.find(
      (h) => existingKeys.has(h) && /(id|_id|code|编号|编码)$/i.test(h),
    );
    if (sharedKey) {
      const lookup = new Map<string, Record<string, string>>();
      for (const r of table.rows) {
        if (r[sharedKey]) lookup.set(r[sharedKey], r);
      }
      joinedRecords = joinedRecords.map((rec) => {
        const match = rec[sharedKey] ? lookup.get(rec[sharedKey]) : undefined;
        return match ? { ...match, ...rec } : rec;
      });
      for (const r of table.rows) {
        if (!joinedRecords.some((jr) => jr[sharedKey] === r[sharedKey])) {
          joinedRecords.push(r);
        }
      }
    } else {
      joinedRecords.push(...table.rows);
    }
  }

  // Also parse "Key: Value" / "Key：Value" lines from Markdown/TXT documents into attributes
  for (const line of rawLines) {
    const kv = line.match(/^[-*#\s]*([^:：]{2,30})[:：]\s*(.+)$/);
    if (kv) {
      joinedRecords.push({ [kv[1].trim()]: kv[2].trim() });
    }
  }

  const attrSet = new Set<string>();
  for (const rec of joinedRecords) {
    for (const k of Object.keys(rec)) attrSet.add(k);
  }

  const modelingSummary =
    tables.length > 0
      ? `Built ontology model from ${files.length} source file(s): ${tables.length} entity class(es), ${attrSet.size} attribute(s), ${joinedRecords.length} linked instance(s).`
      : `Built document concept index from ${files.length} source file(s) (${rawLines.length} text segments).`;

  const session: ModeledEntitySession = {
    sessionId,
    modelingSummary,
    records: joinedRecords,
    rawLines,
    nodeLabels,
    graphEdges,
    createdAt: Date.now(),
  };
  mockSessions.set(sessionId, session);
  pruneMapByTtlAndCap(mockSessions);
  return session;
}

export function answerBeforeModeling(
  rawLines: readonly string[],
  question: string,
): string {
  // Simulates naive pre-modeling retrieval: single-line substring grep without cross-table join
  if (rawLines.length === 0) {
    return "No source data available.";
  }
  const tokens =
    question
      .toLowerCase()
      .match(/[a-z0-9_]{2,}|[\u4e00-\u9fff]{2}/g) ?? [];
  let bestLine = "";
  let bestHits = 0;
  for (const line of rawLines) {
    const lower = line.toLowerCase();
    let hits = 0;
    for (const tok of tokens) {
      if (lower.includes(tok)) hits += 1;
    }
    if (hits > bestHits) {
      bestHits = hits;
      bestLine = line;
    }
  }
  if (bestHits <= 1 || bestLine.includes(",")) {
    return "Unable to resolve cross-field answer from unmodeled raw files.";
  }
  return bestLine.slice(0, 120);
}

function answerFromOntologyGraph(
  session: ModeledEntitySession,
  qLower: string,
): string | null {
  if (session.graphEdges.length === 0) return null;

  const labelFor = (id?: string) => (id ? session.nodeLabels.get(id) ?? id : "");
  const mentionsNode = (id?: string) => {
    if (!id) return false;
    const lbl = labelFor(id).toLowerCase();
    return (
      (lbl.length >= 3 && qLower.includes(lbl)) ||
      (id.length >= 3 && qLower.includes(id.toLowerCase()))
    );
  };

  // 1. Hierarchy (parent / superclass / broader) queries
  if (/(parent|superclass|broader|subclass|继承|父类|上位)/i.test(qLower)) {
    const subEdges = session.graphEdges.filter((e) => e.kind === "subClassOf");
    const matchedParents = new Set<string>();
    for (const e of subEdges) {
      if (mentionsNode(e.source) && e.target) {
        matchedParents.add(labelFor(e.target));
      }
    }
    if (matchedParents.size > 0) {
      return [...matchedParents].join(", ");
    }
  }

  // 2. Shared relation / reference / foreign-key queries
  if (/(related|reference|foreign|link|connect|关联|外键|引用)/i.test(qLower)) {
    const relEdges = session.graphEdges.filter(
      (e) =>
        e.kind === "objectProperty" ||
        e.kind === "foreignKey" ||
        e.kind === "relation",
    );
    const hitLinks: string[] = [];
    const targetCounts = new Map<string, number>();
    for (const e of relEdges) {
      if (mentionsNode(e.source) && e.target) {
        const tgt = labelFor(e.target);
        targetCounts.set(tgt, (targetCounts.get(tgt) ?? 0) + 1);
        hitLinks.push(`${labelFor(e.source)} references ${tgt}`);
      } else if (mentionsNode(e.target) && e.source) {
        const src = labelFor(e.source);
        targetCounts.set(src, (targetCounts.get(src) ?? 0) + 1);
      }
    }
    if (/both|shared|共同/i.test(qLower) && targetCounts.size > 0) {
      const top = [...targetCounts.entries()].sort((a, b) => b[1] - a[1])[0];
      if (top) return top[0];
    }
    if (hitLinks.length > 0) {
      return [...new Set(hitLinks)].join("; ");
    }
  }

  return null;
}

export function answerAfterModeling(
  session: ModeledEntitySession,
  question: string,
): string {
  const qLower = question.toLowerCase();

  // First try ontology hierarchy & relation graph reasoning
  const graphAnswer = answerFromOntologyGraph(session, qLower);
  if (graphAnswer) {
    return graphAnswer;
  }

  // Next try numeric sum/total aggregation over matching CSV records
  if (/(total|sum|合计|总计|总数)/i.test(qLower) && session.records.length > 0) {
    const sampleKeys = Object.keys(session.records[0] ?? {});
    const targetNumCol = sampleKeys.find(
      (k) => k.length >= 3 && qLower.includes(k.toLowerCase()),
    );
    if (targetNumCol) {
      const matchingRows = session.records.filter((rec) =>
        Object.entries(rec).some(
          ([k, v]) =>
            k !== targetNumCol &&
            v.trim().length >= 3 &&
            qLower.includes(v.trim().toLowerCase()),
        ),
      );
      const rowsToSum = matchingRows.length > 0 ? matchingRows : session.records;
      const nums = rowsToSum
        .map((r) => Number((r[targetNumCol] ?? "").replace(/,/g, "")))
        .filter((n) => Number.isFinite(n));
      if (nums.length > 0) {
        const sum = nums.reduce((a, b) => a + b, 0);
        return String(Number(sum.toFixed(2)));
      }
    }
  }

  // Match structured records whose attribute values appear in the question
  let bestRecord: Record<string, string> | null = null;
  let bestScore = 0;
  for (const rec of session.records) {
    let score = 0;
    for (const val of Object.values(rec)) {
      const cleanVal = val.trim().toLowerCase();
      if (cleanVal.length >= 2 && qLower.includes(cleanVal)) {
        score += cleanVal.length;
      }
    }
    if (score > bestScore) {
      bestScore = score;
      bestRecord = rec;
    }
  }

  if (bestRecord) {
    // Check if a specific attribute name is mentioned in the question
    for (const [key, val] of Object.entries(bestRecord)) {
      const cleanKey = key.trim().toLowerCase();
      if (
        cleanKey.length >= 2 &&
        qLower.includes(cleanKey) &&
        val.trim() &&
        !qLower.includes(val.trim().toLowerCase())
      ) {
        return val.trim();
      }
    }
    // Otherwise return non-matching attributes of the matched entity
    const remaining = Object.entries(bestRecord)
      .filter(([, v]) => v.trim() && !qLower.includes(v.trim().toLowerCase()))
      .map(([k, v]) => `${k}: ${v}`);
    if (remaining.length > 0) {
      return remaining.join("; ");
    }
  }

  // Fallback to best raw line
  return answerBeforeModeling(session.rawLines, question);
}

function toPascalCase(raw: string): string {
  const parts = raw
    .replace(/\.[^.]+$/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (parts.length === 0) return "Entity";
  return parts
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join("");
}

export function synthesizeMockTurtle(files: readonly MockFileInput[]): {
  ontologyText: string;
  ontologyFilename: string;
} {
  // Reuse an uploaded Turtle ontology if present
  const existingTtl = files.find(
    (f) =>
      (f.fileName ?? f.filename)?.toLowerCase().endsWith(".ttl") &&
      (f.contentText ?? f.content)?.trim(),
  );
  if (existingTtl && (existingTtl.contentText ?? existingTtl.content)) {
    return {
      ontologyText: (existingTtl.contentText ?? existingTtl.content)!,
      ontologyFilename:
        existingTtl.fileName || existingTtl.filename || "generated-ontology.ttl",
    };
  }

  const lines: string[] = [
    "@prefix : <http://example.org/generated#> .",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "",
    ":DomainEntity a owl:Class ;",
    '  rdfs:label "Domain Entity" ;',
    '  rdfs:comment "Auto-lifted root class synthesized from source files." .',
  ];

  const csvSchemas: Array<{
    className: string;
    label: string;
    headers: string[];
  }> = [];

  for (const f of files) {
    const fname = f.fileName || f.filename || "source";
    const text = f.contentText || f.content || "";
    if (fname.toLowerCase().endsWith(".csv") && text.trim()) {
      const firstLine = text.split(/\r?\n/)[0] ?? "";
      const headers = firstLine
        .split(",")
        .map((h) => h.trim().replace(/^"|"$/g, ""))
        .filter(Boolean);
      const className = toPascalCase(fname);
      csvSchemas.push({ className, label: className, headers });
      lines.push(
        "",
        `:${className} a owl:Class ;`,
        `  rdfs:subClassOf :DomainEntity ;`,
        `  rdfs:label "${className}" ;`,
        `  rdfs:comment "Ontology class lifted from ${fname} (${headers.join(", ")})." .`,
      );
    }
  }

  // Infer object properties from shared *_id columns across lifted CSV tables
  for (let i = 0; i < csvSchemas.length; i += 1) {
    for (let j = i + 1; j < csvSchemas.length; j += 1) {
      const a = csvSchemas[i];
      const b = csvSchemas[j];
      const shared = a.headers.filter(
        (h) => h.toLowerCase().endsWith("_id") && b.headers.includes(h),
      );
      for (const col of shared) {
        const propName = `linkedBy${toPascalCase(col)}`;
        lines.push(
          "",
          `:${propName} a owl:ObjectProperty ;`,
          `  rdfs:label "${col}" ;`,
          `  rdfs:domain :${b.className} ;`,
          `  rdfs:range :${a.className} .`,
        );
      }
    }
  }

  return {
    ontologyText: lines.join("\n"),
    ontologyFilename: "generated-ontology.ttl",
  };
}
