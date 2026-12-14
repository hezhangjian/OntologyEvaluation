import { useCallback, useEffect, useMemo, useState } from "react";
import { listDataSourceTables } from "@ontology-evaluation/api/client";
import {
  DataSourceTableType,
  type DataSource,
  type DataSourceTable,
} from "@ontology-evaluation/api/types";
import { Search, Table2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { extractDataSourceApiError } from "./data-source-utils";

export interface DataSourceTablesModalProps {
  dataSource: DataSource;
  onClose: () => void;
}

export function DataSourceTablesModal({
  dataSource,
  onClose,
}: DataSourceTablesModalProps) {
  const { t } = useTranslation();
  const [tables, setTables] = useState<DataSourceTable[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");

  const loadTables = useCallback(async () => {
    if (!dataSource.id) {
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await listDataSourceTables(dataSource.id);
      setTables(res.items ?? []);
    } catch (err) {
      setError(
        extractDataSourceApiError(err, t("dataSources.tables.loadError")),
      );
    } finally {
      setLoading(false);
    }
  }, [dataSource.id, t]);

  useEffect(() => {
    void loadTables();
  }, [loadTables]);

  const filteredTables = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) {
      return tables;
    }
    return tables.filter((table) => {
      const schemaMatch = (table.schemaName ?? "")
        .toLowerCase()
        .includes(needle);
      const tableMatch = (table.tableName ?? "").toLowerCase().includes(needle);
      const columnMatch = (table.columns ?? []).some((col) =>
        (col.name ?? "").toLowerCase().includes(needle),
      );
      return schemaMatch || tableMatch || columnMatch;
    });
  }, [keyword, tables]);

  return (
    <div
      className="data-sources-modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="data-sources-modal data-sources-tables-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="data-sources-modal-header">
          <div className="data-sources-tables-title-wrap">
            <h2 className="data-sources-modal-title">
              {t("dataSources.tables.title", {
                name: dataSource.name ?? dataSource.id ?? "",
              })}
            </h2>
            {!loading && !error && (
              <span className="data-sources-tables-count">
                {t("dataSources.tables.totalCount", { count: tables.length })}
              </span>
            )}
          </div>
          <button
            aria-label={t("dataSources.close")}
            className="data-sources-icon-btn"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        {error && (
          <div className="data-sources-error" role="alert">
            <span>{error}</span>
            <button
              className="data-sources-btn data-sources-btn-secondary"
              onClick={() => void loadTables()}
              type="button"
            >
              {t("dataSources.retry")}
            </button>
          </div>
        )}

        {loading ? (
          <div className="data-sources-state">
            {t("dataSources.tables.loading")}
          </div>
        ) : !error && tables.length === 0 ? (
          <div className="data-sources-empty">
            <span>{t("dataSources.tables.empty")}</span>
          </div>
        ) : (
          !error && (
            <>
              <div className="data-sources-search-wrap">
                <Search
                  aria-hidden="true"
                  className="data-sources-search-icon"
                  size={14}
                />
                <input
                  className="data-sources-input data-sources-search-input"
                  onChange={(event) => setKeyword(event.target.value)}
                  placeholder={t("dataSources.tables.filterPlaceholder")}
                  value={keyword}
                />
              </div>

              {filteredTables.length === 0 ? (
                <div className="data-sources-state">
                  {t("dataSources.tables.filterEmpty")}
                </div>
              ) : (
                <ul className="data-sources-tables-list">
                  {filteredTables.map((table) => {
                    const columns = table.columns ?? [];
                    const fullName = table.schemaName
                      ? `${table.schemaName}.${table.tableName}`
                      : (table.tableName ?? "");

                    return (
                      <li className="data-sources-table-item" key={fullName}>
                        <div className="data-sources-table-item-header">
                          <div className="data-sources-table-item-name">
                            <Table2 aria-hidden="true" size={14} />
                            <span title={fullName}>{fullName}</span>
                          </div>
                          <div className="data-sources-table-item-badges">
                            <span className="data-sources-badge">
                              {table.tableType === DataSourceTableType.view
                                ? t("dataSources.tables.typeView")
                                : t("dataSources.tables.typeTable")}
                            </span>
                            <span className="data-sources-table-col-count">
                              {t("dataSources.tables.columnsCount", {
                                count: columns.length,
                              })}
                            </span>
                          </div>
                        </div>

                        {columns.length > 0 && (
                          <div className="data-sources-columns-chips">
                            {columns.map((column) => (
                              <span
                                className="data-sources-column-chip"
                                key={column.name}
                              >
                                <span className="data-sources-column-name">
                                  {column.name}
                                </span>
                                {column.dataType && (
                                  <span className="data-sources-column-type">
                                    {column.dataType}
                                  </span>
                                )}
                              </span>
                            ))}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )
        )}

        <div className="data-sources-modal-actions data-sources-modal-actions-end">
          <button
            className="data-sources-btn data-sources-btn-secondary"
            onClick={onClose}
            type="button"
          >
            {t("dataSources.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
