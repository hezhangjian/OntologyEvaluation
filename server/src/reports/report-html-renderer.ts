import type { Report } from '@ontology-evaluation/api/types';
import { nowIso } from '../shared/errors.js';

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatPct(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0.0%';
  return `${(value * 100).toFixed(1)}%`;
}

function formatSignedPct(value?: number | null): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0.0%';
  const pct = (value * 100).toFixed(1);
  return value > 0 ? `+${pct}%` : `${pct}%`;
}

export function buildStandaloneHtmlReport(
  report: Report,
  singleReportFormat: string,
): string {
  const s = report.summary ?? {};
  const items = report.items ?? [];
  const total = s.totalQuestions ?? items.length;
  const delta = s.accuracyDelta ?? 0;
  const deltaColor = delta > 0 ? '#15803d' : delta < 0 ? '#b91c1c' : '#374151';

  const envelope = {
    format: singleReportFormat,
    exportedAt: nowIso(),
    report,
  };
  const safeJsonPayload = JSON.stringify(envelope).replace(/<\//g, '<\\/');

  const beforeCiHtml =
    s.beforeCiLow != null && s.beforeCiHigh != null
      ? `<div class="ci-note">95% Wilson CI [${formatPct(s.beforeCiLow)} – ${formatPct(s.beforeCiHigh)}]</div>`
      : '';
  const afterCiHtml =
    s.afterCiLow != null && s.afterCiHigh != null
      ? `<div class="ci-note">95% Wilson CI [${formatPct(s.afterCiLow)} – ${formatPct(s.afterCiHigh)}]</div>`
      : '';
  const mcnemarHtml =
    s.mcnemarPValue != null
      ? `<div class="ci-note">McNemar exact <span class="mono">p=${s.mcnemarPValue < 0.001 ? '<0.001' : s.mcnemarPValue.toFixed(3)}</span> ${
          s.isStatisticallySignificant
            ? `<span class="badge status-correct">Significant</span>`
            : `<span class="badge change-unchanged">Not significant</span>`
        }</div>`
      : '';

  const renderDimensionBox = (
    title: string,
    list: NonNullable<typeof s.categoryBreakdown>,
  ) =>
    list.length > 0
      ? `<div class="summary-box">
          <strong>${escapeHtml(title)}</strong>
          <div class="dim-grid" style="margin-top:8px;margin-bottom:0">
            ${list
              .map(
                (c) => `<div>
                  <div style="display:flex;justify-content:space-between;font-size:12px">
                    <span class="mono">${escapeHtml(c.label ?? '')} (${c.total ?? 0})</span>
                    <span class="mono">${formatPct(c.beforeAccuracy)} → <strong>${formatPct(c.afterAccuracy)}</strong> (${formatSignedPct(c.accuracyDelta)})</span>
                  </div>
                  <div class="bar-track"><div class="bar-fill" style="width:${Math.round((c.afterAccuracy ?? 0) * 100)}%;background:#2563eb"></div></div>
                </div>`,
              )
              .join('')}
          </div>
        </div>`
      : '';

  const rowsHtml = items
    .map((item) => {
      const bStatus = item.beforeStatus ?? 'wrong';
      const aStatus = item.afterStatus ?? 'wrong';
      const ch = item.change ?? 'unchanged';
      return `<tr>
        <td class="mono muted">${item.index ?? ''}</td>
        <td>
          <div class="q-title">${escapeHtml(item.question ?? '')}</div>
          <div class="expected">Answer: <span>${escapeHtml(item.answer ?? '—')}</span></div>
          ${
            item.beforeReason || item.afterReason
              ? `<div class="reason">${
                  item.beforeReason
                    ? `<div><strong>Before:</strong> ${escapeHtml(item.beforeReason)}</div>`
                    : ''
                }${
                  item.afterReason
                    ? `<div><strong>After:</strong> ${escapeHtml(item.afterReason)}</div>`
                    : ''
                }</div>`
              : ''
          }
        </td>
        <td>
          <span class="badge status-${bStatus}">${escapeHtml(bStatus)}</span>
          <div class="ans">${escapeHtml(item.beforeAnswer || '(empty)')}</div>
        </td>
        <td>
          <span class="badge status-${aStatus}">${escapeHtml(aStatus)}</span>
          <div class="ans">${escapeHtml(item.afterAnswer || '(empty)')}</div>
        </td>
        <td><span class="badge change-${ch}">${escapeHtml(ch)}</span></td>
      </tr>`;
    })
    .join('\n');

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(report.name ?? 'Evaluation Report')} — OntologyEvaluation Report</title>
  <style>
    :root { --bg: #ffffff; --surface: #f8fafc; --border: #e2e8f0; --text: #0f172a; --muted: #64748b; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 32px 24px 56px; background: var(--bg); color: var(--text); font-family: Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; font-size: 13.5px; line-height: 1.55; }
    .container { max-width: 1180px; margin: 0 auto; }
    .header { margin-bottom: 22px; padding-bottom: 16px; border-bottom: 1px solid var(--border); }
    h1 { margin: 0 0 6px; font-size: 22px; }
    .meta { color: var(--muted); font-size: 13px; }
    .cards { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; margin-bottom: 20px; }
    .card { border: 1px solid var(--border); border-radius: 10px; padding: 16px 18px; background: var(--surface); }
    .card-label { font-size: 12px; color: var(--muted); font-weight: 600; text-transform: uppercase; }
    .card-val { font-size: 28px; font-weight: 700; margin: 6px 0 4px; font-variant-numeric: tabular-nums; }
    .card-sub { font-size: 12.5px; color: var(--muted); margin-top: 6px; }
    .ci-note { font-size: 11.5px; color: var(--muted); margin-top: 4px; }
    .summary-box { border: 1px solid var(--border); border-radius: 10px; padding: 14px 18px; margin-bottom: 20px; font-size: 13px; }
    table { width: 100%; border-collapse: collapse; border: 1px solid var(--border); border-radius: 10px; overflow: hidden; }
    th, td { text-align: left; padding: 11px 12px; border-bottom: 1px solid var(--border); vertical-align: top; }
    th { background: var(--surface); color: var(--muted); font-size: 12px; font-weight: 600; }
    .q-title { font-weight: 600; margin-bottom: 4px; }
    .expected { font-size: 12px; color: var(--muted); }
    .expected span { color: var(--text); }
    .reason { margin-top: 8px; padding: 7px 10px; background: var(--surface); border-radius: 6px; font-size: 12px; color: var(--muted); }
    .ans { margin-top: 6px; white-space: pre-wrap; word-break: break-word; }
    .badge { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; font-weight: 600; }
    .status-correct, .change-improved { background: #dcfce7; color: #15803d; }
    .status-partial { background: #fef3c7; color: #b45309; }
    .status-wrong, .change-regressed { background: #fee2e2; color: #b91c1c; }
    .change-unchanged { background: #f1f5f9; color: #475569; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
    .muted { color: var(--muted); }
    .foot { margin-top: 18px; font-size: 12px; color: var(--muted); text-align: right; }
    .gate-banner { padding: 10px 14px; border-radius: 8px; margin-bottom: 16px; font-size: 13px; border: 1px solid var(--border); }
    .gate-pass { background: #dcfce7; border-color: #86efac; color: #14532d; }
    .gate-fail { background: #fee2e2; border-color: #fca5a5; color: #7f1d1d; }
    .dim-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 14px; margin-bottom: 20px; }
    .bar-track { height: 10px; border-radius: 999px; background: #e2e8f0; overflow: hidden; margin-top: 6px; }
    .bar-fill { height: 100%; border-radius: 999px; }
    @media print { body { padding: 12px; font-size: 12px; } .card, .summary-box, tr { break-inside: avoid; } }
  </style>
</head>
<body>
  <script id="oeval-report-json" type="application/json">${safeJsonPayload}</script>
  <div class="container">
    <div class="header">
      <h1>${escapeHtml(report.name ?? 'Evaluation Report')}</h1>
      <div class="meta">
        Platform: <strong>${escapeHtml(report.platformName ?? '—')}</strong> ·
        Dataset: <strong>${escapeHtml(report.datasetName ?? '—')}</strong> ·
        Judge: <strong>${s.judgeMode === 'llm' ? 'LLM Semantic Judge' : 'Text Match'}</strong> ·
        Generated: ${escapeHtml(report.updatedAt ?? report.createdAt ?? '')}
        ${(report.tags ?? []).length > 0 ? ` · Tags: ${(report.tags ?? []).map((tag) => `<span class="badge change-unchanged">#${escapeHtml(tag)}</span>`).join(' ')}` : ''}
      </div>
    </div>
    ${
      report.gateResult?.configured
        ? `<div class="gate-banner ${report.gateResult.passed ? 'gate-pass' : 'gate-fail'}">
            <strong>Quality Gate: ${report.gateResult.passed ? 'PASSED' : 'FAILED'}</strong>
            ${
              (report.gateResult.reasons ?? []).length > 0
                ? ` — ${escapeHtml((report.gateResult.reasons ?? []).join(' '))}`
                : ' — All configured accuracy and regression thresholds satisfied.'
            }
          </div>`
        : ''
    }
    <div class="cards">
      <div class="card">
        <div class="card-label">Before Modeling (Baseline)</div>
        <div class="card-val">${formatPct(s.beforeAccuracy)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.beforeAccuracy ?? 0) * 100)}%;background:#94a3b8"></div></div>
        <div class="card-sub">${s.beforeCorrectCount ?? 0} / ${total} correct · Avg Score ${formatPct(s.beforeAvgScore)}${s.avgBeforeLatencyMs != null ? ` · Avg ${s.avgBeforeLatencyMs}ms` : ''}</div>
        ${beforeCiHtml}
      </div>
      <div class="card">
        <div class="card-label">After Modeling (With Ontology)</div>
        <div class="card-val" style="color: #2563eb">${formatPct(s.afterAccuracy)}</div>
        <div class="bar-track"><div class="bar-fill" style="width:${Math.round((s.afterAccuracy ?? 0) * 100)}%;background:#2563eb"></div></div>
        <div class="card-sub">${s.afterCorrectCount ?? 0} / ${total} correct · Avg Score ${formatPct(s.afterAvgScore)}${s.avgAfterLatencyMs != null ? ` · Avg ${s.avgAfterLatencyMs}ms` : ''}${s.p95AfterLatencyMs != null ? ` (P95 ${s.p95AfterLatencyMs}ms)` : ''}</div>
        ${afterCiHtml}
      </div>
      <div class="card">
        <div class="card-label">Modeling Uplift (Δ)</div>
        <div class="card-val" style="color: ${deltaColor}">${formatSignedPct(delta)}</div>
        <div class="card-sub">Improved ${s.improvedCount ?? 0} · Unchanged ${s.unchangedCount ?? 0} · Regressed ${s.regressedCount ?? 0}${s.humanReviewedCount ? ` · Human Reviewed ${s.humanReviewedCount}` : ''}</div>
        ${mcnemarHtml}
      </div>
    </div>
    ${renderDimensionBox('Category Breakdown', s.categoryBreakdown ?? [])}
    ${renderDimensionBox('Difficulty Breakdown', s.difficultyBreakdown ?? [])}
    ${
      report.notes
        ? `<div class="summary-box"><strong>Reviewer Notes:</strong> ${escapeHtml(report.notes)}</div>`
        : ''
    }
    ${
      report.modelingSummary ||
      (report.sourceDocuments ?? []).length > 0 ||
      report.ontologyFileName
        ? `<div class="summary-box">
            ${
              (report.sourceDocuments ?? []).length > 0
                ? `<div><strong>Source Documents:</strong> ${escapeHtml((report.sourceDocuments ?? []).map((f) => f.fileName ?? '').join(', '))}</div>`
                : ''
            }
            ${
              report.ontologyFileName
                ? `<div style="margin-top:4px"><strong>Generated Ontology Artifact:</strong> <span class="mono">${escapeHtml(report.ontologyFileName)}</span>${
                    report.ontologyQuality
                      ? ` · <span class="badge ${
                          (report.ontologyQuality.qualityScore ?? 0) >= 80
                            ? 'status-correct'
                            : (report.ontologyQuality.qualityScore ?? 0) >= 60
                              ? 'status-partial'
                              : 'status-wrong'
                        }">Structural Quality ${report.ontologyQuality.qualityScore ?? 0}/100</span> <span class="muted">(${report.ontologyQuality.classCount ?? 0} classes · ${report.ontologyQuality.relationCount ?? 0} relations · ${Math.round((report.ontologyQuality.documentationCoverage ?? 0) * 100)}% documented · ${report.ontologyQuality.orphanClassCount ?? 0} orphans)</span>`
                      : ''
                  }</div>`
                : ''
            }
            ${
              report.modelingSummary
                ? `<div style="margin-top:4px"><strong>Modeling Summary:</strong> ${escapeHtml(report.modelingSummary)}</div>`
                : ''
            }
          </div>`
        : ''
    }
    <table>
      <thead>
        <tr>
          <th style="width:42px">#</th>
          <th style="width:30%">Question &amp; Reference Answer</th>
          <th style="width:28%">Before Modeling</th>
          <th style="width:28%">After Modeling</th>
          <th style="width:92px">Change</th>
        </tr>
      </thead>
      <tbody>
        ${rowsHtml}
      </tbody>
    </table>
    <div class="foot">Portable OntologyEvaluation Report (.oeval.html) — Can be viewed offline or imported back into OntologyEvaluation.</div>
  </div>
</body>
</html>`;
}
