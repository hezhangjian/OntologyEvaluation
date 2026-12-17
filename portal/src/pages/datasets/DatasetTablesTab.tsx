import { useCallback, useEffect, useRef, useState } from "react";
import {
  deleteDatasetTable,
  listDataSourceTables,
  listDatasetTables,
} from "@ontology-evaluation/api/client";
import {
  DataSourceTableType,
  DataSourceType,
  type DataSourceTable,
  type DatasetTable,
} from "@ontology-evaluation/api/types";
import { Eye, HardDrive, Plus, Table2, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { DatasetTablePickerModal } from "./DatasetTablePickerModal";
import { extractDatasetApiError, formatTimestamp } from "./dataset-utils";

const PAGE_SIZE = 50;

export interface DatasetTablesTabProps {
  datasetId: string;
  onChanged: () => void;
}

export function DatasetTablesTab({
  datasetId,
  onChanged,
}: DatasetTablesTabProps) {
  const { t, i18n } = useTranslation();

  const [items, setItems] = useState<DatasetTable[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);

  const [inspectingTable, setInspectingTable] = useState<DatasetTable | null>(
    null,
  );
  const [liveTableMeta, setLiveTableMeta] = useState<DataSourceTable | null>(
    null,
  );
  const [liveMetaMissing, setLiveMetaMissing] = useState(false);
  const [loadingLiveMeta, setLoadingLiveMeta] = useState(false);
  const [liveMetaError, setLiveMetaError] = useState<string | null>(null);
  const liveMetaReqIdRef = useRef(0);

  const loadTables = useCallback(
    async (targetOffset: number) => {
      setLoading(true);
      setError(null);
      try {
        const page = await listDatasetTables(datasetId, {
          limit: PAGE_SIZE,
          offset: targetOffset,
        });
        const nextItems = page.items ?? [];
        const nextTotal = page.total ?? nextItems.length;
        if (nextItems.length === 0 && targetOffset > 0 && nextTotal > 0) {
          const fallbackOffset = Math.max(0, targetOffset - PAGE_SIZE);
          setOffset(fallbackOffset);
          return;
        }
        setItems(nextItems);
        setTotal(nextTotal);
      } catch (err) {
        setError(extractDatasetApiError(err, t("datasets.tables.loadError")));
      } finally {
        setLoading(false);
      }
    },
    [datasetId, t],
  );

  useEffect(() => {
    void loadTables(offset);
  }, [loadTables, offset]);

  const fetchLiveColumns = useCallback(
    async (target: DatasetTable) => {
      if (!target.dataSourceId) {
        return;
      }
      const reqId = liveMetaReqIdRef.current + 1;
      liveMetaReqIdRef.current = reqId;

      setLoadingLiveMeta(true);
      setLiveMetaError(null);
      setLiveMetaMissing(false);
      setLiveTableMeta(null);
      try {
        const discovered = await listDataSourceTables(target.dataSourceId);
        if (liveMetaReqIdRef.current !== reqId) {
          return;
        }
        const match = (discovered.items ?? []).find(
          (item) =>
            item.schemaName === target.schemaName &&
            item.tableName === target.tableName,
        );
        if (!match) {
          setLiveMetaMissing(true);
        } else {
          setLiveTableMeta(match);
        }
      } catch (err) {
        if (liveMetaReqIdRef.current !== reqId) {
          return;
        }
        setLiveMetaError(
          extractDatasetApiError(err, t("datasets.tables.columnsLoadError")),
        );
      } finally {
        if (liveMetaReqIdRef.current === reqId) {
          setLoadingLiveMeta(false);
        }
      }
    },
    [t],
  );

  const openInspectColumns = (table: DatasetTable) => {
    setInspectingTable(table);
    void fetchLiveColumns(table);
  };

  const closeInspectColumns = () => {
    liveMetaReqIdRef.current += 1;
    setInspectingTable(null);
    setLiveTableMeta(null);
    setLiveMetaMissing(false);
    setLoadingLiveMeta(false);
    setLiveMetaError(null);
  };

  const handleRemove = async (table: DatasetTable) => {
    const fullName = table.schemaName
      ? `${table.schemaName}.${table.tableName}`
      : (table.tableName ?? table.id ?? "");
    if (
      !table.id ||
      !window.confirm(t("datasets.tables.removeConfirm", { name: fullName }))
    ) {
      return;
    }

    setError(null);
    try {
      await deleteDatasetTable(datasetId, table.id);
      onChanged();
      await loadTables(offset);
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.tables.removeError")));
    }
  };

  const pageStart = total === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + items.length, total);

  return (
    <div className="datasets-tab-panel">
      <div className="datasets-toolbar">
        <span className="datasets-count">
          {!loading ? t("datasets.tables.count", { count: total }) : ""}
        </span>
        <button
          className="datasets-btn datasets-btn-primary"
          onClick={() => setPickerOpen(true)}
          type="button"
        >
          <Plus aria-hidden="true" size={15} />
          <span>{t("datasets.tables.addAction")}</span>
        </button>
      </div>

      {error && (
        <div className="datasets-error" role="alert">
          <span>{error}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => void loadTables(offset)}
            type="button"
          >
            {t("datasets.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="datasets-state">{t("datasets.tables.loading")}</div>
      ) : items.length === 0 ? (
        <div className="datasets-empty">
          <span>{t("datasets.tables.empty")}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => setPickerOpen(true)}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("datasets.tables.addAction")}</span>
          </button>
        </div>
      ) : (
        <>
          <div className="datasets-table-wrap">
            <table className="datasets-table">
              <thead>
                <tr>
                  <th>{t("datasets.tables.colTable")}</th>
                  <th>{t("datasets.tables.colDataSource")}</th>
                  <th className="is-compact">
                    {t("datasets.tables.colCreatedAt")}
                  </th>
                  <th className="is-actions">
                    {t("datasets.tables.colActions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((table) => {
                  const fullName = table.schemaName
                    ? `${table.schemaName}.${table.tableName}`
                    : (table.tableName ?? "");
                  const sourceTypeLabel =
                    table.dataSourceType === DataSourceType.mysql
                      ? t("dataSources.types.mysql")
                      : t("dataSources.types.postgresql");

                  return (
                    <tr key={table.id}>
                      <td>
                        <div className="datasets-doc-name-cell">
                          <Table2
                            aria-hidden="true"
                            className="datasets-doc-icon"
                            size={15}
                          />
                          <span
                            className="datasets-doc-filename"
                            title={fullName}
                          >
                            {fullName}
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="datasets-doc-name-cell">
                          <HardDrive
                            aria-hidden="true"
                            className="datasets-doc-icon"
                            size={14}
                          />
                          <span className="datasets-doc-filename">
                            {table.dataSourceName || table.dataSourceId}
                          </span>
                          <span className="datasets-pill-badge">
                            {sourceTypeLabel}
                          </span>
                        </div>
                      </td>
                      <td className="is-compact datasets-cell-muted">
                        {formatTimestamp(table.createdAt, i18n.language)}
                      </td>
                      <td className="is-actions">
                        <div className="datasets-row-actions">
                          <button
                            aria-label={t(
                              "datasets.tables.inspectColumnsAction",
                            )}
                            className="datasets-icon-btn"
                            onClick={() => openInspectColumns(table)}
                            title={t("datasets.tables.inspectColumnsAction")}
                            type="button"
                          >
                            <Eye aria-hidden="true" size={14} />
                          </button>
                          <button
                            aria-label={t("datasets.tables.removeAction")}
                            className="datasets-icon-btn is-danger"
                            onClick={() => void handleRemove(table)}
                            title={t("datasets.tables.removeAction")}
                            type="button"
                          >
                            <Trash2 aria-hidden="true" size={14} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {total > PAGE_SIZE && (
            <div className="datasets-pagination">
              <span className="datasets-cell-muted">
                {t("datasets.paginationInfo", {
                  start: pageStart,
                  end: pageEnd,
                  total,
                })}
              </span>
              <div className="datasets-toolbar-actions">
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  type="button"
                >
                  {t("datasets.paginationPrev")}
                </button>
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                  type="button"
                >
                  {t("datasets.paginationNext")}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {pickerOpen && (
        <DatasetTablePickerModal
          datasetId={datasetId}
          onAdded={async () => {
            setPickerOpen(false);
            onChanged();
            await loadTables(offset);
          }}
          onClose={() => setPickerOpen(false)}
        />
      )}

      {inspectingTable && (
        <div
          className="datasets-modal-backdrop"
          onClick={closeInspectColumns}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal datasets-modal-medium"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="datasets-modal-header">
              <div className="datasets-doc-name-cell">
                <h2 className="datasets-modal-title">
                  {t("datasets.tables.columnsModalTitle", {
                    table: inspectingTable.schemaName
                      ? `${inspectingTable.schemaName}.${inspectingTable.tableName}`
                      : (inspectingTable.tableName ?? ""),
                  })}
                </h2>
                {liveTableMeta && (
                  <span className="datasets-pill-badge">
                    {liveTableMeta.tableType === DataSourceTableType.view
                      ? t("datasets.tables.typeView")
                      : t("datasets.tables.typeTable")}
                  </span>
                )}
              </div>
              <button
                aria-label={t("datasets.close")}
                className="datasets-icon-btn"
                onClick={closeInspectColumns}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            {liveMetaError ? (
              <div className="datasets-error" role="alert">
                <span>{liveMetaError}</span>
                <button
                  className="datasets-btn datasets-btn-secondary"
                  onClick={() => void fetchLiveColumns(inspectingTable)}
                  type="button"
                >
                  {t("datasets.retry")}
                </button>
              </div>
            ) : loadingLiveMeta ? (
              <div className="datasets-state">
                {t("datasets.tables.columnsLoading")}
              </div>
            ) : liveMetaMissing ? (
              <div className="datasets-state">
                {t("datasets.tables.columnsTableMissing")}
              </div>
            ) : (liveTableMeta?.columns?.length ?? 0) === 0 ? (
              <div className="datasets-state">
                {t("datasets.tables.noColumns")}
              </div>
            ) : (
              <div className="datasets-columns-modal-table-wrap">
                <table className="datasets-table">
                  <thead>
                    <tr>
                      <th>{t("datasets.tables.colColumnName")}</th>
                      <th>{t("datasets.tables.colDataType")}</th>
                      <th className="is-compact">
                        {t("datasets.tables.colNullable")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {(liveTableMeta?.columns ?? []).map((col) => (
                      <tr key={col.name}>
                        <td>
                          <span className="datasets-doc-filename">
                            {col.name}
                          </span>
                        </td>
                        <td className="datasets-cell-muted">{col.dataType}</td>
                        <td className="is-compact datasets-cell-muted">
                          {col.nullable
                            ? t("datasets.tables.nullableYes")
                            : t("datasets.tables.nullableNo")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="datasets-modal-actions">
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={closeInspectColumns}
                type="button"
              >
                {t("datasets.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
