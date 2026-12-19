import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type KeyboardEvent,
} from "react";
import {
  cloneDataset,
  createDataset,
  createSampleDataset,
  deleteDataset,
  exportDatasetBundle,
  importDatasetBundle,
  listDatasets,
  updateDataset,
} from "@ontology-evaluation/api/client";
import {
  SampleDatasetTemplate,
  type Dataset,
  type DatasetBundle,
} from "@ontology-evaluation/api/types";
import {
  Copy,
  Database,
  Download,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router";
import { Select } from "@/components/select/Select";
import { useToast } from "@/context/ToastContext";
import { DatasetFormModal, type DatasetFormValues } from "./DatasetFormModal";
import {
  buildExportFilePrefix,
  extractDatasetApiError,
  triggerTextDownload,
} from "./dataset-utils";
import "./DatasetsPage.css";

interface DatasetDraftTarget {
  id?: string;
  values: DatasetFormValues;
}

export function DatasetsPage() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const navigate = useNavigate();
  const bundleInputRef = useRef<HTMLInputElement | null>(null);

  const [items, setItems] = useState<Dataset[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [sampleTemplate, setSampleTemplate] = useState<SampleDatasetTemplate>(
    SampleDatasetTemplate.sales_orders,
  );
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

  const sampleOptions = [
    {
      label: t("datasets.seedSalesBtn"),
      value: SampleDatasetTemplate.sales_orders,
    },
    {
      label: t("datasets.seedWeldBtn"),
      value: SampleDatasetTemplate.x200_weld,
    },
    {
      label: t("datasets.seedSupplyChainBtn"),
      value: SampleDatasetTemplate.supply_chain,
    },
    {
      label: t("datasets.seedHealthcareBtn"),
      value: SampleDatasetTemplate.healthcare_clinical,
    },
    {
      label: t("datasets.seedFinancialBtn"),
      value: SampleDatasetTemplate.financial_risk,
    },
    {
      label: t("datasets.seedDataGovernanceBtn"),
      value: SampleDatasetTemplate.data_governance,
    },
  ] as const;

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

  const handleSeedSample = async () => {
    if (seeding) return;
    setSeeding(true);
    setError(null);
    try {
      const created = await createSampleDataset({ template: sampleTemplate });
      pushToast(t("datasets.sampleLoaded"), "success");
      if (created.id) {
        navigate(`/datasets/${created.id}`);
        return;
      }
      await loadDatasets();
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.saveError")));
    } finally {
      setSeeding(false);
    }
  };

  const handleImportBundleChange = async (
    event: ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setError(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as DatasetBundle;
      const imported = await importDatasetBundle(parsed);
      pushToast(t("datasets.bundleImported"), "success");
      if (imported.id) {
        navigate(`/datasets/${imported.id}`);
        return;
      }
      await loadDatasets();
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.saveError")));
    }
  };

  const handleExportBundle = async (dataset: Dataset) => {
    if (!dataset.id) return;
    setError(null);
    try {
      const bundle = await exportDatasetBundle(dataset.id);
      const prefix = buildExportFilePrefix(dataset.name, dataset.id);
      triggerTextDownload(
        `${prefix}-bundle.json`,
        `${JSON.stringify(bundle, null, 2)}\n`,
        "application/json;charset=utf-8",
      );
      pushToast(t("datasets.bundleExported"), "success");
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.loadError")));
    }
  };

  const handleClone = async (dataset: Dataset) => {
    if (!dataset.id) return;
    setError(null);
    try {
      await cloneDataset(dataset.id, {});
      pushToast(t("datasets.clonedToast"), "success");
      await loadDatasets();
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.saveError")));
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

        <div className="datasets-toolbar-actions">
          <div style={{ width: 220 }}>
            <Select
              disabled={seeding}
              id="dataset-sample-select"
              onChange={setSampleTemplate}
              options={sampleOptions}
              value={sampleTemplate}
            />
          </div>
          <button
            className="datasets-btn datasets-btn-secondary"
            disabled={seeding}
            onClick={() => void handleSeedSample()}
            type="button"
          >
            <Sparkles aria-hidden="true" size={14} />
            <span>{t("datasets.seedSampleAction")}</span>
          </button>

          <input
            accept=".json,application/json"
            hidden
            onChange={(event) => void handleImportBundleChange(event)}
            ref={bundleInputRef}
            type="file"
          />
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => bundleInputRef.current?.click()}
            type="button"
          >
            <Upload aria-hidden="true" size={14} />
            <span>{t("datasets.importBundleBtn")}</span>
          </button>

          <button
            className="datasets-btn datasets-btn-primary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("datasets.createAction")}</span>
          </button>
        </div>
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
          <div className="datasets-toolbar-actions">
            <button
              className="datasets-btn datasets-btn-secondary"
              disabled={seeding}
              onClick={() => void handleSeedSample()}
              type="button"
            >
              <Sparkles aria-hidden="true" size={14} />
              <span>{t("datasets.seedSampleAction")}</span>
            </button>
            <button
              className="datasets-btn datasets-btn-primary"
              onClick={openCreate}
              type="button"
            >
              <Plus aria-hidden="true" size={15} />
              <span>{t("datasets.createAction")}</span>
            </button>
          </div>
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
                    aria-label={t("datasets.exportBundleBtn")}
                    className="datasets-icon-btn"
                    onClick={() => void handleExportBundle(dataset)}
                    title={t("datasets.exportBundleBtn")}
                    type="button"
                  >
                    <Download aria-hidden="true" size={14} />
                  </button>
                  <button
                    aria-label={t("datasets.cloneBtn")}
                    className="datasets-icon-btn"
                    onClick={() => void handleClone(dataset)}
                    title={t("datasets.cloneBtn")}
                    type="button"
                  >
                    <Copy aria-hidden="true" size={14} />
                  </button>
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
