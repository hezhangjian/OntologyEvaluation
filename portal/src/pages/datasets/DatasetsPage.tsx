import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import {
  createDataset,
  deleteDataset,
  listDatasets,
  updateDataset,
} from "@ontology-evaluation/api/client";
import type { Dataset } from "@ontology-evaluation/api/types";
import { Database, Pencil, Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { DatasetFormModal, type DatasetFormValues } from "./DatasetFormModal";
import { extractDatasetApiError } from "./dataset-utils";
import "./DatasetsPage.css";

interface DatasetDraftTarget {
  id?: string;
  values: DatasetFormValues;
}

export function DatasetsPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [items, setItems] = useState<Dataset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draftTarget, setDraftTarget] = useState<DatasetDraftTarget | null>(
    null,
  );

  const loadDatasets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listDatasets();
      const nextItems = page.items ?? [];
      setItems(nextItems);
      setTotal(page.total ?? nextItems.length);
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDatasets();
  }, [loadDatasets]);

  const openCreate = () => {
    setDraftTarget({
      values: { name: "", description: "" },
    });
  };

  const openEdit = (dataset: Dataset) => {
    setDraftTarget({
      id: dataset.id,
      values: {
        name: dataset.name ?? "",
        description: dataset.description ?? "",
      },
    });
  };

  const handleSave = async (values: DatasetFormValues) => {
    if (!draftTarget) {
      return;
    }

    if (draftTarget.id) {
      await updateDataset(draftTarget.id, values);
      setDraftTarget(null);
      await loadDatasets();
      return;
    }

    const created = await createDataset(values);
    setDraftTarget(null);
    if (created.id) {
      navigate(`/datasets/${created.id}`);
      return;
    }
    await loadDatasets();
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
      setError(extractDatasetApiError(err, t("datasets.deleteError")));
    }
  };

  const handleCardKeyDown = (
    event: KeyboardEvent<HTMLLIElement>,
    datasetId?: string,
  ) => {
    if (!datasetId) {
      return;
    }
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigate(`/datasets/${datasetId}`);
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
            <li
              className="dataset-card is-clickable"
              key={dataset.id}
              onClick={() => {
                if (dataset.id) {
                  navigate(`/datasets/${dataset.id}`);
                }
              }}
              onKeyDown={(event) => handleCardKeyDown(event, dataset.id)}
              role="link"
              tabIndex={0}
            >
              <div className="dataset-card-header">
                <div className="dataset-card-identity">
                  <span className="dataset-card-icon">
                    <Database aria-hidden="true" size={17} />
                  </span>
                  <span className="dataset-card-name" title={dataset.name}>
                    {dataset.name}
                  </span>
                </div>
                <div
                  className="dataset-card-actions"
                  onClick={(event) => event.stopPropagation()}
                >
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

              <div className="dataset-card-footer">
                <span>
                  {t("datasets.summaryCounts", {
                    documentCount: dataset.documentCount ?? 0,
                    tableCount: dataset.tableCount ?? 0,
                    qaPairCount: dataset.qaPairCount ?? 0,
                  })}
                </span>
              </div>
            </li>
          ))}
        </ul>
      )}

      {draftTarget && (
        <DatasetFormModal
          initialValues={draftTarget.values}
          isEdit={Boolean(draftTarget.id)}
          onClose={() => setDraftTarget(null)}
          onSave={handleSave}
        />
      )}
    </div>
  );
}
