import { applyTriple, type GraphBuilder } from "./graph-builder.js";

function stripTurtleComments(input: string): string {
  let out = "";
  let inQuote: string | null = null;
  let inIri = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuote) {
      out += ch;
      if (ch === "\\" && next !== undefined) {
        out += next;
        i += 1;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (inIri) {
      out += ch;
      if (ch === ">") inIri = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      out += ch;
      continue;
    }
    if (ch === "<") {
      inIri = true;
      out += ch;
      continue;
    }
    if (ch === "#") {
      while (i < input.length && input[i] !== "\n") {
        i += 1;
      }
      out += "\n";
      continue;
    }
    out += ch;
  }
  return out;
}

function splitOutsideDelimiters(input: string, delimiter: string): string[] {
  const parts: string[] = [];
  let cur = "";
  let inQuote: string | null = null;
  let inIri = false;
  let bracketDepth = 0;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    const next = input[i + 1];
    if (inQuote) {
      cur += ch;
      if (ch === "\\" && next !== undefined) {
        cur += next;
        i += 1;
      } else if (ch === inQuote) {
        inQuote = null;
      }
      continue;
    }
    if (inIri) {
      cur += ch;
      if (ch === ">") inIri = false;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      cur += ch;
      continue;
    }
    if (ch === "<") {
      inIri = true;
      cur += ch;
      continue;
    }
    if (ch === "[" || ch === "(") {
      bracketDepth += 1;
      cur += ch;
      continue;
    }
    if (ch === "]" || ch === ")") {
      bracketDepth = Math.max(0, bracketDepth - 1);
      cur += ch;
      continue;
    }
    if (ch === delimiter && bracketDepth === 0) {
      // Avoid splitting decimal numbers like 1.5 when splitting on "."
      if (
        delimiter === "." &&
        i > 0 &&
        /\d/.test(input[i - 1]) &&
        next !== undefined &&
        /\d/.test(next)
      ) {
        cur += ch;
        continue;
      }
      const trimmed = cur.trim();
      if (trimmed) parts.push(trimmed);
      cur = "";
      continue;
    }
    cur += ch;
  }
  const tail = cur.trim();
  if (tail) parts.push(tail);
  return parts;
}

function tokenizeFirstTerm(str: string): [string, string] {
  const trimmed = str.trim();
  if (!trimmed) return ["", ""];
  if (trimmed.startsWith("<")) {
    const end = trimmed.indexOf(">");
    if (end !== -1) {
      return [trimmed.slice(0, end + 1), trimmed.slice(end + 1).trim()];
    }
  }
  const match = trimmed.match(/^(\S+)([\s\S]*)$/);
  if (!match) return [trimmed, ""];
  return [match[1], match[2].trim()];
}

export function parseTurtle(content: string, builder: GraphBuilder): void {
  const stripped = stripTurtleComments(content);
  const statements = splitOutsideDelimiters(stripped, ".");

  for (const rawStmt of statements) {
    const stmt = rawStmt.trim();
    if (!stmt) continue;
    if (/^(?:@prefix|@base|PREFIX\b|BASE\b)/i.test(stmt)) {
      continue;
    }
    const [subject, rest] = tokenizeFirstTerm(stmt);
    if (!subject || !rest || subject.startsWith("[")) continue;

    const poSegments = splitOutsideDelimiters(rest, ";");
    for (const po of poSegments) {
      const [predicate, objListStr] = tokenizeFirstTerm(po);
      if (!predicate || !objListStr) continue;
      const objects = splitOutsideDelimiters(objListStr, ",");
      for (const objRaw of objects) {
        const obj = objRaw.trim();
        if (!obj || obj.startsWith("[") || obj.startsWith("(")) continue;
        builder.axiomCount += 1;
        applyTriple(subject, predicate, obj, builder);
      }
    }
  }
}
