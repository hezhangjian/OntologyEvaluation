import type { GraphBuilder } from "./graph-builder.js";

function stripSqlTableName(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[`"[\]]/g, "")
    .split(".")
    .pop();
  return (cleaned || raw).trim();
}

export function parseSqlDdl(content: string, builder: GraphBuilder): void {
  const tableRegex =
    /(?:--\s*([^\n]+)\n)?\s*CREATE\s+(?:TEMP(?:ORARY)?\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([`"\w.[\]]+)\s*\(([\s\S]*?)\)\s*;/gi;

  for (const match of content.matchAll(tableRegex)) {
    const leadingComment = match[1]?.trim() ?? "";
    const tableName = stripSqlTableName(match[2]);
    const body = match[3] || "";
    const tableNode = builder.ensureNode(tableName, "table", tableName);
    if (leadingComment) {
      tableNode.description = leadingComment.slice(0, 300);
    }
    builder.axiomCount += 1;

    const lines = body
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith("--"));

    for (const line of lines) {
      const fkMatch = line.match(
        /FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\w.[\]]+)/i,
      );
      if (fkMatch) {
        const colName = fkMatch[1].replace(/[`"[\]\s]/g, "");
        const refTable = stripSqlTableName(fkMatch[2]);
        builder.ensureNode(refTable, "table", refTable);
        builder.ensureProperty(`${tableName}.${colName}`, "object");
        builder.addEdge(tableName, refTable, colName || "FK", "foreignKey");
        builder.axiomCount += 1;
        continue;
      }

      if (
        /^(?:PRIMARY\s+KEY|UNIQUE|CHECK|CONSTRAINT|INDEX|KEY)\b/i.test(line)
      ) {
        const inlineConstraintFk = line.match(
          /FOREIGN\s+KEY\s*\(([^)]+)\)\s*REFERENCES\s+([`"\w.[\]]+)/i,
        );
        if (inlineConstraintFk) {
          const colName = inlineConstraintFk[1].replace(/[`"[\]\s]/g, "");
          const refTable = stripSqlTableName(inlineConstraintFk[2]);
          builder.ensureNode(refTable, "table", refTable);
          builder.addEdge(tableName, refTable, colName || "FK", "foreignKey");
          builder.axiomCount += 1;
        }
        continue;
      }

      const colMatch = line.match(/^([`"\w[\]]+)\s+([A-Za-z]+)/);
      if (colMatch) {
        const colName = colMatch[1].replace(/[`"[\]]/g, "");
        tableNode.propertyCount += 1;
        builder.ensureProperty(`${tableName}.${colName}`, "datatype");
        builder.axiomCount += 1;

        const inlineRef = line.match(/\bREFERENCES\s+([`"\w.[\]]+)/i);
        if (inlineRef) {
          const refTable = stripSqlTableName(inlineRef[1]);
          builder.ensureNode(refTable, "table", refTable);
          builder.addEdge(tableName, refTable, colName, "foreignKey");
        }
      }
    }
  }
}
