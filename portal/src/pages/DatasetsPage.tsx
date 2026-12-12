import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createDataset,
  deleteDataset,
  listDatasets,
} from "@ontology-evaluation/api/client";
import type { Dataset } from "@ontology-evaluation/api/types";
import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Badge, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { extractApiError, formatDateTime } from "@/lib/format";

export function DatasetsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Dataset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listDatasets({ limit: 200 });
      setItems(res.items ?? []);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSubmitting(true);
    setError(null);
    try {
      const created = await createDataset({
        name: name.trim(),
        description: description.trim() || undefined,
      });
      setCreateOpen(false);
      setName("");
      setDescription("");
      navigate(`/datasets/${created.id}`);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (ds: Dataset) => {
    if (!ds.id || !window.confirm(t("common.confirmDelete"))) return;
    try {
      await deleteDataset(ds.id);
      void load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("nav.datasets")}</h1>
          <p className="oe-page-subtitle">{t("datasets.subtitle")}</p>
        </div>
        <div className="oe-header-actions">
          <button
            className="oe-btn oe-btn-primary"
            onClick={() => setCreateOpen(true)}
            type="button"
          >
            <Plus size={15} />
            <span>{t("datasets.newBtn")}</span>
          </button>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <section className="oe-card">
        {loading ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : items.length === 0 ? (
          <div className="oe-empty">{t("common.noData")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("common.description")}</th>
                  <th>{t("datasets.filesCount")}</th>
                  <th>{t("datasets.questionsCount")}</th>
                  <th>{t("common.updatedAt")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(ds => (
                  <tr key={ds.id}>
                    <td>
                      <Link
                        className="oe-link-text"
                        style={{ fontSize: 13.5 }}
                        to={`/datasets/${ds.id}`}
                      >
                        {ds.name}
                      </Link>
                    </td>
                    <td className="oe-muted">{ds.description || "—"}</td>
                    <td>
                      <Badge>{ds.fileCount ?? 0}</Badge>
                    </td>
                    <td>
                      <Badge
                        tone={(ds.questionCount ?? 0) > 0 ? "info" : "warning"}
                      >
                        {ds.questionCount ?? 0}
                      </Badge>
                    </td>
                    <td className="oe-muted">{formatDateTime(ds.updatedAt)}</td>
                    <td>
                      <div className="oe-inline-row">
                        <Link
                          className="oe-btn oe-btn-sm"
                          to={`/datasets/${ds.id}`}
                        >
                          <FolderOpen size={13} />
                          <span>{t("datasets.openBtn")}</span>
                        </Link>
                        <button
                          className="oe-btn oe-btn-sm oe-btn-danger"
                          onClick={() => handleDelete(ds)}
                          type="button"
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <Modal
        onClose={() => setCreateOpen(false)}
        open={createOpen}
        title={t("datasets.createTitle")}
      >
        <form className="oe-form-grid" onSubmit={handleCreate}>
          <div className="oe-field">
            <label className="oe-label" htmlFor="ds-name">
              {t("common.name")}
            </label>
            <input
              autoFocus
              className="oe-input"
              id="ds-name"
              maxLength={32}
              onChange={e => setName(e.target.value)}
              placeholder={t("datasets.namePlaceholder")}
              required
              value={name}
            />
          </div>
          <div className="oe-field">
            <label className="oe-label" htmlFor="ds-desc">
              {t("common.description")} ({t("common.optional")})
            </label>
            <textarea
              className="oe-textarea"
              id="ds-desc"
              maxLength={1024}
              onChange={e => setDescription(e.target.value)}
              placeholder={t("datasets.descPlaceholder")}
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
              disabled={submitting || !name.trim()}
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
