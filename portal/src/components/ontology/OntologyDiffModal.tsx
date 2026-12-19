import { useEffect, useState } from "react";
import { diffOntologies } from "@ontology-evaluation/api/client";
import type {
  DatasetDocument,
  OntologyDiffResult,
} from "@ontology-evaluation/api/types";
import { ArrowLeftRight, Copy, Download, GitCompare, Play } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { downloadTextFile, extractApiError } from "@/lib/format";
import { buildOntologyDiffMarkdown } from "@/lib/ontology-diff-export";
import "./OntologyGraphModal.css";

interface OntologyDiffModalProps {
  open: boolean;
  onClose: () => void;
  datasetId: string;
  documents: readonly DatasetDocument[];
  initialBaseText?: string;
  initialBaseFileName?: string;
  initialCandidateText?: string;
  initialCandidateFileName?: string;
  autoRun?: boolean;
}

const SAMPLE_BASE_TTL = `@prefix : <http://example.org/demo#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

:Customer a owl:Class ; rdfs:label "Customer" .
:Order a owl:Class .`;

const SAMPLE_CANDIDATE_TTL = `@prefix : <http://example.org/demo#> .
@prefix owl: <http://www.w3.org/2002/07/owl#> .
@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .

:Customer a owl:Class ; rdfs:label "Customer" ; rdfs:comment "Enterprise buyer" .
:Order a owl:Class ; rdfs:label "Sales Order" ; rdfs:comment "Commercial order" .
:Shipment a owl:Class ; rdfs:label "Shipment" ; rdfs:comment "Fulfillment delivery" .
:placedBy a owl:ObjectProperty ; rdfs:label "placed by" ; rdfs:domain :Order ; rdfs:range :Customer .
:fulfilledBy a owl:ObjectProperty ; rdfs:label "fulfilled by" ; rdfs:domain :Order ; rdfs:range :Shipment .`;

function formatSignedInt(v: number | undefined): string {
  const n = v ?? 0;
  return n > 0 ? `+${n}` : `${n}`;
}

