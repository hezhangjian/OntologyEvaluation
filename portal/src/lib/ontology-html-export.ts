import type { OntologyAnalysis } from "@ontology-evaluation/api/types";
import {
  exportOntologyAsMermaid,
  exportOntologyAsTurtle,
} from "./ontology-export.ts";

function escapeHtml(raw: string | null | undefined): string {
  return (raw ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export function buildOntologySpecHtml(
  analysis: OntologyAnalysis,
  title = "Ontology Architecture Specification",
): string {
  const summary = analysis.summary ?? {};
  const nodes = analysis.nodes ?? [];
  const edges = analysis.edges ?? [];
  const issues = analysis.issues ?? [];
  const labelById = new Map<string, string>();
  for (const n of nodes) {
    if (n.id) labelById.set(n.id, n.label || n.id);
  }

  const qualityScore = summary.qualityScore ?? 0;
  const scoreClass =
    qualityScore >= 80 ? "good" : qualityScore >= 50 ? "warn" : "bad";
  const docPct = Math.round((summary.documentationCoverage ?? 0) * 100);
  const generatedAt = new Date().toISOString().replace("T", " ").slice(0, 19) + " UTC";

  const nodeRows = nodes
    .map((n) => {
      const name = escapeHtml(n.label || n.id || "Unknown");
      const id = n.id && n.id !== n.label ? `<div class="sub mono">${escapeHtml(n.id)}</div>` : "";
      const kind = escapeHtml(n.kind || "class");
      const parent = n.parentId
        ? escapeHtml(labelById.get(n.parentId) ?? n.parentId)
        : "—";
      const propCount = n.propertyCount ?? 0;
      const desc = escapeHtml(n.description || "—");
      return `<tr><td><strong>${name}</strong>${id}</td><td><span class="pill">${kind}</span></td><td class="mono">${parent}</td><td class="num">${propCount}</td><td>${desc}</td></tr>`;
    })
    .join("\n");

  const edgeRows = edges
    .map((e) => {
      const src = escapeHtml(
        e.source ? (labelById.get(e.source) ?? e.source) : "?",
      );
      const dst = escapeHtml(
        e.target ? (labelById.get(e.target) ?? e.target) : "?",
      );
      const rel = escapeHtml(e.label || "relatesTo");
      const kind = escapeHtml(e.kind || "relation");
      return `<tr><td><strong>${src}</strong></td><td class="mono">${rel}</td><td><strong>${dst}</strong></td><td><span class="pill">${kind}</span></td></tr>`;
    })
    .join("\n");

  const issueItems =
    issues.length === 0
      ? `<div class="ok-box">No structural or SHACL-inspired warnings detected.</div>`
      : `<ul class="issues">${issues
          .map(
            (i) =>
              `<li class="issue-${i.severity === "warning" ? "warn" : "info"}"><strong>[${escapeHtml((i.severity ?? "info").toUpperCase())}]</strong> ${escapeHtml(i.message)}</li>`,
          )
          .join("")}</ul>`;

  const turtleBlock = escapeHtml(exportOntologyAsTurtle(analysis));
  const mermaidBlock = escapeHtml(exportOntologyAsMermaid(analysis));

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>${escapeHtml(title)}</title>
  <style>
    :root { --bg: #f8fafc; --card: #ffffff; --ink: #0f172a; --muted: #64748b; --line: #e2e8f0; --accent: #2563eb; --good: #15803d; --warn: #b45309; --bad: #b91c1c; }
    * { box-sizing: border-box; }
    body { margin: 0; padding: 28px 20px 48px; background: var(--bg); color: var(--ink); font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    .wrap { max-width: 1040px; margin: 0 auto; display: flex; flex-direction: column; gap: 18px; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: 12px; flex-wrap: wrap; }
    h1 { margin: 0; font-size: 22px; }
    h2 { margin: 0 0 10px; font-size: 15px; }
    .meta { color: var(--muted); font-size: 12.5px; margin-top: 4px; }
    .btn { border: 1px solid var(--line); background: var(--card); color: var(--ink); border-radius: 8px; padding: 6px 12px; font-size: 12.5px; cursor: pointer; }
    .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(145px, 1fr)); gap: 10px; }
    .kpi { background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px 14px; }
    .kpi .lbl { font-size: 11.5px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
    .kpi .val { font-size: 22px; font-weight: 700; margin-top: 2px; }
    .good { color: var(--good); } .warn { color: var(--warn); } .bad { color: var(--bad); }
    .card { background: var(--card); border: 1px solid var(--line); border-radius: 12px; padding: 16px 18px; }
    table { width: 100%; border-collapse: collapse; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--line); vertical-align: top; }
    th { font-size: 11.5px; text-transform: uppercase; color: var(--muted); background: #f8fafc; }
    .num { text-align: right; font-variant-numeric: tabular-nums; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
    .sub { color: var(--muted); margin-top: 2px; }
    .pill { display: inline-block; padding: 1px 7px; border-radius: 999px; font-size: 11px; background: #eff6ff; color: var(--accent); border: 1px solid #bfdbfe; }
    .ok-box { padding: 10px 12px; border-radius: 8px; background: #f0fdf4; border: 1px solid #bbf7d0; color: var(--good); font-size: 13px; }
    .issues { margin: 0; padding-left: 20px; font-size: 13px; }
    .issues li { margin: 4px 0; }
    .issue-warn { color: var(--warn); } .issue-info { color: var(--accent); }
    pre { margin: 8px 0 0; padding: 12px; background: #0f172a; color: #e2e8f0; border-radius: 8px; overflow-x: auto; font-size: 12px; line-height: 1.5; }
    details summary { cursor: pointer; font-weight: 600; font-size: 13.5px; }
    @media print { body { background: #fff; padding: 0; } .no-print { display: none !important; } .card, .kpi { break-inside: avoid; } }
  </style>
</head>
<body>
  <div class="wrap">
    <header>
      <div>
        <h1>${escapeHtml(title)}</h1>
        <div class="meta">Format: <strong>${escapeHtml((analysis.format ?? "unknown").toUpperCase())}</strong> · Generated by OntologyEvaluation · ${escapeHtml(generatedAt)}</div>
      </div>
      <button class="btn no-print" onclick="window.print()">Print / Save PDF</button>
    </header>

    <section class="kpis">
      <div class="kpi"><div class="lbl">Quality Score</div><div class="val ${scoreClass}">${qualityScore}/100</div></div>
      <div class="kpi"><div class="lbl">Classes / Entities</div><div class="val">${summary.classCount ?? nodes.length}</div></div>
      <div class="kpi"><div class="lbl">Relations</div><div class="val">${summary.relationCount ?? edges.length}</div></div>
      <div class="kpi"><div class="lbl">Properties</div><div class="val">${summary.propertyCount ?? 0}</div></div>
      <div class="kpi"><div class="lbl">Orphan Classes</div><div class="val ${(summary.orphanClassCount ?? 0) > 0 ? "warn" : "good"}">${summary.orphanClassCount ?? 0}</div></div>
      <div class="kpi"><div class="lbl">Doc Coverage</div><div class="val">${docPct}%</div></div>
    </section>

    <section class="card">
      <h2>Structural &amp; SHACL Diagnostics (${issues.length})</h2>
      ${issueItems}
    </section>

    <section class="card">
      <h2>Entity &amp; Class Dictionary (${nodes.length})</h2>
      <table>
        <thead><tr><th>Entity</th><th>Kind</th><th>Parent</th><th class="num">Props</th><th>Description</th></tr></thead>
        <tbody>${nodeRows || '<tr><td colspan="5">No entities found.</td></tr>'}</tbody>
      </table>
    </section>

    <section class="card">
      <h2>Relations &amp; Object Properties (${edges.length})</h2>
      <table>
        <thead><tr><th>Source</th><th>Relation</th><th>Target</th><th>Kind</th></tr></thead>
        <tbody>${edgeRows || '<tr><td colspan="4">No relations found.</td></tr>'}</tbody>
      </table>
    </section>

    <section class="card">
      <details open>
        <summary>Appendix A — Canonical W3C Turtle (.ttl)</summary>
        <pre>${turtleBlock}</pre>
      </details>
    </section>

    <section class="card">
      <details>
        <summary>Appendix B — Mermaid Class Diagram (.mmd)</summary>
        <pre>${mermaidBlock}</pre>
      </details>
    </section>
  </div>
</body>
</html>
`;
}
