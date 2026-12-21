import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type KeyboardEvent,
} from "react";
import {
  createSchedule,
  deleteSchedule,
  listDatasets,
  listPlatforms,
  listSchedules,
  triggerSchedule,
  updateSchedule,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Platform,
  Schedule,
} from "@ontology-evaluation/api/types";
import {
  CalendarClock,
  Database,
  Pencil,
  Play,
  Plus,
  Search,
  Server,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { buildDefaultTaskName } from "@/pages/tasks/task-utils";
import "@/pages/tasks/TasksPage.css";
import {
  ScheduleFormModal,
  type ScheduleFormSubmitValues,
} from "./ScheduleFormModal";
import {
  extractScheduleApiError,
  formatScheduleRuleSummary,
  formatTimestampInTimezone,
} from "./schedule-utils";
import "./SchedulesPage.css";

type EnabledFilter = "" | "enabled" | "disabled";

export function SchedulesPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Schedule[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [keyword, setKeyword] = useState("");
  const [enabledFilter, setEnabledFilter] = useState<EnabledFilter>("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingSchedule, setEditingSchedule] = useState<Schedule | null>(null);

  const loadSchedulesOnly = useCallback(async () => {
    try {
      const page = await listSchedules({ limit: 200 });
      setItems(page.items ?? []);
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.loadError")));
    }
  }, [t]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [schedulePage, datasetPage, platformPage] = await Promise.all([
        listSchedules({ limit: 200 }),
        listDatasets({ limit: 200 }),
        listPlatforms({ limit: 200 }),
      ]);
      setItems(schedulePage.items ?? []);
      setDatasets(datasetPage.items ?? []);
      setPlatforms(platformPage.items ?? []);
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const stateOptions = useMemo<readonly SelectOption<EnabledFilter>[]>(
    () => [
      { label: t("schedules.allStates"), muted: true, value: "" },
      { label: t("schedules.filterEnabled"), value: "enabled" },
      { label: t("schedules.filterDisabled"), value: "disabled" },
    ],
    [t],
  );

  const platformOptions = useMemo<readonly SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.platformId && item.platformName) {
        map.set(item.platformId, item.platformName);
      }
    }
    return [
      { label: t("schedules.allPlatforms"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({ label, value })),
    ];
  }, [items, t]);

  const datasetOptions = useMemo<readonly SelectOption[]>(() => {
    const map = new Map<string, string>();
    for (const item of items) {
      if (item.datasetId && item.datasetName) {
        map.set(item.datasetId, item.datasetName);
      }
    }
    return [
      { label: t("schedules.allDatasets"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({ label, value })),
    ];
  }, [items, t]);

  const filteredItems = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (enabledFilter === "enabled" && !item.enabled) return false;
      if (enabledFilter === "disabled" && item.enabled) return false;
      if (platformFilter && item.platformId !== platformFilter) return false;
      if (datasetFilter && item.datasetId !== datasetFilter) return false;
      if (!query) return true;
      const haystack = [
        item.name ?? "",
        item.description ?? "",
        item.datasetName ?? "",
        item.platformName ?? "",
        item.cronExpr ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [datasetFilter, enabledFilter, items, keyword, platformFilter]);

  const hasActiveFilters = Boolean(
    keyword.trim() || enabledFilter || platformFilter || datasetFilter,
  );

  const clearFilters = () => {
    setKeyword("");
    setEnabledFilter("");
    setPlatformFilter("");
    setDatasetFilter("");
  };

  const openCreate = () => {
    setEditingSchedule(null);
    setModalOpen(true);
  };

  const openEdit = (schedule: Schedule) => {
    setEditingSchedule(schedule);
    setModalOpen(true);
  };

  const handleFormSubmit = async (values: ScheduleFormSubmitValues) => {
    if (editingSchedule?.id) {
      await updateSchedule(editingSchedule.id, {
        name: values.name,
        description: values.description,
        datasetId: values.datasetId,
        platformId: values.platformIds[0],
        scheduleType: values.scheduleType,
        scheduledAt: values.scheduledAt,
        intervalSeconds: values.intervalSeconds,
        cronExpr: values.cronExpr,
        timezone: values.timezone,
        overlapPolicy: values.overlapPolicy,
        misfirePolicy: values.misfirePolicy,
        expiresAt: values.expiresAt,
        clearExpiresAt: values.clearExpiresAt,
      });
      setModalOpen(false);
      setEditingSchedule(null);
      await loadSchedulesOnly();
      return;
    }

    if (values.platformIds.length === 1) {
      const created = await createSchedule({
        name: values.name,
        description: values.description || undefined,
        datasetId: values.datasetId,
        platformId: values.platformIds[0],
        scheduleType: values.scheduleType,
        scheduledAt: values.scheduledAt,
        intervalSeconds: values.intervalSeconds,
        cronExpr: values.cronExpr,
        timezone: values.timezone,
        overlapPolicy: values.overlapPolicy,
        misfirePolicy: values.misfirePolicy,
        enabled: values.enabled,
        expiresAt: values.expiresAt,
      });
      setModalOpen(false);
      if (created.id) {
        navigate(`/schedules/${created.id}`);
        return;
      }
      await loadSchedulesOnly();
      return;
    }

    await Promise.all(
      values.platformIds.map((platformId) => {
        const platName =
          platforms.find((p) => p.id === platformId)?.name ?? platformId;
        return createSchedule({
          name: buildDefaultTaskName(values.name, platName),
          description: values.description || undefined,
          datasetId: values.datasetId,
          platformId,
          scheduleType: values.scheduleType,
          scheduledAt: values.scheduledAt,
          intervalSeconds: values.intervalSeconds,
          cronExpr: values.cronExpr,
          timezone: values.timezone,
          overlapPolicy: values.overlapPolicy,
          misfirePolicy: values.misfirePolicy,
          enabled: values.enabled,
          expiresAt: values.expiresAt,
        });
      }),
    );
    setModalOpen(false);
    await loadSchedulesOnly();
  };

  const handleToggleEnabled = async (schedule: Schedule) => {
    if (!schedule.id || busyId) return;
    setBusyId(schedule.id);
    setError(null);
    try {
      await updateSchedule(schedule.id, { enabled: !schedule.enabled });
      await loadSchedulesOnly();
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.toggleError")));
    } finally {
      setBusyId(null);
    }
  };

  const handleTrigger = async (schedule: Schedule) => {
    if (!schedule.id || busyId) return;
    setBusyId(schedule.id);
    setError(null);
    try {
      const trigger = await triggerSchedule(schedule.id);
      if (trigger.taskId) {
        navigate(`/tasks/${trigger.taskId}`);
        return;
      }
      await loadSchedulesOnly();
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.triggerError")));
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (schedule: Schedule) => {
    if (
      !schedule.id ||
      !window.confirm(
        t("schedules.deleteConfirm", { name: schedule.name ?? schedule.id }),
      )
    ) {
      return;
    }
    setError(null);
    try {
      await deleteSchedule(schedule.id);
      await loadSchedulesOnly();
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.deleteError")));
    }
  };

  const handleRowKeyDown = (
    event: KeyboardEvent<HTMLTableRowElement>,
    scheduleId?: string,
  ) => {
    if (!scheduleId || event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigate(`/schedules/${scheduleId}`);
    }
  };

  return (
    <div className="tasks-page">
      <div className="tasks-toolbar">
        <div className="tasks-toolbar-left">
          <div className="tasks-search">
            <Search
              aria-hidden="true"
              className="tasks-search-icon"
              size={14}
            />
            <input
              aria-label={t("schedules.searchPlaceholder")}
              className="tasks-search-input"
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={t("schedules.searchPlaceholder")}
              type="search"
              value={keyword}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="schedules-state-filter"
              onChange={setEnabledFilter}
              options={stateOptions}
              value={enabledFilter}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="schedules-platform-filter"
              onChange={setPlatformFilter}
              options={platformOptions}
              value={platformFilter}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="schedules-dataset-filter"
              onChange={setDatasetFilter}
              options={datasetOptions}
              value={datasetFilter}
            />
          </div>

          {hasActiveFilters && (
            <button
              className="tasks-btn tasks-btn-secondary"
              onClick={clearFilters}
              type="button"
            >
              {t("schedules.clearFilters")}
            </button>
          )}
        </div>

        <div className="tasks-toolbar-right">
          <span className="tasks-count">
            {!loading
              ? t("schedules.count", { count: filteredItems.length })
              : ""}
          </span>
          <button
            className="tasks-btn tasks-btn-primary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("schedules.createAction")}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="tasks-error" role="alert">
          <span>{error}</span>
          <button
            className="tasks-btn tasks-btn-secondary"
            onClick={() => void loadAll()}
            type="button"
          >
            {t("schedules.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="tasks-state">{t("schedules.loading")}</div>
      ) : items.length === 0 ? (
        <div className="tasks-empty">
          <CalendarClock aria-hidden="true" size={20} />
          <span>{t("schedules.empty")}</span>
          <button
            className="tasks-btn tasks-btn-secondary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("schedules.createAction")}</span>
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="tasks-empty">
          <span>{t("schedules.filterEmpty")}</span>
          {hasActiveFilters && (
            <button
              className="tasks-btn tasks-btn-secondary"
              onClick={clearFilters}
              type="button"
            >
              {t("schedules.clearFilters")}
            </button>
          )}
        </div>
      ) : (
        <div className="tasks-table-wrap">
          <table className="tasks-table">
            <thead>
              <tr>
                <th>{t("schedules.colName")}</th>
                <th>{t("schedules.colDataset")}</th>
                <th>{t("schedules.colPlatform")}</th>
                <th className="schedules-table-col-narrow">
                  {t("schedules.colEnabled")}
                </th>
                <th className="is-updated">{t("schedules.colNextRun")}</th>
                <th className="is-status">{t("schedules.colLastResult")}</th>
                <th className="is-actions">{t("schedules.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((item) => {
                const isBusy = busyId === item.id;
                const ruleSummary = formatScheduleRuleSummary(
                  item,
                  t,
                  i18n.language,
                );
                const subtitle =
                  item.lastTriggerOutcome === "failed" && item.lastError
                    ? item.lastError
                    : `${ruleSummary}${item.timezone ? ` · ${item.timezone}` : ""}`;

                return (
                  <tr
                    className="tasks-row"
                    key={item.id}
                    onClick={() => {
                      if (item.id) {
                        navigate(`/schedules/${item.id}`);
                      }
                    }}
                    onKeyDown={(event) => handleRowKeyDown(event, item.id)}
                    tabIndex={0}
                  >
                    <td>
                      <div className="tasks-name-cell">
                        <span className="tasks-row-icon">
                          <CalendarClock aria-hidden="true" size={14} />
                        </span>
                        <div className="tasks-name-meta">
                          <Link
                            className="tasks-name"
                            onClick={(event) => event.stopPropagation()}
                            title={item.name}
                            to={`/schedules/${item.id}`}
                          >
                            {item.name}
                          </Link>
                          <span
                            className={
                              item.lastTriggerOutcome === "failed" &&
                              item.lastError
                                ? "tasks-sub is-error"
                                : "tasks-sub"
                            }
                            title={subtitle}
                          >
                            {subtitle}
                          </span>
                        </div>
                      </div>
                    </td>

                    <td>
                      <span className="tasks-dataset-name">
                        <Database aria-hidden="true" size={13} />
                        <span>{item.datasetName}</span>
                      </span>
                    </td>

                    <td>
                      <div className="tasks-platform-cell">
                        <span className="tasks-platform-pill">
                          <Server aria-hidden="true" size={12} />
                          <span>{item.platformName}</span>
                        </span>
                        {item.connectorId && (
                          <span className="tasks-connector-tag">
                            {item.connectorId}
                          </span>
                        )}
                      </div>
                    </td>

                    <td
                      className="schedules-table-col-narrow"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <button
                        aria-checked={Boolean(item.enabled)}
                        aria-label={
                          item.enabled
                            ? t("schedules.disableAction")
                            : t("schedules.enableAction")
                        }
                        className={
                          item.enabled
                            ? "schedules-toggle-switch is-on"
                            : "schedules-toggle-switch"
                        }
                        disabled={isBusy}
                        onClick={() => void handleToggleEnabled(item)}
                        role="switch"
                        type="button"
                      >
                        <span className="schedules-toggle-thumb" />
                      </button>
                    </td>

                    <td className="is-updated">
                      <span className="tasks-cell-muted">
                        {item.nextRunAt
                          ? formatTimestampInTimezone(
                              item.nextRunAt,
                              i18n.language,
                              item.timezone,
                            )
                          : t("schedules.noNextRun")}
                      </span>
                    </td>

                    <td
                      className="is-status"
                      onClick={(event) => event.stopPropagation()}
                    >
                      {item.lastTriggerOutcome ? (
                        item.lastTaskId ? (
                          <Link
                            className={`schedules-outcome-pill is-${item.lastTriggerOutcome}`}
                            to={`/tasks/${item.lastTaskId}`}
                          >
                            {t(
                              `schedules.outcomes.${item.lastTriggerOutcome}`,
                            )}
                          </Link>
                        ) : (
                          <span
                            className={`schedules-outcome-pill is-${item.lastTriggerOutcome}`}
                          >
                            {t(
                              `schedules.outcomes.${item.lastTriggerOutcome}`,
                            )}
                          </span>
                        )
                      ) : (
                        <span className="tasks-cell-muted">
                          {t("schedules.neverTriggered")}
                        </span>
                      )}
                    </td>

                    <td
                      className="is-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="tasks-row-actions">
                        <button
                          aria-label={t("schedules.triggerAction")}
                          className="tasks-icon-btn"
                          disabled={isBusy}
                          onClick={() => void handleTrigger(item)}
                          title={t("schedules.triggerAction")}
                          type="button"
                        >
                          <Play aria-hidden="true" size={14} />
                        </button>

                        <button
                          aria-label={t("schedules.editAction")}
                          className="tasks-icon-btn"
                          onClick={() => openEdit(item)}
                          title={t("schedules.editAction")}
                          type="button"
                        >
                          <Pencil aria-hidden="true" size={14} />
                        </button>

                        <button
                          aria-label={t("schedules.deleteAction")}
                          className="tasks-icon-btn is-danger"
                          onClick={() => void handleDelete(item)}
                          title={t("schedules.deleteAction")}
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
      )}

      <ScheduleFormModal
        datasets={datasets}
        editingSchedule={editingSchedule}
        onClose={() => {
          setModalOpen(false);
          setEditingSchedule(null);
        }}
        onSubmit={handleFormSubmit}
        open={modalOpen}
        platforms={platforms}
      />
    </div>
  );
}
