export interface CompareHtmlColumn {
  reportId?: string;
  name?: string;
  platformName?: string;
  datasetName?: string;
  isBaseline?: boolean;
  isBestAfterAccuracy?: boolean;
  mcnemarPValueVsBaseline?: number | null;
  isSignificantVsBaseline?: boolean;
  ontologyQualityScore?: number | null;
  ontologyClassCount?: number | null;
  ontologyRelationCount?: number | null;
  summary?: {
    totalQuestions?: number;
    beforeAccuracy?: number;
    afterAccuracy?: number;
    accuracyDelta?: number;
    afterCiLow?: number;
    afterCiHigh?: number;
    avgAfterLatencyMs?: number | null;
    p95AfterLatencyMs?: number | null;
    improvedCount?: number;
    unchangedCount?: number;
    regressedCount?: number;
  };
}

export interface CompareHtmlCell {
  reportId?: string;
  present?: boolean;
  afterStatus?: string | null;
  afterAnswer?: string | null;
  vsBaseline?: string | null;
}

export interface CompareHtmlRow {
  index?: number;
  question?: string;
  answer?: string;
  hasDifference?: boolean;
  allWrong?: boolean;
  cells?: CompareHtmlCell[];
}

export interface CompareHtmlInput {
  reports?: CompareHtmlColumn[];
  rows?: CompareHtmlRow[];
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function pct(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  return `${(value * 100).toFixed(1)}%`;
}

function signedPct(value?: number | null): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "—";
  const v = (value * 100).toFixed(1);
  return value > 0 ? `+${v}%` : `${v}%`;
}

