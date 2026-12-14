export interface CsvSourceInput {
  fileName: string;
  content: string;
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

export interface SynthesizedTurtleOutput {
  turtle: string;
  sourceCsvFiles: string[];
  classCount: number;
  objectPropertyCount: number;
  datatypePropertyCount: number;
}

interface ParsedCsvTable {
  filename: string;
  stem: string;
  classId: string;
  classLabel: string;
  headers: string[];
  rows: string[][];
  pkCol: string | null;
  pkIndex: number;
  pkValues: Set<string>;
}

function singularizeWord(word: string): string {
  const lower = word.toLowerCase();
  if (lower.length <= 3) return lower;
  if (lower.endsWith("ies")) return `${lower.slice(0, -3)}y`;
  if (
    lower.endsWith("s") &&
    !lower.endsWith("ss") &&
    !lower.endsWith("us") &&
    !lower.endsWith("is")
  ) {
    return lower.slice(0, -1);
  }
  return lower;
}

function toPascalCase(raw: string): string {
  const parts = raw
    .replace(/\.[^.]+$/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (parts.length === 0) return "Entity";
  const singularized = parts.map((p, idx) =>
    idx === parts.length - 1 ? singularizeWord(p) : p.toLowerCase(),
  );
  const out = singularized
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
    .join("");
  return /^\d/.test(out) ? `E${out}` : out;
}

function toHumanLabel(raw: string): string {
  const parts = raw
    .replace(/\.[^.]+$/, "")
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean);
  if (parts.length === 0) return "Entity";
  return parts
    .map((p, idx) => {
      const w = idx === parts.length - 1 ? singularizeWord(p) : p.toLowerCase();
      return w.charAt(0).toUpperCase() + w.slice(1);
    })
    .join(" ");
}

function toCamelProp(raw: string): string {
  const parts = raw
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((p) => p.toLowerCase());
  if (parts.length === 0) return "prop";
  const out =
    parts[0] +
    parts
      .slice(1)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join("");
  return /^\d/.test(out) ? `p_${out}` : out;
}

function escapeTurtleLiteral(raw: string): string {
  return raw.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

function inferXsdType(values: readonly string[]): string {
  const nonEmpty = values.map((v) => v.trim()).filter(Boolean);
  if (nonEmpty.length === 0) return "xsd:string";
  if (nonEmpty.every((v) => /^(true|false|yes|no)$/i.test(v))) {
    return "xsd:boolean";
  }
  if (nonEmpty.every((v) => /^\d{4}-\d{2}-\d{2}/.test(v))) {
    return "xsd:date";
  }
  if (nonEmpty.every((v) => /^-?\d+$/.test(v))) {
    return "xsd:integer";
  }
  if (nonEmpty.every((v) => /^-?\d+(\.\d+)?$/.test(v))) {
    return "xsd:decimal";
  }
  return "xsd:string";
}

function normalizeCol(col: string): string {
  return col
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

export function synthesizeOntologyFromCsvFiles(
  csvFiles: readonly CsvSourceInput[],
): SynthesizedTurtleOutput {
  const tables: ParsedCsvTable[] = [];
  const usedClassIds = new Set<string>();

  for (const f of csvFiles) {
    const parsedRows = parseCsvRows(f.content);
    if (parsedRows.length === 0) continue;
    const rawHeaders = parsedRows[0].map((h) => h.trim()).filter(Boolean);
    if (rawHeaders.length === 0) continue;
    const dataRows = parsedRows.slice(1);

    let classId = toPascalCase(f.fileName);
    let suffix = 2;
    while (usedClassIds.has(classId)) {
      classId = `${toPascalCase(f.fileName)}${suffix++}`;
    }
    usedClassIds.add(classId);

    const stem = singularizeWord(
      f.fileName
        .replace(/\.[^.]+$/, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_"),
    );

    const normHeaders = rawHeaders.map(normalizeCol);
    // Pick PK: exact `<stem>_id` > `id` > first `*_id` > first column if unique
    let pkIndex = normHeaders.findIndex(
      (h) => h === `${stem}_id` || h === `${stem}_code`,
    );
    if (pkIndex === -1) {
      pkIndex = normHeaders.findIndex((h) => h === "id");
    }
    if (pkIndex === -1) {
      pkIndex = normHeaders.findIndex(
        (h) => h.endsWith("_id") || h.endsWith("_code"),
      );
    }
    if (pkIndex === -1 && dataRows.length > 0) {
      const firstColVals = dataRows
        .map((r) => (r[0] ?? "").trim())
        .filter(Boolean);
      if (new Set(firstColVals).size === firstColVals.length) {
        pkIndex = 0;
      }
    }

    const pkCol = pkIndex >= 0 ? normHeaders[pkIndex] : null;
    const pkValues = new Set<string>();
    if (pkIndex >= 0) {
      for (const row of dataRows) {
        const val = (row[pkIndex] ?? "").trim();
        if (val) pkValues.add(val);
      }
    }

    tables.push({
      filename: f.fileName,
      stem,
      classId,
      classLabel: toHumanLabel(f.fileName),
      headers: rawHeaders,
      rows: dataRows,
      pkCol,
      pkIndex,
      pkValues,
    });
  }

  const lines: string[] = [
    "@prefix : <http://example.org/ontology#> .",
    "@prefix owl: <http://www.w3.org/2002/07/owl#> .",
    "@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .",
    "@prefix xsd: <http://www.w3.org/2001/XMLSchema#> .",
    "",
    "# Draft Ontology synthesized deterministically from CSV source tables",
    "",
  ];

  let datatypePropertyCount = 0;
  let objectPropertyCount = 0;
  const emittedProps = new Set<string>();

  for (const tbl of tables) {
    lines.push(
      `:${tbl.classId} a owl:Class ;`,
      `  rdfs:label "${escapeTurtleLiteral(tbl.classLabel)}" ;`,
      `  rdfs:comment "Modeled from ${escapeTurtleLiteral(tbl.filename)} (${tbl.rows.length} rows, ${tbl.headers.length} columns)" .`,
      "",
    );
  }

  // Emit cross-table ObjectProperties by matching FK columns to another table's PK
  const fkColsByTable = new Map<string, Set<number>>();
  for (const src of tables) {
    const fkCols = new Set<number>();
    fkColsByTable.set(src.classId, fkCols);

    src.headers.forEach((rawCol, colIdx) => {
      if (colIdx === src.pkIndex) return;
      const norm = normalizeCol(rawCol);
      const colVals = new Set(
        src.rows.map((r) => (r[colIdx] ?? "").trim()).filter(Boolean),
      );

      for (const target of tables) {
        if (target.classId === src.classId || !target.pkCol) continue;
        const nameMatch =
          norm === target.pkCol ||
          norm === `${target.stem}_id` ||
          norm === `${target.stem}_code`;
        let overlap = 0;
        if (colVals.size > 0 && target.pkValues.size > 0) {
          for (const v of colVals) {
            if (target.pkValues.has(v)) overlap += 1;
          }
        }
        const valueMatch =
          overlap > 0 && (nameMatch || (norm.endsWith("_id") && overlap >= Math.min(2, colVals.size)));

        if (nameMatch || valueMatch) {
          fkCols.add(colIdx);
          const propBase = `refersTo${target.classId}`;
          const propId = emittedProps.has(propBase)
            ? `${toCamelProp(src.classId)}To${target.classId}`
            : propBase;
          if (!emittedProps.has(propId)) {
            emittedProps.add(propId);
            objectPropertyCount += 1;
            lines.push(
              `:${propId} a owl:ObjectProperty ;`,
              `  rdfs:label "linked to ${escapeTurtleLiteral(target.classLabel)}" ;`,
              `  rdfs:domain :${src.classId} ;`,
              `  rdfs:range :${target.classId} ;`,
              `  rdfs:comment "Inferred foreign-key join via column '${escapeTurtleLiteral(rawCol)}'" .`,
              "",
            );
          }
          break;
        }
      }
    });
  }

  // Emit DatatypeProperties for non-FK columns
  for (const tbl of tables) {
    const fkCols = fkColsByTable.get(tbl.classId) ?? new Set<number>();
    tbl.headers.forEach((rawCol, colIdx) => {
      if (fkCols.has(colIdx)) return;
      const baseProp = toCamelProp(rawCol);
      const propId = emittedProps.has(baseProp)
        ? `${toCamelProp(tbl.classId)}_${baseProp}`
        : baseProp;
      emittedProps.add(propId);
      datatypePropertyCount += 1;

      const sampleVals = tbl.rows.map((r) => r[colIdx] ?? "");
      const xsdType = inferXsdType(sampleVals);
      lines.push(
        `:${propId} a owl:DatatypeProperty ;`,
        `  rdfs:label "${escapeTurtleLiteral(rawCol)}" ;`,
        `  rdfs:domain :${tbl.classId} ;`,
        `  rdfs:range ${xsdType} .`,
      );
    });
    lines.push("");
  }

  return {
    turtle: `${lines.join("\n").trim()}\n`,
    sourceCsvFiles: tables.map((t) => t.filename),
    classCount: tables.length,
    objectPropertyCount,
    datatypePropertyCount,
  };
}
