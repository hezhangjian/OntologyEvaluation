import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  getDataset,
  getEvaluation,
  runEvaluation,
  uploadEvaluationResults,
} from "@ontology-evaluation/api/client";
import type { Dataset, Evaluation } from "@ontology-evaluation/api/types";
import { Download, FileCheck, Play, Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import {
  Badge,
  ErrorAlert,
  IntegrationGuidePanel,
  statusBadgeTone,
} from "@/components/ui/PageUi";
import { useBreadcrumbs } from "@/context/BreadcrumbContext";
import {
  downloadTextFile,
  escapeCsvCell,
  extractApiError,
  formatPct,
  formatSignedPct,
  isHttpMode,
} from "@/lib/format";

export function EvaluationDetailPage() {
  const { evaluationId = "" } = useParams();
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [uploadKind, setUploadKind] = useState<"combined" | "separate">(
    "combined",
  );
  const [combinedFile, setCombinedFile] = useState<File | null>(null);
  const [beforeFile, setBeforeFile] = useState<File | null>(null);
  const [afterFile, setAfterFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  useBreadcrumbs([
    { label: t("nav.evaluations"), href: "/evaluations" },
    { label: evaluation?.name || evaluationId },
  ]);

  const load = useCallback(
    async (silent = false) => {
      if (!evaluationId) return;
      if (!silent) setLoading(true);
      try {
        const ev = await getEvaluation(evaluationId);
        setEvaluation(ev);
        if (ev.datasetId && (!dataset || dataset.id !== ev.datasetId)) {
          const ds = await getDataset(ev.datasetId);
          setDataset(ds);
        }
      } catch (err) {
        setError(extractApiError(err));
      } finally {
        setLoading(false);
      }
    },
    [dataset, evaluationId],
  );

  useEffect(() => {
    void load(false);
  }, [load]);

  useEffect(() => {
    if (evaluation?.status !== "running") return;
    const timer = window.setInterval(() => {
      void load(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [evaluation?.status, load]);

  const handleRerun = async () => {
    if (!evaluationId) return;
    setError(null);
    try {
      const updated = await runEvaluation(evaluationId);
      setEvaluation(updated);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleDownloadCsvTemplate = () => {
    const questions = dataset?.questions ?? [];
    const lines = [
      "questionId,question,beforeAnswer,afterAnswer",
      ...questions.map(q =>
        [
          escapeCsvCell(q.id ?? ""),
          escapeCsvCell(q.question ?? ""),
          "",
          "",
        ].join(","),
      ),
    ];
    downloadTextFile(
      `${evaluation?.name || "evaluation"}-answers-template.csv`,
      lines.join("\n"),
      "text/csv;charset=utf-8",
    );
  };

  const handleDownloadJsonTemplate = () => {
    const questions = dataset?.questions ?? [];
    const payload = {
      modelingSummary: "",
      answers: questions.map(q => ({
        questionId: q.id ?? "",
        question: q.question ?? "",
        beforeAnswer: "",
        afterAnswer: "",
      })),
    };
    downloadTextFile(
      `${evaluation?.name || "evaluation"}-answers-template.json`,
      JSON.stringify(payload, null, 2),
      "application/json;charset=utf-8",
    );
  };

  const handleUploadResults = async (e: FormEvent) => {
    e.preventDefault();
    if (!evaluationId) return;
    setUploading(true);
    setError(null);
    try {
      const updated =
        uploadKind === "combined"
          ? await uploadEvaluationResults(evaluationId, {
              ...(combinedFile ? { combinedFile } : {}),
            })
          : await uploadEvaluationResults(evaluationId, {
              ...(beforeFile ? { beforeFile } : {}),
              ...(afterFile ? { afterFile } : {}),
            });
      setEvaluation(updated);
      if (updated.reportId) {
        navigate(`/reports/${updated.reportId}`);
      }
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setUploading(false);
    }
  };

  if (loading && !evaluation) {
    return (
      <div className="oe-page">
        <div className="oe-muted">{t("common.loading")}</div>
      </div>
    );
  }

  const status = evaluation?.status ?? "awaiting_submission";
  const mode = evaluation?.integrationMode ?? "http_sync";
  const delta = evaluation?.accuracyDelta ?? 0;

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <div className="oe-inline-row" style={{ marginBottom: 6 }}>
            <h1 className="oe-page-title">{evaluation?.name ?? evaluationId}</h1>
            <Badge tone={statusBadgeTone(status)}>
              {t(`statuses.${status}`)}
            </Badge>
            <Badge tone="info">{t(`modes.${mode}`)}</Badge>
          </div>
          <p className="oe-page-subtitle">
            {t("nav.datasets")}:{" "}
            <Link
              className="oe-link-text"
              to={`/datasets/${evaluation?.datasetId}`}
            >
              {evaluation?.datasetName}
            </Link>{" "}
            · {t("nav.platforms")}: <strong>{evaluation?.platformName}</strong>
            {evaluation?.externalTaskId
              ? ` · Task ID: ${evaluation.externalTaskId}`
              : ""}
          </p>
        </div>

        <div className="oe-header-actions">
          {isHttpMode(mode) && (
            <button
              className="oe-btn"
              disabled={status === "running"}
              onClick={handleRerun}
              type="button"
            >
              <Play size={14} />
              <span>{t("evaluations.rerunBtn")}</span>
            </button>
          )}
          {evaluation?.reportId && (
            <Link
              className="oe-btn oe-btn-primary"
              to={`/reports/${evaluation.reportId}`}
            >
              <FileCheck size={15} />
              <span>{t("evaluations.viewReport")}</span>
            </Link>
          )}
        </div>
      </div>

      <ErrorAlert
        message={error ?? evaluation?.errorMessage ?? null}
        onDismiss={error ? () => setError(null) : undefined}
      />

      {evaluation?.reportId && (
        <div className="oe-grid-3">
          <div className="oe-stat-card">
            <span className="oe-stat-label">{t("evaluations.beforeCol")}</span>
            <span className="oe-stat-value">
              {formatPct(evaluation.beforeAccuracy)}
            </span>
          </div>
          <div className="oe-stat-card">
            <span className="oe-stat-label">{t("evaluations.afterCol")}</span>
            <span className="oe-stat-value">
              {formatPct(evaluation.afterAccuracy)}
            </span>
          </div>
          <div className="oe-stat-card">
            <span className="oe-stat-label">{t("evaluations.upliftCol")}</span>
            <span
              className="oe-stat-value"
              style={{
                color:
                  delta > 0 ? "#16a34a" : delta < 0 ? "#dc2626" : undefined,
              }}
            >
              {formatSignedPct(evaluation.accuracyDelta)}
            </span>
          </div>
        </div>
      )}

      {/* Zero-Code Result File Upload Section */}
      <section className="oe-card">
        <div className="oe-card-header">
          <div>
            <h2 className="oe-card-title">
              {t("evaluations.uploadSectionTitle")}
            </h2>
            <p className="oe-card-hint">{t("evaluations.uploadSectionHint")}</p>
          </div>
          <div className="oe-inline-row">
            <button
              className="oe-btn oe-btn-sm"
              onClick={handleDownloadCsvTemplate}
              type="button"
            >
              <Download size={12} />
              <span>{t("evaluations.downloadEvalCsvTpl")}</span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              onClick={handleDownloadJsonTemplate}
              type="button"
            >
              <Download size={12} />
              <span>{t("evaluations.downloadEvalJsonTpl")}</span>
            </button>
          </div>
        </div>

        <div className="oe-tabs">
          <button
            className={
              uploadKind === "combined" ? "oe-tab is-active" : "oe-tab"
            }
            onClick={() => setUploadKind("combined")}
            type="button"
          >
            {t("evaluations.uploadModeCombined")}
          </button>
          <button
            className={
              uploadKind === "separate" ? "oe-tab is-active" : "oe-tab"
            }
            onClick={() => setUploadKind("separate")}
            type="button"
          >
            {t("evaluations.uploadModeSeparate")}
          </button>
        </div>

        <form className="oe-form-grid" onSubmit={handleUploadResults}>
          {uploadKind === "combined" ? (
            <div className="oe-field">
              <label className="oe-label" htmlFor="combined-file">
                {t("evaluations.combinedFileLabel")}
              </label>
              <input
                accept=".csv,.json,.jsonl,text/csv,application/json"
                className="oe-input"
                id="combined-file"
                onChange={e => setCombinedFile(e.target.files?.[0] ?? null)}
                required
                type="file"
              />
            </div>
          ) : (
            <div className="oe-grid-3">
              <div className="oe-field">
                <label className="oe-label" htmlFor="before-file">
                  {t("evaluations.beforeFileLabel")}
                </label>
                <input
                  accept=".csv,.json,.jsonl,text/csv,application/json"
                  className="oe-input"
                  id="before-file"
                  onChange={e => setBeforeFile(e.target.files?.[0] ?? null)}
                  required
                  type="file"
                />
              </div>
              <div className="oe-field">
                <label className="oe-label" htmlFor="after-file">
                  {t("evaluations.afterFileLabel")}
                </label>
                <input
                  accept=".csv,.json,.jsonl,text/csv,application/json"
                  className="oe-input"
                  id="after-file"
                  onChange={e => setAfterFile(e.target.files?.[0] ?? null)}
                  required
                  type="file"
                />
              </div>
            </div>
          )}

          <div>
            <button
              className="oe-btn oe-btn-primary"
              disabled={
                uploading ||
                (uploadKind === "combined"
                  ? !combinedFile
                  : !beforeFile || !afterFile)
              }
              type="submit"
            >
              <Upload size={14} />
              <span>{t("evaluations.submitUploadBtn")}</span>
            </button>
          </div>
        </form>
      </section>

      {/* Pre-filled R&D Pull & Push API Commands for this Evaluation */}
      <section className="oe-card">
        <div className="oe-card-header">
          <div>
            <h2 className="oe-card-title">{t("evaluations.apiPushTitle")}</h2>
            <p className="oe-card-hint">{t("evaluations.apiPushHint")}</p>
          </div>
        </div>
        <IntegrationGuidePanel
          evaluationId={evaluationId}
          lockedMode="push_api"
        />
      </section>
    </div>
  );
}
