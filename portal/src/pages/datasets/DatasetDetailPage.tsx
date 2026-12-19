import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ApiError,
  exportDatasetBundle,
  getDataset,
  listDatasetDocuments,
  listDatasetQaPairs,
  updateDataset,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  DatasetDocument,
  DatasetQaPair,
} from "@ontology-evaluation/api/types";
import {
  ArrowLeft,
  Camera,
  Database,
  Download,
  FileDown,
  FileText,
  MessageSquareText,
  Pencil,
  Table2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { useToast } from "@/context/ToastContext";
import { buildDatasetSpecMarkdown } from "@/lib/dataset-spec-export";
import { DatasetDocumentsTab } from "./DatasetDocumentsTab";
import { DatasetFormModal, type DatasetFormValues } from "./DatasetFormModal";
import { DatasetQaGeneratorModal } from "./DatasetQaGeneratorModal";
import { DatasetQaPairsTab } from "./DatasetQaPairsTab";
import { DatasetSnapshotsModal } from "./DatasetSnapshotsModal";
import { DatasetTablesTab } from "./DatasetTablesTab";
import {
  buildExportFilePrefix,
  extractDatasetApiError,
  triggerTextDownload,
} from "./dataset-utils";
import "./DatasetsPage.css";

type DatasetDetailTabKey = "documents" | "tables" | "qaPairs";

export function DatasetDetailPage() {
  const { datasetId = "" } = useParams();
  const { t } = useTranslation();
  const { pushToast } = useToast();

  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<DatasetDetailTabKey>("documents");
  const [editOpen, setEditOpen] = useState(false);
  const [snapshotsOpen, setSnapshotsOpen] = useState(false);
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [refreshSeq, setRefreshSeq] = useState(0);

  const breadcrumbItems = useMemo(
    () => [
      { label: t("nav.datasets"), href: "/datasets" },
      { label: dataset?.name || datasetId },
    ],
    [dataset?.name, datasetId, t],
  );
  usePageBreadcrumbs(breadcrumbItems);

  const loadDataset = useCallback(async () => {
    if (!datasetId) {
      return;
    }
    setError(null);
    setNotFound(false);
    try {
      const data = await getDataset(datasetId);
      setDataset(data);
      setRefreshSeq((n) => n + 1);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotFound(true);
        setDataset(null);
      } else {
        setError(extractDatasetApiError(err, t("datasets.detailLoadError")));
      }
    } finally {
      setLoading(false);
    }
  }, [datasetId, t]);

  useEffect(() => {
    setLoading(true);
    void loadDataset();
  }, [loadDataset]);

  const handleSaveMeta = async (values: DatasetFormValues) => {
    if (!datasetId) {
      return;
    }
    const updated = await updateDataset(datasetId, values);
    setDataset(updated);
    setEditOpen(false);
  };

  const handleExportBundle = async () => {
    if (!dataset?.id) return;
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
      setError(extractDatasetApiError(err, t("datasets.detailLoadError")));
    }
  };

  const handleExportSpec = async () => {
    if (!dataset?.id) return;
    try {
      const allDocs: DatasetDocument[] = [];
      let docOffset = 0;
      while (true) {
        const page = await listDatasetDocuments(dataset.id, {
          limit: 200,
          offset: docOffset,
        });
        const batch = page.items ?? [];
        allDocs.push(...batch);
        docOffset += batch.length;
        if (batch.length === 0 || docOffset >= (page.total ?? allDocs.length)) {
          break;
        }
      }

      const allQa: DatasetQaPair[] = [];
      let qaOffset = 0;
      while (true) {
        const page = await listDatasetQaPairs(dataset.id, {
          limit: 200,
          offset: qaOffset,
        });
        const batch = page.items ?? [];
        allQa.push(...batch);
        qaOffset += batch.length;
        if (batch.length === 0 || qaOffset >= (page.total ?? allQa.length)) {
          break;
        }
      }

      const md = buildDatasetSpecMarkdown(dataset, allDocs, allQa);
      const prefix = buildExportFilePrefix(dataset.name, dataset.id);
      triggerTextDownload(
        `${prefix}-spec.md`,
        md,
        "text/markdown;charset=utf-8",
      );
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.detailLoadError")));
    }
  };

  if (loading && !dataset) {
    return (
      <div className="datasets-page">
        <div className="datasets-state">{t("datasets.loading")}</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="datasets-page">
        <div className="datasets-empty">
          <span>{t("datasets.notFound")}</span>
          <Link className="datasets-btn datasets-btn-secondary" to="/datasets">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("datasets.backToList")}</span>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="datasets-page">
      {error && (
        <div className="datasets-error" role="alert">
          <span>{error}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => void loadDataset()}
            type="button"
          >
            {t("datasets.retry")}
          </button>
        </div>
      )}

      {dataset && (
        <>
          <div className="dataset-detail-header">
            <div className="dataset-detail-identity">
              <span className="dataset-detail-icon">
                <Database aria-hidden="true" size={18} />
              </span>
              <div className="dataset-detail-titles">
                <h1 className="dataset-detail-title">{dataset.name}</h1>
                <p
                  className={
                    dataset.description
                      ? "dataset-detail-desc"
                      : "dataset-detail-desc is-empty"
                  }
                >
                  {dataset.description || t("datasets.noDescription")}
                </p>
              </div>
            </div>

            <div className="datasets-toolbar-actions">
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={() => setSnapshotsOpen(true)}
                type="button"
              >
                <Camera aria-hidden="true" size={14} />
                <span>{t("datasets.snapshotsBtn")}</span>
              </button>
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={() => void handleExportSpec()}
                type="button"
              >
                <FileDown aria-hidden="true" size={14} />
                <span>{t("datasets.exportSpecBtn")}</span>
              </button>
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={() => void handleExportBundle()}
                type="button"
              >
                <Download aria-hidden="true" size={14} />
                <span>{t("datasets.exportBundleBtn")}</span>
              </button>
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={() => setEditOpen(true)}
                type="button"
              >
                <Pencil aria-hidden="true" size={14} />
                <span>{t("datasets.editAction")}</span>
              </button>
            </div>
          </div>

          <div className="datasets-tabs" role="tablist">
            <button
              aria-selected={activeTab === "documents"}
              className={
                activeTab === "documents"
                  ? "datasets-tab is-active"
                  : "datasets-tab"
              }
              onClick={() => setActiveTab("documents")}
              role="tab"
              type="button"
            >
              <FileText aria-hidden="true" size={15} />
              <span>{t("datasets.documents.tabLabel")}</span>
              <span className="datasets-tab-badge">
                {dataset.documentCount ?? 0}
              </span>
            </button>

            <button
              aria-selected={activeTab === "tables"}
              className={
                activeTab === "tables"
                  ? "datasets-tab is-active"
                  : "datasets-tab"
              }
              onClick={() => setActiveTab("tables")}
              role="tab"
              type="button"
            >
              <Table2 aria-hidden="true" size={15} />
              <span>{t("datasets.tables.tabLabel")}</span>
              <span className="datasets-tab-badge">
                {dataset.tableCount ?? 0}
              </span>
            </button>

            <button
              aria-selected={activeTab === "qaPairs"}
              className={
                activeTab === "qaPairs"
                  ? "datasets-tab is-active"
                  : "datasets-tab"
              }
              onClick={() => setActiveTab("qaPairs")}
              role="tab"
              type="button"
            >
              <MessageSquareText aria-hidden="true" size={15} />
              <span>{t("datasets.qaPairs.tabLabel")}</span>
              <span className="datasets-tab-badge">
                {dataset.qaPairCount ?? 0}
              </span>
            </button>
          </div>

          {activeTab === "documents" ? (
            <DatasetDocumentsTab
              datasetId={datasetId}
              onChanged={() => void loadDataset()}
              refreshSeq={refreshSeq}
            />
          ) : activeTab === "tables" ? (
            <DatasetTablesTab
              datasetId={datasetId}
              onChanged={() => void loadDataset()}
            />
          ) : (
            <DatasetQaPairsTab
              datasetId={datasetId}
              datasetName={dataset.name}
              onChanged={() => void loadDataset()}
              onOpenGenerator={() => setGeneratorOpen(true)}
              refreshSeq={refreshSeq}
            />
          )}
        </>
      )}

      {editOpen && dataset && (
        <DatasetFormModal
          initialValues={{
            name: dataset.name ?? "",
            description: dataset.description ?? "",
          }}
          isEdit
          onClose={() => setEditOpen(false)}
          onSave={handleSaveMeta}
        />
      )}

      <DatasetSnapshotsModal
        datasetId={datasetId}
        onClose={() => setSnapshotsOpen(false)}
        onRestored={(restored) => {
          setDataset(restored);
          setRefreshSeq((n) => n + 1);
        }}
        open={snapshotsOpen}
      />

      <DatasetQaGeneratorModal
        datasetId={datasetId}
        onAdded={(addedCount) => {
          pushToast(
            t("datasets.genAddedToast", { count: addedCount }),
            "success",
          );
          setActiveTab("qaPairs");
          void loadDataset();
        }}
        onClose={() => setGeneratorOpen(false)}
        open={generatorOpen}
      />
    </div>
  );
}
