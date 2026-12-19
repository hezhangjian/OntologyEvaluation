import { useEffect, useMemo, useRef, useState } from "react";
import {
  analyzeDatasetDocument,
  analyzeOntologyText,
} from "@ontology-evaluation/api/client";
import type {
  OntologyAnalysis,
  OntologyGraphEdge,
} from "@ontology-evaluation/api/types";
import { Download, RotateCcw, ZoomIn, ZoomOut } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { downloadTextFile, extractApiError } from "@/lib/format";
import {
  exportOntologyAsJsonLd,
  exportOntologyAsMermaid,
  exportOntologyAsTurtle,
} from "@/lib/ontology-export";
import { computeGraphLayout } from "@/lib/ontology-graph-layout";
import { buildOntologySpecHtml } from "@/lib/ontology-html-export";
import { localizeOntologyIssue } from "@/lib/ontology-issue-i18n";
import { OntologyGraphCanvas } from "./OntologyGraphCanvas";
import { OntologyNodeInspector } from "./OntologyNodeInspector";
import "./OntologyGraphModal.css";

interface OntologyGraphModalProps {
  open: boolean;
  onClose: () => void;
  datasetId?: string;
  documentId?: string | null;
  inlineContent?: string | null;
  fileName: string;
}

export function OntologyGraphModal({
  open,
  onClose,
  datasetId,
  documentId,
  inlineContent,
  fileName,
}: OntologyGraphModalProps) {
  const { t, i18n } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [analysis, setAnalysis] = useState<OntologyAnalysis | null>(null);
  const [showInstances, setShowInstances] = useState(true);
  const [showEdgeLabels, setShowEdgeLabels] = useState(true);
  const [zoom, setZoom] = useState(1);
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [graphSearch, setGraphSearch] = useState("");
  const [focusNeighborhood, setFocusNeighborhood] = useState(false);
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const hasInline = Boolean(inlineContent && inlineContent.trim());
    const hasDoc = Boolean(datasetId && documentId);
    if (!hasInline && !hasDoc) return;

    let active = true;
    setLoading(true);
    setError(null);
    setSelectedNodeId(null);
    setGraphSearch("");
    setFocusNeighborhood(false);
    setZoom(1);

    const req = hasInline
      ? analyzeOntologyText({
          content: inlineContent!,
          fileName: fileName || "generated-ontology.ttl",
        })
      : analyzeDatasetDocument(datasetId!, documentId!);

    req
      .then((res) => {
        if (active) setAnalysis(res);
      })
      .catch((err) => {
        if (active) setError(extractApiError(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [open, datasetId, documentId, inlineContent, fileName]);

  const baseNodes = useMemo(() => {
    const raw = analysis?.nodes ?? [];
    return showInstances ? raw : raw.filter((n) => n.kind !== "instance");
  }, [analysis, showInstances]);

  const baseNodeIds = useMemo(
    () => new Set(baseNodes.map((n) => n.id).filter(Boolean) as string[]),
    [baseNodes],
  );

  const baseEdges = useMemo(() => {
    const raw = analysis?.edges ?? [];
    return raw.filter(
      (e) =>
        e.source &&
        e.target &&
        baseNodeIds.has(e.source) &&
        baseNodeIds.has(e.target),
    );
  }, [analysis, baseNodeIds]);

  const neighborSet = useMemo(() => {
    if (!selectedNodeId) return null;
    const set = new Set<string>([selectedNodeId]);
    for (const e of baseEdges) {
      if (e.source === selectedNodeId && e.target) set.add(e.target);
      if (e.target === selectedNodeId && e.source) set.add(e.source);
    }
    return set;
  }, [selectedNodeId, baseEdges]);

  const visibleNodes = useMemo(() => {
    if (focusNeighborhood && neighborSet) {
      return baseNodes.filter((n) => n.id && neighborSet.has(n.id));
    }
    return baseNodes;
  }, [baseNodes, focusNeighborhood, neighborSet]);

  const visibleNodeIds = useMemo(
    () => new Set(visibleNodes.map((n) => n.id).filter(Boolean) as string[]),
    [visibleNodes],
  );

  const visibleEdges = useMemo(
    () =>
      baseEdges.filter(
        (e) =>
          e.source &&
          e.target &&
          visibleNodeIds.has(e.source) &&
          visibleNodeIds.has(e.target),
      ),
    [baseEdges, visibleNodeIds],
  );

  const searchMatches = useMemo(() => {
    const q = graphSearch.trim().toLowerCase();
    if (!q) return null;
    const matched = new Set<string>();
    for (const n of visibleNodes) {
      if (!n.id) continue;
      const hay = [n.id, n.label ?? "", n.kind ?? "", n.description ?? ""]
        .join(" ")
        .toLowerCase();
      if (hay.includes(q)) matched.add(n.id);
    }
    return matched;
  }, [graphSearch, visibleNodes]);

  const layout = useMemo(
    () => computeGraphLayout(visibleNodes, visibleEdges),
    [visibleNodes, visibleEdges],
  );

  const selectedNode = useMemo(
    () =>
      selectedNodeId
        ? (visibleNodes.find((n) => n.id === selectedNodeId) ?? null)
        : null,
    [selectedNodeId, visibleNodes],
  );

  const selectedRelations = useMemo(() => {
    if (!selectedNodeId) {
      return {
        outgoing: [] as OntologyGraphEdge[],
        incoming: [] as OntologyGraphEdge[],
      };
    }
    return {
      outgoing: visibleEdges.filter((e) => e.source === selectedNodeId),
      incoming: visibleEdges.filter((e) => e.target === selectedNodeId),
    };
  }, [selectedNodeId, visibleEdges]);

  const handleExportSvg = () => {
    if (!svgRef.current) return;
    const clone = svgRef.current.cloneNode(true) as SVGSVGElement;
    clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
    const serializer = new XMLSerializer();
    const svgText = serializer.serializeToString(clone);
    const base = fileName.replace(/\.[^.]+$/, "") || "ontology";
    downloadTextFile(
      `${base}-graph.svg`,
      svgText,
      "image/svg+xml;charset=utf-8",
    );
  };

  const summary = analysis?.summary;
  const score = summary?.qualityScore ?? 0;
  const scoreClass = score >= 75 ? "good" : score >= 45 ? "warn" : "bad";

  return (
    <Modal
      onClose={onClose}
      open={open}
      title={`${t("ontology.inspectorTitle")} — ${fileName}`}
      wide
    >
      <div className="og-layout">
        {error && (
          <ErrorAlert message={error} onDismiss={() => setError(null)} />
        )}

        {loading ? (
          <div className="oe-empty">{t("common.loading")}</div>
        ) : analysis ? (
          <>
            <div className="og-kpi-grid">
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.qualityScore")}</span>
                <span className={`og-kpi-value ${scoreClass}`}>{score}/100</span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.classes")}</span>
                <span className="og-kpi-value">{summary?.classCount ?? 0}</span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.properties")}</span>
                <span className="og-kpi-value">
                  {summary?.propertyCount ?? 0}
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.relations")}</span>
                <span className="og-kpi-value">
                  {summary?.relationCount ?? 0}
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.instances")}</span>
                <span className="og-kpi-value">
                  {summary?.instanceCount ?? 0}
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.depth")}</span>
                <span className="og-kpi-value">
                  {summary?.maxHierarchyDepth ?? 0}
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.docCoverage")}</span>
                <span className="og-kpi-value">
                  {Math.round((summary?.documentationCoverage ?? 0) * 100)}%
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.orphans")}</span>
                <span
                  className={`og-kpi-value ${(summary?.orphanClassCount ?? 0) > 0 ? "warn" : "good"}`}
                >
                  {summary?.orphanClassCount ?? 0}
                </span>
              </div>
            </div>

            <div className="og-toolbar">
              <div className="og-toolbar-group">
                <Badge tone="info">
                  {(analysis.format ?? "unknown").toUpperCase()}
                </Badge>
                <label className="og-toggle">
                  <input
                    checked={showInstances}
                    onChange={(e) => setShowInstances(e.target.checked)}
                    type="checkbox"
                  />
                  {t("ontology.showInstances")}
                </label>
                <label className="og-toggle">
                  <input
                    checked={showEdgeLabels}
                    onChange={(e) => setShowEdgeLabels(e.target.checked)}
                    type="checkbox"
                  />
                  {t("ontology.showEdgeLabels")}
                </label>
                <input
                  aria-label={t("ontology.searchNodesPlaceholder")}
                  className="oe-input"
                  onChange={(e) => setGraphSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (
                      e.key === "Enter" &&
                      searchMatches &&
                      searchMatches.size > 0
                    ) {
                      const first = [...searchMatches][0];
                      if (first) setSelectedNodeId(first);
                    }
                  }}
                  placeholder={t("ontology.searchNodesPlaceholder")}
                  style={{ width: 150, height: 28, fontSize: 12, padding: "0 8px" }}
                  type="search"
                  value={graphSearch}
                />
                {selectedNodeId && (
                  <button
                    className={
                      focusNeighborhood
                        ? "oe-btn oe-btn-sm oe-btn-primary"
                        : "oe-btn oe-btn-sm"
                    }
                    onClick={() => setFocusNeighborhood((prev) => !prev)}
                    type="button"
                  >
                    {focusNeighborhood
                      ? t("ontology.showFullGraph")
                      : t("ontology.focusNeighborhood")}
                  </button>
                )}
              </div>
              <div className="og-toolbar-group">
                <button
                  aria-label={t("ontology.zoomOut")}
                  className="oe-btn oe-btn-sm"
                  onClick={() =>
                    setZoom((z) => Math.max(0.5, Number((z - 0.15).toFixed(2))))
                  }
                  type="button"
                >
                  <ZoomOut size={13} />
                </button>
                <span className="oe-muted" style={{ fontSize: 12 }}>
                  {Math.round(zoom * 100)}%
                </span>
                <button
                  aria-label={t("ontology.zoomIn")}
                  className="oe-btn oe-btn-sm"
                  onClick={() =>
                    setZoom((z) => Math.min(2, Number((z + 0.15).toFixed(2))))
                  }
                  type="button"
                >
                  <ZoomIn size={13} />
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => {
                    setZoom(1);
                    setSelectedNodeId(null);
                    setGraphSearch("");
                    setFocusNeighborhood(false);
                  }}
                  type="button"
                >
                  <RotateCcw size={13} />
                  {t("ontology.resetView")}
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={handleExportSvg}
                  title={t("ontology.exportSvgTitle")}
                  type="button"
                >
                  <Download size={13} />
                  SVG
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => {
                    const base = (fileName || "ontology").replace(/\.[^.]+$/, "");
                    downloadTextFile(
                      `${base}.mmd`,
                      exportOntologyAsMermaid(analysis),
                      "text/plain;charset=utf-8",
                    );
                  }}
                  title={t("ontology.exportMermaidTitle")}
                  type="button"
                >
                  <Download size={13} />
                  Mermaid
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => {
                    const base = (fileName || "ontology").replace(/\.[^.]+$/, "");
                    downloadTextFile(
                      `${base}.ttl`,
                      exportOntologyAsTurtle(analysis),
                      "text/turtle;charset=utf-8",
                    );
                  }}
                  title={t("ontology.exportTtlTitle")}
                  type="button"
                >
                  <Download size={13} />
                  TTL
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => {
                    const base = (fileName || "ontology").replace(/\.[^.]+$/, "");
                    downloadTextFile(
                      `${base}.jsonld`,
                      exportOntologyAsJsonLd(analysis),
                      "application/ld+json;charset=utf-8",
                    );
                  }}
                  title={t("ontology.exportJsonLdTitle")}
                  type="button"
                >
                  <Download size={13} />
                  JSON-LD
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => {
                    const base = (fileName || "ontology").replace(/\.[^.]+$/, "");
                    downloadTextFile(
                      `${base}-spec.html`,
                      buildOntologySpecHtml(analysis, fileName || "ontology.ttl"),
                      "text/html;charset=utf-8",
                    );
                  }}
                  title={t("ontology.exportHtmlSpecTitle")}
                  type="button"
                >
                  <Download size={13} />
                  {t("ontology.exportHtmlSpec")}
                </button>
              </div>
            </div>

            <div className="og-workspace">
              <OntologyGraphCanvas
                focusNeighborhood={focusNeighborhood}
                layout={layout}
                neighborSet={neighborSet}
                onSelectNode={setSelectedNodeId}
                searchMatches={searchMatches}
                selectedNodeId={selectedNodeId}
                showEdgeLabels={showEdgeLabels}
                svgRef={svgRef}
                visibleEdges={visibleEdges}
                visibleNodes={visibleNodes}
                zoom={zoom}
              />

              <OntologyNodeInspector
                incoming={selectedRelations.incoming}
                onSelectNode={setSelectedNodeId}
                outgoing={selectedRelations.outgoing}
                selectedNode={selectedNode}
              />
            </div>

            <div className="og-legend">
              <span className="og-legend-item">
                <span className="og-swatch" style={{ background: "#2563eb" }} />
                {t("ontology.legendClass")}
              </span>
              <span className="og-legend-item">
                <span className="og-swatch" style={{ background: "#7c3aed" }} />
                {t("ontology.legendSubClass")}
              </span>
              <span className="og-legend-item">
                <span className="og-swatch" style={{ background: "#0d9488" }} />
                {t("ontology.legendSql")}
              </span>
              <span className="og-legend-item">
                <span className="og-swatch" style={{ background: "#059669" }} />
                {t("ontology.legendInstanceRel")}
              </span>
              <span className="og-legend-item">
                <span className="og-swatch" style={{ background: "#64748b" }} />
                {t("ontology.legendInstance")}
              </span>
            </div>

            {(analysis.issues?.length ?? 0) > 0 && (
              <div className="og-issues">
                <div className="og-kpi-label">{t("ontology.diagnostics")}</div>
                {analysis.issues!.map((issue, idx) => (
                  <div
                    className={`og-issue-row ${issue.severity ?? "info"}`}
                    key={`${issue.code}-${idx}`}
                  >
                    <span>
                      <Badge
                        tone={
                          issue.severity === "warning" ? "warning" : "neutral"
                        }
                      >
                        {issue.severity}
                      </Badge>{" "}
                      {localizeOntologyIssue(issue, i18n.language)}
                    </span>
                    {issue.target && (
                      <button
                        className="oe-btn oe-btn-sm"
                        onClick={() => setSelectedNodeId(issue.target ?? null)}
                        type="button"
                      >
                        {t("ontology.locate")}
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </>
        ) : null}
      </div>
    </Modal>
  );
}