export function buildComparisonHtmlDocument(
  comparison: CompareHtmlInput,
  subsetRows?: readonly CompareHtmlRow[],
): string {
  const cols = comparison.reports ?? [];
  const rows = subsetRows ?? comparison.rows ?? [];

  let unanimousPass = 0;
  let disputed = 0;
  let unanimousFail = 0;
  for (const row of rows) {
    if (row.allWrong) unanimousFail += 1;
    else if (row.hasDifference) disputed += 1;
    else unanimousPass += 1;
  }
  const total = rows.length || 1;

  const hasLatency = cols.some(
    (c) =>
      c.summary?.avgAfterLatencyMs != null ||
      c.summary?.p95AfterLatencyMs != null,
  );
  const hasOntologyQuality = cols.some(
    (c) => typeof c.ontologyQualityScore === "number",
  );
  const ontScores = cols
    .map((c) => c.ontologyQualityScore)
    .filter((v): v is number => typeof v === "number");
  const bestOntScore = ontScores.length > 1 ? Math.max(...ontScores) : null;

  const headerColsHtml = cols
    .map((col) => {
      const badges = [
        col.isBaseline ? `<span class="badge info">Baseline</span>` : "",
        col.isBestAfterAccuracy ? `<span class="badge ok">Best</span>` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return `<th><div>${escapeHtml(col.name ?? col.reportId ?? "")}</div><div class="sub">${escapeHtml(col.platformName ?? "")} ${badges}</div></th>`;
    })
    .join("");

  const kpiRowsHtml = [
    `<tr><td class="label">After Accuracy</td>${cols
      .map((c) => {
        const ci =
          c.summary?.afterCiLow != null && c.summary?.afterCiHigh != null
            ? `<div class="sub">95% CI [${pct(c.summary.afterCiLow)} – ${pct(c.summary.afterCiHigh)}]</div>`
            : "";
        const pVal =
          !c.isBaseline && c.mcnemarPValueVsBaseline != null
            ? `<div class="sub">McNemar p=${c.mcnemarPValueVsBaseline < 0.001 ? "<0.001" : c.mcnemarPValueVsBaseline.toFixed(3)}${c.isSignificantVsBaseline ? ' <span class="badge ok">Sig</span>' : ""}</div>`
            : "";
        return `<td class="mono"><strong>${pct(c.summary?.afterAccuracy)}</strong>${ci}${pVal}</td>`;
      })
      .join("")}</tr>`,
    `<tr><td class="label">Before Accuracy</td>${cols
      .map((c) => `<td class="mono">${pct(c.summary?.beforeAccuracy)}</td>`)
      .join("")}</tr>`,
    `<tr><td class="label">Modeling Uplift (Δ)</td>${cols
      .map((c) => {
        const d = c.summary?.accuracyDelta ?? 0;
        const cls = d > 0 ? "ok" : d < 0 ? "err" : "muted";
        return `<td class="mono"><span class="badge ${cls}">${signedPct(d)}</span></td>`;
      })
      .join("")}</tr>`,
    ...(hasLatency
      ? [
          `<tr><td class="label">After Latency (Avg / P95)</td>${cols
            .map((c) => {
              const avg = c.summary?.avgAfterLatencyMs;
              const p95 = c.summary?.p95AfterLatencyMs;
              const txt =
                avg != null || p95 != null
                  ? `${avg != null ? `${Math.round(avg)}ms` : "—"}${p95 != null ? ` / P95 ${Math.round(p95)}ms` : ""}`
                  : "—";
              return `<td class="mono">${txt}</td>`;
            })
            .join("")}</tr>`,
        ]
      : []),
    ...(hasOntologyQuality
      ? [
          `<tr><td class="label">Ontology Quality</td>${cols
            .map((c) => {
              const sc = c.ontologyQualityScore;
              if (typeof sc !== "number") return `<td class="muted">—</td>`;
              const isBest = bestOntScore !== null && sc === bestOntScore;
              return `<td class="mono"><strong>${sc}/100</strong> <span class="sub">${c.ontologyClassCount ?? 0}c · ${c.ontologyRelationCount ?? 0}r</span>${isBest ? ' <span class="badge ok">Best Schema</span>' : ""}</td>`;
            })
            .join("")}</tr>`,
        ]
      : []),
  ].join("\n");

  const matrixRowsHtml = rows
    .map((row, idx) => {
      const cellsByReport = new Map(
        (row.cells ?? []).map((cell) => [cell.reportId ?? "", cell]),
      );
      const cellTds = cols
        .map((col) => {
          const cell = cellsByReport.get(col.reportId ?? "");
          if (!cell || cell.present === false) {
            return `<td class="muted">—</td>`;
          }
          const st = cell.afterStatus ?? "wrong";
          const stClass =
            st === "correct" ? "ok" : st === "partial" ? "warn" : "err";
          const deltaBadge =
            cell.vsBaseline === "better"
              ? ` <span class="badge ok">↑ better</span>`
              : cell.vsBaseline === "worse"
                ? ` <span class="badge err">↓ worse</span>`
                : "";
          return `<td><span class="badge ${stClass}">${escapeHtml(st)}</span>${deltaBadge}<div class="ans">${escapeHtml(cell.afterAnswer || "(empty)")}</div></td>`;
        })
        .join("");

      return `<tr>
        <td class="mono muted">${row.index ?? idx + 1}</td>
        <td><div class="q">${escapeHtml(row.question ?? "")}</div><div class="sub">Expected: ${escapeHtml(row.answer ?? "—")}</div></td>
        ${cellTds}
      </tr>`;
    })
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>OntologyEvaluation Multi-Report Comparison</title>
  <style>
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px 22px 48px; font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0f172a; background: #fff; font-size: 13px; line-height: 1.5; }
    .wrap { max-width: 1220px; margin: 0 auto; }
    h1 { margin: 0 0 4px; font-size: 21px; }
    h2 { margin: 22px 0 10px; font-size: 15px; }
    .sub { font-size: 11.5px; color: #64748b; margin-top: 2px; }
    .muted { color: #64748b; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .bar { display: flex; height: 11px; border-radius: 999px; overflow: hidden; background: #e2e8f0; margin: 8px 0 6px; }
    .legend { display: flex; gap: 16px; font-size: 12px; margin-bottom: 16px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid #e2e8f0; margin-bottom: 18px; }
    th, td { text-align: left; padding: 9px 11px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    th { background: #f8fafc; font-size: 12px; }
    .label { font-weight: 600; color: #475569; width: 190px; }
    .q { font-weight: 600; }
    .ans { margin-top: 4px; white-space: pre-wrap; word-break: break-word; font-size: 12.5px; }
    .badge { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; }
    .ok { background: #dcfce7; color: #15803d; }
    .warn { background: #fef3c7; color: #b45309; }
    .err { background: #fee2e2; color: #b91c1c; }
    .info { background: #dbeafe; color: #1d4ed8; }
    .foot { margin-top: 14px; font-size: 11.5px; color: #64748b; text-align: right; }
    @media print { body { padding: 10px; font-size: 11.5px; } tr { break-inside: avoid; } }
  </style>
</head>
<body>
  <div class="wrap">
    <h1>OntologyEvaluation — Multi-Report Comparison Dossier</h1>
    <div class="sub">Compared ${cols.length} report(s) across ${rows.length} aligned question(s) · Generated ${escapeHtml(new Date().toISOString())}</div>

    <h2>Executive Metric Matrix</h2>
    <table>
      <thead><tr><th>Metric</th>${headerColsHtml}</tr></thead>
      <tbody>${kpiRowsHtml}</tbody>
    </table>

    <h2>Cross-Report Agreement Distribution</h2>
    <div class="bar">
      <div style="width:${(unanimousPass / total) * 100}%;background:#16a34a"></div>
      <div style="width:${(disputed / total) * 100}%;background:#2563eb"></div>
      <div style="width:${(unanimousFail / total) * 100}%;background:#dc2626"></div>
    </div>
    <div class="legend">
      <span style="color:#15803d">● Unanimous Pass: <strong>${unanimousPass}</strong></span>
      <span style="color:#1d4ed8">● Disputed: <strong>${disputed}</strong></span>
      <span style="color:#b91c1c">● Unanimous Fail: <strong>${unanimousFail}</strong></span>
    </div>

    <h2>Per-Question Comparison Matrix</h2>
    <table>
      <thead><tr><th style="width:42px">#</th><th style="width:28%">Question &amp; Expected</th>${headerColsHtml}</tr></thead>
      <tbody>${matrixRowsHtml}</tbody>
    </table>
    <div class="foot">Exported by OntologyEvaluation Workbench</div>
  </div>
</body>
</html>`;
}
