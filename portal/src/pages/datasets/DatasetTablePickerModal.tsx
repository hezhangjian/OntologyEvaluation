import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createDatasetTables,
  listDataSourceTables,
  listDataSources,
  listDatasetTables,
} from "@ontology-evaluation/api/client";
import {
  DataSourceTableType,
  DataSourceType,
  type DataSource,
  type DataSourceTable,
} from "@ontology-evaluation/api/types";
import { HardDrive, Search, Table2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { resolveDataSourceEndpointSummary } from "@/pages/data-sources/data-source-utils";
import { extractDatasetApiError } from "./dataset-utils";

export interface DatasetTablePickerModalProps {
  datasetId: string;
  onAdded: () => Promise<void> | void;
  onClose: () => void;
}

const FETCH_PAGE_LIMIT = 200;

function makeTableKey(schemaName?: string, tableName?: string): string {
  return `${schemaName ?? ""}\0${tableName ?? ""}`;
}

async function fetchAllDataSources(): Promise<DataSource[]> {
  const all: DataSource[] = [];
  let offset = 0;
  while (true) {
    const page = await listDataSources({ limit: FETCH_PAGE_LIMIT, offset });
    const batch = page.items ?? [];
    all.push(...batch);
    const total = page.total ?? all.length;
    if (batch.length === 0 || all.length >= total) {
      break;
    }
    offset += batch.length;
  }
  return all;
}

async function fetchAllDatasetTables(datasetId: string) {
  const all = [];
  let offset = 0;
  while (true) {
    const page = await listDatasetTables(datasetId, {
      limit: FETCH_PAGE_LIMIT,
      offset,
    });
    const batch = page.items ?? [];
    all.push(...batch);
    const total = page.total ?? all.length;
    if (batch.length === 0 || all.length >= total) {
      break;
    }
    offset += batch.length;
  }
  return all;
}

export function DatasetTablePickerModal({
  datasetId,
  onAdded,
  onClose,
}: DatasetTablePickerModalProps) {
  const { t } = useTranslation();

  const [dataSources, setDataSources] = useState<DataSource[]>([]);
  const [selectedSourceId, setSelectedSourceId] = useState("");
  const [existingBySource, setExistingBySource] = useState<
    Map<string, Set<string>>
  >(() => new Map());
  const [loadingInit, setLoadingInit] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  const [discoveredTables, setDiscoveredTables] = useState<DataSourceTable[]>(
    [],
  );
  const [loadingTables, setLoadingTables] = useState(false);
  const [tablesError, setTablesError] = useState<string | null>(null);
  const [keyword, setKeyword] = useState("");
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(),
  );
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const discoverReqIdRef = useRef(0);

  const loadInitialContext = useCallback(async () => {
    setLoadingInit(true);
    setInitError(null);
    try {
      const [allSources, existingTables] = await Promise.all([
        fetchAllDataSources(),
        fetchAllDatasetTables(datasetId),
      ]);

      const sources = allSources.filter(
        (item): item is DataSource & { id: string } => Boolean(item.id),
      );
      setDataSources(sources);
      setSelectedSourceId((prev) =>
        prev && sources.some((s) => s.id === prev)
          ? prev
          : (sources[0]?.id ?? ""),
      );

      const map = new Map<string, Set<string>>();
      for (const tbl of existingTables) {
        if (!tbl.dataSourceId) {
          continue;
        }
        let set = map.get(tbl.dataSourceId);
        if (!set) {
          set = new Set();
          map.set(tbl.dataSourceId, set);
        }
        set.add(makeTableKey(tbl.schemaName, tbl.tableName));
      }
      setExistingBySource(map);
    } catch (err) {
      setInitError(extractDatasetApiError(err, t("dataSources.loadError")));
    } finally {
      setLoadingInit(false);
    }
  }, [datasetId, t]);

  useEffect(() => {
    void loadInitialContext();
  }, [loadInitialContext]);

  const loadDiscoveredTables = useCallback(
    async (sourceId: string) => {
      const reqId = discoverReqIdRef.current + 1;
      discoverReqIdRef.current = reqId;

      if (!sourceId) {
        setDiscoveredTables([]);
        setLoadingTables(false);
        return;
      }
      setLoadingTables(true);
      setTablesError(null);
      setSelectedKeys(new Set());
      try {
        const res = await listDataSourceTables(sourceId);
        if (discoverReqIdRef.current !== reqId) {
          return;
        }
        setDiscoveredTables(res.items ?? []);
      } catch (err) {
        if (discoverReqIdRef.current !== reqId) {
          return;
        }
        setDiscoveredTables([]);
        setTablesError(
          extractDatasetApiError(err, t("datasets.tables.pickerLoadError")),
        );
      } finally {
        if (discoverReqIdRef.current === reqId) {
          setLoadingTables(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    if (!loadingInit && selectedSourceId) {
      void loadDiscoveredTables(selectedSourceId);
    }
  }, [loadDiscoveredTables, loadingInit, selectedSourceId]);

  const dataSourceOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      dataSources
        .filter((item): item is DataSource & { id: string } => Boolean(item.id))
        .map((item) => {
          const typeLabel =
            item.type === DataSourceType.mysql
              ? t("dataSources.types.mysql")
              : t("dataSources.types.postgresql");
          const endpoint = resolveDataSourceEndpointSummary(item);
          const detail = [typeLabel, endpoint].filter(Boolean).join(" · ");
          return {
            label: detail
              ? `${item.name ?? item.id} (${detail})`
              : (item.name ?? item.id),
            value: item.id,
          };
        }),
    [dataSources, t],
  );

  const alreadyAddedKeys = useMemo(
    () => existingBySource.get(selectedSourceId) ?? new Set<string>(),
    [existingBySource, selectedSourceId],
  );

  const filteredTables = useMemo(() => {
    const needle = keyword.trim().toLowerCase();
    if (!needle) {
      return discoveredTables;
    }
    return discoveredTables.filter((table) => {
      const schemaMatch = (table.schemaName ?? "")
        .toLowerCase()
        .includes(needle);
      const tableMatch = (table.tableName ?? "").toLowerCase().includes(needle);
      const colMatch = (table.columns ?? []).some((col) =>
        (col.name ?? "").toLowerCase().includes(needle),
      );
      return schemaMatch || tableMatch || colMatch;
    });
  }, [discoveredTables, keyword]);

  const selectableFilteredKeys = useMemo(
    () =>
      filteredTables
        .map((table) => makeTableKey(table.schemaName, table.tableName))
        .filter((key) => !alreadyAddedKeys.has(key)),
    [alreadyAddedKeys, filteredTables],
  );

  const allFilteredSelected =
    selectableFilteredKeys.length > 0 &&
    selectableFilteredKeys.every((key) => selectedKeys.has(key));

  const toggleTableKey = (key: string) => {
    if (alreadyAddedKeys.has(key) || submitting) {
      return;
    }
    setSubmitError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
      }
      return next;
    });
  };

  const handleToggleSelectAll = () => {
    if (submitting || selectableFilteredKeys.length === 0) {
      return;
    }
    setSubmitError(null);
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (allFilteredSelected) {
        for (const key of selectableFilteredKeys) {
          next.delete(key);
        }
      } else {
        for (const key of selectableFilteredKeys) {
          next.add(key);
        }
      }
      return next;
    });
  };

  const handleConfirmAdd = async () => {
    if (!selectedSourceId || selectedKeys.size === 0 || submitting) {
      return;
    }

    const chosenTables = discoveredTables.filter((table) =>
      selectedKeys.has(makeTableKey(table.schemaName, table.tableName)),
    );
    if (chosenTables.length === 0) {
      return;
    }

    setSubmitting(true);
    setSubmitError(null);
    try {
      await createDatasetTables(datasetId, {
        dataSourceId: selectedSourceId,
        tables: chosenTables.map((table) => ({
          schemaName: table.schemaName ?? "",
          tableName: table.tableName ?? "",
        })),
      });
      await onAdded();
    } catch (err) {
      setSubmitError(
        extractDatasetApiError(err, t("datasets.tables.addError")),
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="datasets-modal-backdrop"
      onClick={() => {
        if (!submitting) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="datasets-modal datasets-modal-wide"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="datasets-modal-header">
          <h2 className="datasets-modal-title">
            {t("datasets.tables.pickerTitle")}
          </h2>
          <button
            aria-label={t("datasets.cancel")}
            className="datasets-icon-btn"
            disabled={submitting}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        {initError && (
          <div className="datasets-error" role="alert">
            <span>{initError}</span>
            <button
              className="datasets-btn datasets-btn-secondary"
              onClick={() => void loadInitialContext()}
              type="button"
            >
              {t("datasets.retry")}
            </button>
          </div>
        )}

        {submitError && (
          <div className="datasets-error" role="alert">
            <span>{submitError}</span>
          </div>
        )}

        {loadingInit ? (
          <div className="datasets-state">{t("dataSources.loading")}</div>
        ) : dataSources.length === 0 ? (
          <div className="datasets-empty">
            <span>{t("datasets.tables.noDataSources")}</span>
            <Link
              className="datasets-btn datasets-btn-secondary"
              to="/data-sources"
            >
              <HardDrive aria-hidden="true" size={14} />
              <span>{t("datasets.tables.goToDataSources")}</span>
            </Link>
          </div>
        ) : (
          <div className="datasets-picker-body">
            <div className="datasets-field">
              <label
                className="datasets-label"
                htmlFor="dataset-picker-source-select"
              >
                {t("datasets.tables.dataSourceLabel")}
              </label>
              <Select
                disabled={submitting}
                id="dataset-picker-source-select"
                onChange={(nextId) => {
                  setSubmitError(null);
                  setKeyword("");
                  setSelectedSourceId(nextId);
                }}
                options={dataSourceOptions}
                value={selectedSourceId}
              />
            </div>

            {tablesError ? (
              <div className="datasets-error" role="alert">
                <span>{tablesError}</span>
                <button
                  className="datasets-btn datasets-btn-secondary"
                  onClick={() => void loadDiscoveredTables(selectedSourceId)}
                  type="button"
                >
                  {t("datasets.retry")}
                </button>
              </div>
            ) : loadingTables ? (
              <div className="datasets-state">
                {t("datasets.tables.pickerLoading")}
              </div>
            ) : discoveredTables.length === 0 ? (
              <div className="datasets-empty">
                <span>{t("datasets.tables.pickerEmpty")}</span>
              </div>
            ) : (
              <>
                <div className="datasets-picker-filter-bar">
                  <div className="datasets-picker-search-wrap">
                    <Search
                      aria-hidden="true"
                      className="datasets-picker-search-icon"
                      size={14}
                    />
                    <input
                      className="datasets-input datasets-picker-search-input"
                      disabled={submitting}
                      onChange={(event) => setKeyword(event.target.value)}
                      placeholder={t("datasets.tables.filterPlaceholder")}
                      value={keyword}
                    />
                  </div>

                  {selectableFilteredKeys.length > 0 && (
                    <button
                      className="datasets-btn datasets-btn-secondary"
                      disabled={submitting}
                      onClick={handleToggleSelectAll}
                      type="button"
                    >
                      {allFilteredSelected
                        ? t("datasets.tables.clearSelection")
                        : t("datasets.tables.selectAll")}
                    </button>
                  )}
                </div>

                {filteredTables.length === 0 ? (
                  <div className="datasets-state">
                    {t("datasets.tables.filterEmpty")}
                  </div>
                ) : (
                  <ul className="datasets-picker-list">
                    {filteredTables.map((table) => {
                      const key = makeTableKey(
                        table.schemaName,
                        table.tableName,
                      );
                      const isAdded = alreadyAddedKeys.has(key);
                      const isChecked = isAdded || selectedKeys.has(key);
                      const fullName = table.schemaName
                        ? `${table.schemaName}.${table.tableName}`
                        : (table.tableName ?? "");
                      const columns = table.columns ?? [];

                      return (
                        <li key={key}>
                          <label
                            className={
                              isAdded
                                ? "datasets-picker-item is-disabled"
                                : isChecked
                                  ? "datasets-picker-item is-selected"
                                  : "datasets-picker-item"
                            }
                          >
                            <div className="datasets-picker-item-top">
                              <div className="datasets-picker-item-title">
                                <input
                                  checked={isChecked}
                                  className="datasets-picker-checkbox"
                                  disabled={isAdded || submitting}
                                  onChange={() => toggleTableKey(key)}
                                  type="checkbox"
                                />
                                <Table2 aria-hidden="true" size={14} />
                                <span title={fullName}>{fullName}</span>
                              </div>

                              <div className="datasets-picker-item-meta">
                                {isAdded && (
                                  <span className="datasets-pill-badge is-muted">
                                    {t("datasets.tables.alreadyAdded")}
                                  </span>
                                )}
                                <span className="datasets-pill-badge">
                                  {table.tableType === DataSourceTableType.view
                                    ? t("datasets.tables.typeView")
                                    : t("datasets.tables.typeTable")}
                                </span>
                                <span className="datasets-cell-muted">
                                  {t("datasets.tables.columnsCount", {
                                    count: columns.length,
                                  })}
                                </span>
                              </div>
                            </div>

                            {columns.length > 0 && (
                              <div className="datasets-columns-chips">
                                {columns.map((col) => (
                                  <span
                                    className="datasets-column-chip"
                                    key={col.name}
                                  >
                                    <span className="datasets-column-chip-name">
                                      {col.name}
                                    </span>
                                    {col.dataType && (
                                      <span className="datasets-column-chip-type">
                                        {col.dataType}
                                      </span>
                                    )}
                                  </span>
                                ))}
                              </div>
                            )}
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </>
            )}
          </div>
        )}

        <div className="datasets-modal-actions datasets-modal-actions-between">
          <span className="datasets-cell-muted">
            {selectedKeys.size > 0
              ? t("datasets.tables.selectedCount", {
                  count: selectedKeys.size,
                })
              : ""}
          </span>

          <div className="datasets-toolbar-actions">
            <button
              className="datasets-btn datasets-btn-secondary"
              disabled={submitting}
              onClick={onClose}
              type="button"
            >
              {t("datasets.cancel")}
            </button>
            {dataSources.length > 0 && (
              <button
                className="datasets-btn datasets-btn-primary"
                disabled={submitting || selectedKeys.size === 0}
                onClick={() => void handleConfirmAdd()}
                type="button"
              >
                {submitting
                  ? t("datasets.tables.adding")
                  : t("datasets.tables.addConfirm", {
                      count: selectedKeys.size,
                    })}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
