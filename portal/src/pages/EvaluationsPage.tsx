import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  createEvaluation,
  deleteEvaluation,
  listDatasets,
  listEvaluations,
  listPlatforms,
  runEvaluation,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Evaluation,
  Platform,
} from "@ontology-evaluation/api/types";
import { FileCheck, Play, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import {
  Badge,
  ErrorAlert,
  Modal,
  statusBadgeTone,
} from "@/components/ui/PageUi";
import {
  extractApiError,
  formatDateTime,
  formatPct,
  formatSignedPct,
  isHttpMode,
} from "@/lib/format";

export function EvaluationsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Evaluation[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [platformId, setPlatformId] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try {
      const [evRes, dsRes, platRes] = await Promise.all([
        listEvaluations({ limit: 200 }),
        listDatasets({ limit: 200 }),
        listPlatforms({ limit: 200 }),
      ]);
      setItems(evRes.items ?? []);
      const dsList = dsRes.items ?? [];
      const platList = platRes.items ?? [];
      setDatasets(dsList);
      setPlatforms(platList);
      setDatasetId(prev => prev || dsList[0]?.id || "");
      setPlatformId(prev => prev || platList[0]?.id || "");
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load(false);
  }, [load]);

  const hasRunning = useMemo(
    () => items.some(item => item.status === "running"),
    [items],
  );

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void load(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasRunning, load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim() || !datasetId || !platformId) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await createEvaluation({
        name: name.trim(),
        datasetId,
        platformId,
        description: description.trim() || undefined,
        autoStart: true,
      });
      setCreateOpen(false);
      setName("");
      setDescription("");
      navigate(`/evaluations/${created.id}`);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleRerun = async (ev: Evaluation) => {
    if (!ev.id) return;
    setError(null);
    try {
      await runEvaluation(ev.id);
      await load(true);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleDelete = async (ev: Evaluation) => {
    if (!ev.id || !window.confirm(t("common.confirmDelete"))) return;
    try {
      await deleteEvaluation(ev.id);
      await load(true);
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("nav.evaluations")}</h1>
          <p className="oe-page-subtitle">{t("evaluations.subtitle")}</p>
        </div>
        <div className="oe-header-actions">
          <button
            className="oe-btn oe-btn-primary"
            onClick={() => setCreateOpen(true)}
            type="button"
          >
            <Plus size={15} />
            <span>{t("evaluations.newBtn")}</span>
          </button>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <section className="oe-card">
        {loading ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : items.length === 0 ? (
          <div className="oe-empty">{t("evaluations.noEvaluations")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("nav.datasets")}</th>
                  <th>{t("nav.platforms")}</th>
                  <th>{t("common.status")}</th>
                  <th>{t("evaluations.beforeCol")}</th>
                  <th>{t("evaluations.afterCol")}</th>
                  <th>{t("evaluations.upliftCol")}</th>
                  <th>{t("common.updatedAt")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(ev => {
                  const status = ev.status ?? "awaiting_submission";
                  const delta = ev.accuracyDelta;
                  return (
                    <tr key={ev.id}>
                      <td>
                        <Link
                          className="oe-link-text"
                          style={{ fontSize: 13.5 }}
                          to={`/evaluations/${ev.id}`}
                        >
                          {ev.name}
                        </Link>
                        {ev.errorMessage && (
                          <div
                            style={{
                              color: "#dc2626",
                              fontSize: 12,
                              marginTop: 3,
                            }}
                          >
                            {ev.errorMessage}
                          </div>
                        )}
                      </td>
                      <td>{ev.datasetName}</td>
                      <td>
                        <div>{ev.platformName}</div>
                        <div className="oe-muted" style={{ fontSize: 11.5 }}>
                          {t(`modes.${ev.integrationMode ?? "http_sync"}`)}
                        </div>
                      </td>
                      <td>
                        <Badge tone={statusBadgeTone(status)}>
                          {t(`statuses.${status}`)}
                        </Badge>
                      </td>
                      <td className="oe-mono">{formatPct(ev.beforeAccuracy)}</td>
                      <td className="oe-mono">
                        <strong>{formatPct(ev.afterAccuracy)}</strong>
                      </td>
                      <td>
                        {delta !== null && delta !== undefined ? (
                          <Badge
                            tone={
                              delta > 0
                                ? "success"
                                : delta < 0
                                  ? "danger"
                                  : "neutral"
                            }
                          >
                            {formatSignedPct(delta)}
                          </Badge>
                        ) : (
                          "—"
                        )}
                      </td>
                      <td className="oe-muted">
                        {formatDateTime(ev.updatedAt)}
                      </td>
                      <td>
                        <div className="oe-inline-row">
                          {ev.reportId && (
                            <Link
                              className="oe-btn oe-btn-sm oe-btn-primary"
                              to={`/reports/${ev.reportId}`}
                            >
                              <FileCheck size={12} />
                              <span>{t("evaluations.viewReport")}</span>
                            </Link>
                          )}
                          <Link
                            className="oe-btn oe-btn-sm"
                            to={`/evaluations/${ev.id}`}
                          >
                            {t("evaluations.detailBtn")}
                          </Link>
                          {isHttpMode(ev.integrationMode) && (
                            <button
                              className="oe-btn oe-btn-sm"
                              disabled={ev.status === "running"}
                              onClick={() => handleRerun(ev)}
                              type="button"
                            >
                              <Play size={12} />
                              <span>{t("evaluations.rerunBtn")}</span>
                            </button>
                          )}
                          <button
                            className="oe-btn oe-btn-sm oe-btn-danger"
                            onClick={() => handleDelete(ev)}
                            type="button"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        onClose={() => setCreateOpen(false)}
        open={createOpen}
        title={t("evaluations.createTitle")}
      >
        <form className="oe-form-grid" onSubmit={handleCreate}>
          <div className="oe-field">
            <label className="oe-label" htmlFor="ev-name">
              {t("common.name")}
            </label>
            <input
              autoFocus
              className="oe-input"
              id="ev-name"
              maxLength={32}
              onChange={e => setName(e.target.value)}
              placeholder={t("evaluations.namePlaceholder")}
              required
              value={name}
            />
          </div>

          <div className="oe-field">
            <label className="oe-label" htmlFor="ev-ds">
              {t("evaluations.selectDataset")}
            </label>
            <select
              className="oe-select"
              id="ev-ds"
              onChange={e => setDatasetId(e.target.value)}
              required
              value={datasetId}
            >
              <option disabled value="">
                -- {t("evaluations.selectDataset")} --
              </option>
              {datasets.map(ds => (
                <option key={ds.id} value={ds.id}>
                  {ds.name} ({ds.fileCount ?? 0} files, {ds.questionCount ?? 0}{" "}
                  questions)
                </option>
              ))}
            </select>
          </div>

          <div className="oe-field">
            <label className="oe-label" htmlFor="ev-plat">
              {t("evaluations.selectPlatform")}
            </label>
            <select
              className="oe-select"
              id="ev-plat"
              onChange={e => setPlatformId(e.target.value)}
              required
              value={platformId}
            >
              <option disabled value="">
                -- {t("evaluations.selectPlatform")} --
              </option>
              {platforms.map(p => (
                <option key={p.id} value={p.id}>
                  {p.name} ({t(`modes.${p.integrationMode ?? "http_sync"}`)})
                </option>
              ))}
            </select>
          </div>

          <div className="oe-field">
            <label className="oe-label" htmlFor="ev-desc">
              {t("common.description")} ({t("common.optional")})
            </label>
            <textarea
              className="oe-textarea"
              id="ev-desc"
              maxLength={1024}
              onChange={e => setDescription(e.target.value)}
              value={description}
            />
          </div>

          <div className="oe-modal-foot">
            <button
              className="oe-btn"
              onClick={() => setCreateOpen(false)}
              type="button"
            >
              {t("common.cancel")}
            </button>
            <button
              className="oe-btn oe-btn-primary"
              disabled={
                submitting || !name.trim() || !datasetId || !platformId
              }
              type="submit"
            >
              {t("common.create")}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
