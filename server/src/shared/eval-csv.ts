/** UTF-8 templates shared by the editor and API. Preserve physical line numbers. */
export const questionHeader = ["问题编号", "问题", "标准答案"];
export const answerHeader = ["问题编号", "问题", "实际答案"];

export function toCsv(rows: string[][]) {
  return "\uFEFF" + rows.map(row => row.map(s => /[",\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s).join(",")).join("\r\n");
}

export class CsvError extends Error {}
export function csvRows(input: unknown, header: string[]) {
  if (typeof input !== "string" || input.length > 900_000) throw new CsvError("CSV 为空或过大（最多 90 万字符）");
  const text = input.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const rows: { line: number; cells: string[] }[] = [];
  let cells: string[] = [], field = "", quoted = false, closed = false, line = 1, start = 1;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === undefined) throw new CsvError(`第 ${start} 行：引号未闭合`);
      if (ch === '"') {
        if (text[i+1] === '"') { field += '"'; i++; } else { quoted = false; closed = true; }
      } else { field += ch; if (ch === "\n") line++; }
    } else if (ch === "," || ch === "\n" || ch === undefined) {
      cells.push(field); field = ""; closed = false;
      if (ch !== ",") {
        if (cells.length !== 1 || cells[0].trim()) rows.push({ line: start, cells });
        cells = []; start = ++line;
      }
    } else if (ch === '"' && !field && !closed) quoted = true;
    else if (ch === '"' || closed) throw new CsvError(`第 ${line} 行：引号位置不正确`);
    else field += ch;
  }
  const first = rows.shift()?.cells;
  if (!first || first.length !== header.length || header.some((h,i) => first[i].trim() !== h)) throw new CsvError(`请使用模板表头：${header.join("，")}`);
  if (!rows.length || rows.length > 2000) throw new CsvError("每批请填写 1 至 2000 行数据");
  const invalid = rows.filter(row => row.cells.length !== header.length);
  if (invalid.length) throw new CsvError(invalid.slice(0,20).map(row => `第 ${row.line} 行：列数应为 ${header.length}`).join("\n"));
  return rows;
}

export function nextNumber(ids: string[]) {
  const used = new Set(ids); let n = 1;
  while (used.has(`Q${n}`)) n++;
  return `Q${n}`;
}
