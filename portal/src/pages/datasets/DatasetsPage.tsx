import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  createDataset,
  deleteDataset,
  listDatasets,
  updateDataset,
} from "@ontology-evaluation/api/client";
import type { Dataset } from "@ontology-evaluation/api/types";
import { Database, Pencil, Plus, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./DatasetsPage.css";

interface DatasetDraft {
  id?: string;
  name: string;
  description: string;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function DatasetsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Dataset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<DatasetDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listDatasets();
      const nextItems = page.items ?? [];
      setItems(nextItems);
      setTotal(page.total ?? nextItems.length);
    } catch (err) {
      setError(extractErrorMessage(err, t("datasets.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  const openCreate = () => {
    setFormError(null);
    setDraft({ name: "", description: "" });
  };

  const openEdit = (dataset: Dataset) => {
    setFormError(null);
    setDraft({
      id: dataset.id,
      name: dataset.name ?? "",
      description: dataset.description ?? "",
    });
  };

  const closeModal = () => {
    if (!saving) {
      setDraft(null);
      setFormError(null);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }

    const name = draft.name.trim();
    if (!name) {
      setFormError(t("datasets.nameRequired"));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const description = draft.description.trim();
      if (draft.id) {
        await updateDataset(draft.id, { name, description });
      } else {
        await createDataset({ name, description });
      }
      setDraft(null);
      await loadDatasets();
    } catch (err) {
      setFormError(extractErrorMessage(err, t("datasets.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (dataset: Dataset) => {
    if (
      !dataset.id ||
      !window.confirm(
        t("datasets.deleteConfirm", { name: dataset.name ?? dataset.id }),
      )
    ) {
      return;
    }

    setError(null);
    try {
      await deleteDataset(dataset.id);
      await loadDatasets();
    } catch (err) {
      setError(extractErrorMessage(err, t("datasets.deleteError")));
    }
  };

  return (
    <div className="datasets-page">
      <div className="datasets-toolbar">
        <span className="datasets-count">
          {!loading ? t("datasets.count", { count: total }) : ""}
        </span>
        <button
          className="datasets-btn datasets-btn-primary"
          onClick={openCreate}
          type="button"
        >
          <Plus aria-hidden="true" size={15} />
          <span>{t("datasets.createAction")}</span>
        </button>
      </div>

      {error && (
        <div className="datasets-error" role="alert">
          <span>{error}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => void loadDatasets()}
            type="button"
          >
            {t("datasets.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="datasets-state">{t("datasets.loading")}</div>
      ) : items.length === 0 ? (
        <div className="datasets-empty">
          <span>{t("datasets.empty")}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("datasets.createAction")}</span>
          </button>
        </div>
      ) : (
        <ul className="datasets-grid">
          {items.map((dataset) => (
            <li className="dataset-card" key={dataset.id}>
              <div className="dataset-card-header">
                <div className="dataset-card-identity">
                  <span className="dataset-card-icon">
                    <Database aria-hidden="true" size={15} />
                  </span>
                  <span className="dataset-card-name" title={dataset.name}>
                    {dataset.name}
                  </span>
                </div>
                <div className="dataset-card-actions">
                  <button
                    aria-label={t("datasets.editAction")}
                    className="datasets-icon-btn"
                    onClick={() => openEdit(dataset)}
                    title={t("datasets.editAction")}
                    type="button"
                  >
                    <Pencil aria-hidden="true" size={14} />
                  </button>
                  <button
                    aria-label={t("datasets.deleteAction")}
                    className="datasets-icon-btn is-danger"
                    onClick={() => void handleDelete(dataset)}
                    title={t("datasets.deleteAction")}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" size={14} />
                  </button>
                </div>
              </div>

              <p
                className={
                  dataset.description
                    ? "dataset-card-desc"
                    : "dataset-card-desc is-empty"
                }
              >
                {dataset.description || t("datasets.noDescription")}
              </p>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <div
          className="datasets-modal-backdrop"
          onClick={closeModal}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="datasets-modal-header">
              <h2 className="datasets-modal-title">
                {draft.id ? t("datasets.editTitle") : t("datasets.createTitle")}
              </h2>
              <button
                aria-label={t("datasets.cancel")}
                className="datasets-icon-btn"
                disabled={saving}
                onClick={closeModal}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            <form className="datasets-form" onSubmit={handleSubmit}>
              {formError && (
                <div className="datasets-error" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              <label className="datasets-field">
                <span className="datasets-label">
                  {t("datasets.nameLabel")}
                </span>
                <input
                  autoFocus
                  className="datasets-input"
                  disabled={saving}
                  maxLength={32}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                  placeholder={t("datasets.namePlaceholder")}
                  required
                  value={draft.name}
                />
              </label>

              <label className="datasets-field">
                <span className="datasets-label">
                  {t("datasets.descriptionLabel")}
                </span>
                <textarea
                  className="datasets-textarea"
                  disabled={saving}
                  maxLength={1024}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                  placeholder={t("datasets.descriptionPlaceholder")}
                  value={draft.description}
                />
              </label>

              <div className="datasets-modal-actions">
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={saving}
                  onClick={closeModal}
                  type="button"
                >
                  {t("datasets.cancel")}
                </button>
                <button
                  className="datasets-btn datasets-btn-primary"
                  disabled={saving}
                  type="submit"
                >
                  {saving ? t("datasets.saving") : t("datasets.save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
