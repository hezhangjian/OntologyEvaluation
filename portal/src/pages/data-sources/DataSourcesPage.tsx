import { useCallback, useEffect, useState } from "react";
import { deleteDataSource, listDataSources } from "@ontology-evaluation/api/client";
import { DataSourceType, type DataSource } from "@ontology-evaluation/api/types";
import { HardDrive, Pencil, Plus, Table2, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DataSourceFormModal } from "./DataSourceFormModal";
import { DataSourceTablesModal } from "./DataSourceTablesModal";
import {
  extractDataSourceApiError,
  resolveDataSourceEndpointSummary,
} from "./data-source-utils";
import "./DataSourcesPage.css";

export function DataSourcesPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<DataSource[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [modalState, setModalState] = useState<{
    open: boolean;
    editing: DataSource | null;
  }>({ open: false, editing: null });
  const [browsingTablesFor, setBrowsingTablesFor] = useState<DataSource | null>(
    null,
  );

  const loadDataSources = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listDataSources();
      const nextItems = page.items ?? [];
      setItems(nextItems);
      setTotal(page.total ?? nextItems.length);
    } catch (err) {
      setError(extractDataSourceApiError(err, t("dataSources.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadDataSources();
  }, [loadDataSources]);

  const openCreate = () => {
    setModalState({ open: true, editing: null });
  };

  const openEdit = (source: DataSource) => {
    setModalState({ open: true, editing: source });
  };

  const closeFormModal = () => {
    setModalState({ open: false, editing: null });
  };

  const handleDelete = async (source: DataSource) => {
    if (
      !source.id ||
      !window.confirm(
        t("dataSources.deleteConfirm", { name: source.name ?? source.id }),
      )
    ) {
      return;
    }

    setError(null);
    try {
      await deleteDataSource(source.id);
      await loadDataSources();
    } catch (err) {
      setError(extractDataSourceApiError(err, t("dataSources.deleteError")));
    }
  };

  return (
    <div className="data-sources-page">
      <div className="data-sources-toolbar">
        <span className="data-sources-count">
          {!loading ? t("dataSources.count", { count: total }) : ""}
        </span>
        <button
          className="data-sources-btn data-sources-btn-primary"
          onClick={openCreate}
          type="button"
        >
          <Plus aria-hidden="true" size={15} />
          <span>{t("dataSources.createAction")}</span>
        </button>
      </div>

      {error && (
        <div className="data-sources-error" role="alert">
          <span>{error}</span>
          <button
            className="data-sources-btn data-sources-btn-secondary"
            onClick={() => void loadDataSources()}
            type="button"
          >
            {t("dataSources.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="data-sources-state">{t("dataSources.loading")}</div>
      ) : items.length === 0 ? (
        <div className="data-sources-empty">
          <span>{t("dataSources.empty")}</span>
          <button
            className="data-sources-btn data-sources-btn-secondary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("dataSources.createAction")}</span>
          </button>
        </div>
      ) : (
        <ul className="data-sources-grid">
          {items.map((source) => {
            const typeLabel =
              source.type === DataSourceType.mysql
                ? t("dataSources.types.mysql")
                : t("dataSources.types.postgresql");
            const endpointSummary = resolveDataSourceEndpointSummary(source);
            const subtitle = [typeLabel, endpointSummary]
              .filter(Boolean)
              .join(" · ");

            return (
              <li className="data-source-card" key={source.id}>
                <div className="data-source-card-header">
                  <div className="data-source-card-identity">
                    <span className="data-source-card-icon">
                      <HardDrive aria-hidden="true" size={15} />
                    </span>
                    <div className="data-source-card-titles">
                      <span
                        className="data-source-card-name"
                        title={source.name}
                      >
                        {source.name}
                      </span>
                      {subtitle && (
                        <span
                          className="data-source-card-subtitle"
                          title={subtitle}
                        >
                          {subtitle}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="data-source-card-actions">
                    <button
                      aria-label={t("dataSources.browseTablesAction")}
                      className="data-sources-icon-btn"
                      onClick={() => setBrowsingTablesFor(source)}
                      title={t("dataSources.browseTablesAction")}
                      type="button"
                    >
                      <Table2 aria-hidden="true" size={14} />
                    </button>
                    <button
                      aria-label={t("dataSources.editAction")}
                      className="data-sources-icon-btn"
                      onClick={() => openEdit(source)}
                      title={t("dataSources.editAction")}
                      type="button"
                    >
                      <Pencil aria-hidden="true" size={14} />
                    </button>
                    <button
                      aria-label={t("dataSources.deleteAction")}
                      className="data-sources-icon-btn is-danger"
                      onClick={() => void handleDelete(source)}
                      title={t("dataSources.deleteAction")}
                      type="button"
                    >
                      <Trash2 aria-hidden="true" size={14} />
                    </button>
                  </div>
                </div>

                <p
                  className={
                    source.description
                      ? "data-source-card-desc"
                      : "data-source-card-desc is-empty"
                  }
                >
                  {source.description || t("dataSources.noDescription")}
                </p>
              </li>
            );
          })}
        </ul>
      )}

      {modalState.open && (
        <DataSourceFormModal
          initial={modalState.editing}
          key={modalState.editing?.id ?? "new"}
          onClose={closeFormModal}
          onSaved={async () => {
            closeFormModal();
            await loadDataSources();
          }}
        />
      )}

      {browsingTablesFor && (
        <DataSourceTablesModal
          dataSource={browsingTablesFor}
          onClose={() => setBrowsingTablesFor(null)}
        />
      )}
    </div>
  );
}