export function OntologyDiffModal({
  open,
  onClose,
  datasetId,
  documents,
  initialBaseText,
  initialBaseFileName,
  initialCandidateText,
  initialCandidateFileName,
  autoRun = false,
}: OntologyDiffModalProps) {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const ontologyDocs = documents.filter((d) =>
    /\.(ttl|n3|nt|owl|rdf|xml|jsonld|json|sql|ddl)$/i.test(d.fileName ?? ""),
  );

  const [mode, setMode] = useState<"documents" | "paste">(
    ontologyDocs.length >= 2 && !initialBaseText ? "documents" : "paste",
  );
  const [baseDocumentId, setBaseDocumentId] = useState(
    ontologyDocs[0]?.id ?? "",
  );
  const [candDocumentId, setCandDocumentId] = useState(
    ontologyDocs[1]?.id ?? "",
  );
  const [baseText, setBaseText] = useState(initialBaseText ?? SAMPLE_BASE_TTL);
  const [candText, setCandText] = useState(
    initialCandidateText ?? SAMPLE_CANDIDATE_TTL,
  );
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<OntologyDiffResult | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setResult(null);
    if (initialBaseText && initialCandidateText) {
      setMode("paste");
      setBaseText(initialBaseText);
      setCandText(initialCandidateText);
      if (autoRun) {
        setRunning(true);
        void diffOntologies({
          baseContent: initialBaseText,
          baseFileName: initialBaseFileName || "baseline.ttl",
          candidateContent: initialCandidateText,
          candidateFileName: initialCandidateFileName || "candidate.ttl",
        })
          .then((res) => setResult(res))
          .catch((err) => setError(extractApiError(err)))
          .finally(() => setRunning(false));
      }
      return;
    }
    if (ontologyDocs.length >= 2) {
      setMode("documents");
      setBaseDocumentId(ontologyDocs[0]?.id ?? "");
      setCandDocumentId(ontologyDocs[1]?.id ?? "");
    } else {
      setMode("paste");
    }
  }, [
    autoRun,
    initialBaseFileName,
    initialBaseText,
    initialCandidateFileName,
    initialCandidateText,
    open,
    ontologyDocs.length,
  ]);

  const handleRunDiff = async () => {
    setRunning(true);
    setError(null);
    try {
      const res =
        mode === "documents"
          ? await diffOntologies({
              datasetId,
              baseDocumentId,
              candidateDocumentId: candDocumentId,
            })
          : await diffOntologies({
              baseContent: baseText,
              baseFileName: initialBaseFileName || "base.ttl",
              candidateContent: candText,
              candidateFileName: initialCandidateFileName || "candidate.ttl",
            });
      setResult(res);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRunning(false);
    }
  };

  const handleSwapSides = () => {
    if (mode === "documents") {
      setBaseDocumentId(candDocumentId);
      setCandDocumentId(baseDocumentId);
    } else {
      setBaseText(candText);
      setCandText(baseText);
    }
    setResult(null);
  };

  const resolvedBaseName =
    mode === "documents"
      ? (ontologyDocs.find((f) => f.id === baseDocumentId)?.fileName ??
        "baseline.ttl")
      : initialBaseFileName || "baseline.ttl";

  const resolvedCandName =
    mode === "documents"
      ? (ontologyDocs.find((f) => f.id === candDocumentId)?.fileName ??
        "candidate.ttl")
      : initialCandidateFileName || "candidate.ttl";

  const handleCopyMarkdown = async () => {
    if (!result) return;
    const md = buildOntologyDiffMarkdown(result, {
      baseFilename: resolvedBaseName,
      candidateFilename: resolvedCandName,
    });
    await navigator.clipboard.writeText(md);
    pushToast(t("common.copied"), "success");
  };

  const handleDownloadMarkdown = () => {
    if (!result) return;
    const md = buildOntologyDiffMarkdown(result, {
      baseFilename: resolvedBaseName,
      candidateFilename: resolvedCandName,
    });
    downloadTextFile(
      "ontology-structural-diff.md",
      md,
      "text/markdown;charset=utf-8",
    );
  };

  const d = result?.delta;
  const baseSummary = result?.base?.summary;
  const candSummary = result?.candidate?.summary;

  return (
    <Modal
      onClose={onClose}
      open={open}
      title={t("ontology.diffTitle")}
      wide
    >
      <div className="og-layout">
        <ErrorAlert message={error} onDismiss={() => setError(null)} />

        <div
          className="oe-inline-row"
          style={{ justifyContent: "space-between" }}
        >
          <div className="oe-tabs" style={{ marginBottom: 0 }}>
            {ontologyDocs.length >= 2 && (
              <button
                className={
                  mode === "documents" ? "oe-tab is-active" : "oe-tab"
                }
                onClick={() => setMode("documents")}
                type="button"
              >
                {t("ontology.diffModeFiles")}
              </button>
            )}
            <button
              className={mode === "paste" ? "oe-tab is-active" : "oe-tab"}
              onClick={() => setMode("paste")}
              type="button"
            >
              {t("ontology.diffModePaste")}
            </button>
          </div>

          <div className="oe-inline-row" style={{ gap: 6, flexWrap: "wrap" }}>
            <button
              className="oe-btn oe-btn-sm"
              onClick={handleSwapSides}
              title={t("ontology.swapDiffSides")}
              type="button"
            >
              <ArrowLeftRight size={13} />
              <span>{t("ontology.swapDiffBtn")}</span>
            </button>
            {result && (
              <>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={() => void handleCopyMarkdown()}
                  type="button"
                >
                  <Copy size={13} />
                  <span>{t("ontology.copyDiffMd")}</span>
                </button>
                <button
                  className="oe-btn oe-btn-sm"
                  onClick={handleDownloadMarkdown}
                  type="button"
                >
                  <Download size={13} />
                  <span>{t("ontology.downloadDiffMd")}</span>
                </button>
              </>
            )}
            <button
              className="oe-btn oe-btn-primary"
              disabled={
                running ||
                (mode === "documents"
                  ? !baseDocumentId || !candDocumentId
                  : !baseText.trim() || !candText.trim())
              }
              onClick={() => void handleRunDiff()}
              type="button"
            >
              {running ? <GitCompare size={14} /> : <Play size={14} />}
              <span>
                {running ? t("common.loading") : t("ontology.runDiffBtn")}
              </span>
            </button>
          </div>
        </div>

        {mode === "documents" ? (
          <div className="oe-grid-2">
            <div className="oe-field">
              <label className="oe-label" htmlFor="diff-base-doc">
                {t("ontology.baseLabel")}
              </label>
              <select
                className="oe-select"
                id="diff-base-doc"
                onChange={(e) => setBaseDocumentId(e.target.value)}
                value={baseDocumentId}
              >
                {ontologyDocs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.fileName}
                  </option>
                ))}
              </select>
            </div>
            <div className="oe-field">
              <label className="oe-label" htmlFor="diff-cand-doc">
                {t("ontology.candidateLabel")}
              </label>
              <select
                className="oe-select"
                id="diff-cand-doc"
                onChange={(e) => setCandDocumentId(e.target.value)}
                value={candDocumentId}
              >
                {ontologyDocs.map((doc) => (
                  <option key={doc.id} value={doc.id}>
                    {doc.fileName}
                  </option>
                ))}
              </select>
            </div>
          </div>
        ) : (
          <div className="oe-grid-2">
            <div className="oe-field">
              <label className="oe-label" htmlFor="diff-base-text">
                {t("ontology.baseLabel")}
              </label>
              <textarea
                className="oe-textarea oe-mono"
                id="diff-base-text"
                onChange={(e) => setBaseText(e.target.value)}
                rows={7}
                style={{ fontSize: 12 }}
                value={baseText}
              />
            </div>
            <div className="oe-field">
              <label className="oe-label" htmlFor="diff-cand-text">
                {t("ontology.candidateLabel")}
              </label>
              <textarea
                className="oe-textarea oe-mono"
                id="diff-cand-text"
                onChange={(e) => setCandText(e.target.value)}
                rows={7}
                style={{ fontSize: 12 }}
                value={candText}
              />
            </div>
          </div>
        )}

        {result && d && (
          <>
            <div className="og-kpi-grid">
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.qualityScore")}</span>
                <span
                  className={`og-kpi-value ${(d.qualityScoreDelta ?? 0) > 0 ? "good" : (d.qualityScoreDelta ?? 0) < 0 ? "bad" : ""}`}
                >
                  {baseSummary?.qualityScore ?? 0} →{" "}
                  {candSummary?.qualityScore ?? 0} (
                  {formatSignedInt(d.qualityScoreDelta)})
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.classes")}</span>
                <span className="og-kpi-value">
                  {baseSummary?.classCount ?? 0} →{" "}
                  {candSummary?.classCount ?? 0} ({formatSignedInt(d.classDelta)}
                  )
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.relations")}</span>
                <span className="og-kpi-value">
                  {baseSummary?.relationCount ?? 0} →{" "}
                  {candSummary?.relationCount ?? 0} (
                  {formatSignedInt(d.relationDelta)})
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.docCoverage")}</span>
                <span className="og-kpi-value">
                  {Math.round((baseSummary?.documentationCoverage ?? 0) * 100)}%
                  {" → "}
                  {Math.round((candSummary?.documentationCoverage ?? 0) * 100)}%
                </span>
              </div>
              <div className="og-kpi-card">
                <span className="og-kpi-label">{t("ontology.orphans")}</span>
                <span
                  className={`og-kpi-value ${(d.orphanDelta ?? 0) < 0 ? "good" : (d.orphanDelta ?? 0) > 0 ? "warn" : ""}`}
                >
                  {baseSummary?.orphanClassCount ?? 0} →{" "}
                  {candSummary?.orphanClassCount ?? 0}
                </span>
              </div>
            </div>

            <div className="oe-grid-2">
              <div className="og-inspector" style={{ maxHeight: 220 }}>
                <h4 className="og-inspector-title">
                  {t("ontology.addedEntities")} (
                  {(result.addedClasses?.length ?? 0) +
                    (result.addedEdges?.length ?? 0)}
                  )
                </h4>
                <div
                  className="oe-inline-row"
                  style={{ flexWrap: "wrap", gap: 6 }}
                >
                  {(result.addedClasses ?? []).map((n) => (
                    <Badge key={`add-c-${n.id}`} tone="success">
                      + {n.label || n.id}
                    </Badge>
                  ))}
                  {(result.addedEdges ?? []).map((e, i) => (
                    <Badge key={`add-e-${i}`} tone="info">
                      + {e.source} —{e.label}→ {e.target}
                    </Badge>
                  ))}
                  {(result.addedClasses?.length ?? 0) === 0 &&
                    (result.addedEdges?.length ?? 0) === 0 && (
                      <span className="oe-muted" style={{ fontSize: 12 }}>
                        —
                      </span>
                    )}
                </div>
              </div>

              <div className="og-inspector" style={{ maxHeight: 220 }}>
                <h4 className="og-inspector-title">
                  {t("ontology.removedEntities")} (
                  {(result.removedClasses?.length ?? 0) +
                    (result.removedEdges?.length ?? 0)}
                  )
                </h4>
                <div
                  className="oe-inline-row"
                  style={{ flexWrap: "wrap", gap: 6 }}
                >
                  {(result.removedClasses ?? []).map((n) => (
                    <Badge key={`rem-c-${n.id}`} tone="danger">
                      - {n.label || n.id}
                    </Badge>
                  ))}
                  {(result.removedEdges ?? []).map((e, i) => (
                    <Badge key={`rem-e-${i}`} tone="warning">
                      - {e.source} —{e.label}→ {e.target}
                    </Badge>
                  ))}
                  {(result.removedClasses?.length ?? 0) === 0 &&
                    (result.removedEdges?.length ?? 0) === 0 && (
                      <span className="oe-muted" style={{ fontSize: 12 }}>
                        —
                      </span>
                    )}
                </div>
              </div>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
