import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import {
  cancelTask,
  createTask,
  deleteTask,
  listDatasets,
  listPlatforms,
  listTasks,
  startTask,
  updateTask,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Platform,
  Task,
  TaskStatus,
  TaskTriggerType,
} from "@ontology-evaluation/api/types";
import {
  CalendarClock,
  Database,
  FileCheck,
  ListTodo,
  Pencil,
  Play,
  Plus,
  Search,
  Server,
  Square,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate } from "react-router";
import { Select, type SelectOption } from "@/components/select/Select";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import {
  TaskFormModal,
  type TaskFormSubmitValues,
} from "./TaskFormModal";
import { buildDefaultTaskName, extractTaskApiError } from "./task-utils";
import "@/pages/schedules/SchedulesPage.css";
import "./TasksPage.css";

type StatusFilter = "" | TaskStatus;
type SourceFilter = "" | TaskTriggerType;

export function TasksPage() {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [items, setItems] = useState<Task[]>([]);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busyTaskId, setBusyTaskId] = useState<string | null>(null);

  const [keyword, setKeyword] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("");
  const [sourceFilter, setSourceFilter] = useState<SourceFilter>("");
  const [platformFilter, setPlatformFilter] = useState("");
  const [datasetFilter, setDatasetFilter] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<Task | null>(null);

  const pollInFlightRef = useRef(false);

  const loadTasksOnly = useCallback(async () => {
    if (pollInFlightRef.current) return;
    pollInFlightRef.current = true;
    try {
      const page = await listTasks({ limit: 200 });
      setItems(page.items ?? []);
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.loadError")));
    } finally {
      pollInFlightRef.current = false;
    }
  }, [t]);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [taskPage, datasetPage, platformPage] = await Promise.all([
        listTasks({ limit: 200 }),
        listDatasets({ limit: 200 }),
        listPlatforms({ limit: 200 }),
      ]);
      setItems(taskPage.items ?? []);
      setDatasets(datasetPage.items ?? []);
      setPlatforms(platformPage.items ?? []);
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const hasRunning = useMemo(
    () => items.some((item) => item.status === "running"),
    [items],
  );

  useEffect(() => {
    if (!hasRunning) return;
    const timer = window.setInterval(() => {
      void loadTasksOnly();
    }, 1200);
    return () => window.clearInterval(timer);
  }, [hasRunning, loadTasksOnly]);

  const statusOptions = useMemo<readonly SelectOption<StatusFilter>[]>(
    () => [
      { label: t("tasks.allStatuses"), muted: true, value: "" },
      { label: t("tasks.statuses.pending"), value: "pending" },
      { label: t("tasks.statuses.running"), value: "running" },
      { label: t("tasks.statuses.completed"), value: "completed" },
      { label: t("tasks.statuses.failed"), value: "failed" },
    ],
    [t],
  );

  const sourceOptions = useMemo<readonly SelectOption<SourceFilter>[]>(
    () => [
      { label: t("tasks.allSources"), muted: true, value: "" },
      { label: t("tasks.sources.manual"), value: "manual" },
      { label: t("tasks.sources.schedule"), value: "schedule" },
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
      { label: t("tasks.allPlatforms"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({
        label,
        value,
      })),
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
      { label: t("tasks.allDatasets"), muted: true, value: "" },
      ...Array.from(map.entries()).map(([value, label]) => ({
        label,
        value,
      })),
    ];
  }, [items, t]);

  const filteredItems = useMemo(() => {
    const query = keyword.trim().toLowerCase();
    return items.filter((item) => {
      if (statusFilter && item.status !== statusFilter) {
        return false;
      }
      if (sourceFilter && (item.triggerType ?? "manual") !== sourceFilter) {
        return false;
      }
      if (platformFilter && item.platformId !== platformFilter) {
        return false;
      }
      if (datasetFilter && item.datasetId !== datasetFilter) {
        return false;
      }
      if (!query) {
        return true;
      }
      const haystack = [
        item.name ?? "",
        item.description ?? "",
        item.datasetName ?? "",
        item.platformName ?? "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(query);
    });
  }, [datasetFilter, items, keyword, platformFilter, sourceFilter, statusFilter]);

  const hasActiveFilters = Boolean(
    keyword.trim() || statusFilter || sourceFilter || platformFilter || datasetFilter,
  );

  const clearFilters = () => {
    setKeyword("");
    setStatusFilter("");
    setSourceFilter("");
    setPlatformFilter("");
    setDatasetFilter("");
  };

  const openCreate = () => {
    setEditingTask(null);
    setModalOpen(true);
  };

  const openEdit = (task: Task) => {
    setEditingTask(task);
    setModalOpen(true);
  };

  const handleFormSubmit = async (values: TaskFormSubmitValues) => {
    if (editingTask?.id) {
      await updateTask(editingTask.id, {
        name: values.name,
        description: values.description,
        ...(editingTask.status === "pending"
          ? {
              datasetId: values.datasetId,
              platformId: values.platformIds[0],
            }
          : {}),
      });
      setModalOpen(false);
      setEditingTask(null);
      await loadTasksOnly();
      return;
    }

    if (values.platformIds.length === 1) {
      const created = await createTask({
        name: values.name,
        description: values.description || undefined,
        datasetId: values.datasetId,
        platformId: values.platformIds[0],
        autoStart: values.autoStart,
      });
      setModalOpen(false);
      if (created.id) {
        navigate(`/tasks/${created.id}`);
        return;
      }
      await loadTasksOnly();
      return;
    }

    await Promise.all(
      values.platformIds.map((platformId) => {
        const platName =
          platforms.find((p) => p.id === platformId)?.name ?? platformId;
        return createTask({
          name: buildDefaultTaskName(values.name, platName),
          description: values.description || undefined,
          datasetId: values.datasetId,
          platformId,
          autoStart: values.autoStart,
        });
      }),
    );
    setModalOpen(false);
    await loadTasksOnly();
  };

  const handleStart = async (task: Task) => {
    if (!task.id || busyTaskId) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      await startTask(task.id);
      await loadTasksOnly();
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.startError")));
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleStop = async (task: Task) => {
    if (!task.id || busyTaskId) return;
    setBusyTaskId(task.id);
    setError(null);
    try {
      await cancelTask(task.id);
      await loadTasksOnly();
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.stopError")));
    } finally {
      setBusyTaskId(null);
    }
  };

  const handleDelete = async (task: Task) => {
    if (
      !task.id ||
      !window.confirm(
        t("tasks.deleteConfirm", { name: task.name ?? task.id }),
      )
    ) {
      return;
    }

    setError(null);
    try {
      await deleteTask(task.id);
      await loadTasksOnly();
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.deleteError")));
    }
  };

  const handleRowKeyDown = (
    event: KeyboardEvent<HTMLTableRowElement>,
    taskId?: string,
  ) => {
    if (!taskId || event.target !== event.currentTarget) return;
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      navigate(`/tasks/${taskId}`);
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
              aria-label={t("tasks.searchPlaceholder")}
              className="tasks-search-input"
              onChange={(event) => setKeyword(event.target.value)}
              placeholder={t("tasks.searchPlaceholder")}
              type="search"
              value={keyword}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="tasks-status-filter"
              onChange={setStatusFilter}
              options={statusOptions}
              value={statusFilter}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="tasks-source-filter"
              onChange={setSourceFilter}
              options={sourceOptions}
              value={sourceFilter}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="tasks-platform-filter"
              onChange={setPlatformFilter}
              options={platformOptions}
              value={platformFilter}
            />
          </div>

          <div className="tasks-filter-select">
            <Select
              id="tasks-dataset-filter"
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
              {t("tasks.clearFilters")}
            </button>
          )}
        </div>

        <div className="tasks-toolbar-right">
          <span className="tasks-count">
            {!loading ? t("tasks.count", { count: filteredItems.length }) : ""}
          </span>
          <button
            className="tasks-btn tasks-btn-primary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("tasks.createAction")}</span>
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
            {t("tasks.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="tasks-state">{t("tasks.loading")}</div>
      ) : items.length === 0 ? (
        <div className="tasks-empty">
          <ListTodo aria-hidden="true" size={20} />
          <span>{t("tasks.empty")}</span>
          <button
            className="tasks-btn tasks-btn-secondary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("tasks.createAction")}</span>
          </button>
        </div>
      ) : filteredItems.length === 0 ? (
        <div className="tasks-empty">
          <span>{t("tasks.filterEmpty")}</span>
          {hasActiveFilters && (
            <button
              className="tasks-btn tasks-btn-secondary"
              onClick={clearFilters}
              type="button"
            >
              {t("tasks.clearFilters")}
            </button>
          )}
        </div>
      ) : (
        <div className="tasks-table-wrap">
          <table className="tasks-table">
            <thead>
              <tr>
                <th>{t("tasks.colName")}</th>
                <th>{t("tasks.colDataset")}</th>
                <th>{t("tasks.colPlatform")}</th>
                <th className="is-status">{t("tasks.colStatus")}</th>
                <th className="is-updated">{t("tasks.colUpdatedAt")}</th>
                <th className="is-actions">{t("tasks.colActions")}</th>
              </tr>
            </thead>
            <tbody>
              {filteredItems.map((task) => {
                const status: TaskStatus = task.status ?? "pending";
                const isBusy = busyTaskId === task.id;
                const subtitle =
                  status === "failed" && task.errorMessage
                    ? task.errorMessage
                    : task.description;

                return (
                  <tr
                    className="tasks-row"
                    key={task.id}
                    onClick={() => {
                      if (task.id) {
                        navigate(`/tasks/${task.id}`);
                      }
                    }}
                    onKeyDown={(event) => handleRowKeyDown(event, task.id)}
                    tabIndex={0}
                  >
                    <td>
                      <div className="tasks-name-cell">
                        <span className="tasks-row-icon">
                          <ListTodo aria-hidden="true" size={14} />
                        </span>
                        <div className="tasks-name-meta">
                          <div className="tasks-platform-cell">
                            <Link
                              className="tasks-name"
                              onClick={(event) => event.stopPropagation()}
                              title={task.name}
                              to={`/tasks/${task.id}`}
                            >
                              {task.name}
                            </Link>
                            {task.triggerType === "schedule" &&
                              (task.scheduleId ? (
                                <Link
                                  className="schedules-source-tag"
                                  onClick={(event) => event.stopPropagation()}
                                  title={task.scheduleName ?? t("tasks.sources.schedule")}
                                  to={`/schedules/${task.scheduleId}`}
                                >
                                  <CalendarClock aria-hidden="true" size={11} />
                                  <span>{t("tasks.sources.schedule")}</span>
                                </Link>
                              ) : (
                                <span className="schedules-source-tag">
                                  <CalendarClock aria-hidden="true" size={11} />
                                  <span>{t("tasks.sources.schedule")}</span>
                                </span>
                              ))}
                          </div>
                          {subtitle && (
                            <span
                              className={
                                status === "failed" && task.errorMessage
                                  ? "tasks-sub is-error"
                                  : "tasks-sub"
                              }
                              title={subtitle}
                            >
                              {subtitle}
                            </span>
                          )}
                        </div>
                      </div>
                    </td>

                    <td>
                      <div className="tasks-dataset-cell">
                        <span className="tasks-dataset-name">
                          <Database aria-hidden="true" size={13} />
                          <span>{task.datasetName}</span>
                        </span>
                        <span className="tasks-sub">
                          {t("tasks.datasetAssets", {
                            documentCount: task.documentCount ?? 0,
                            tableCount: task.tableCount ?? 0,
                          })}
                        </span>
                      </div>
                    </td>

                    <td>
                      <div className="tasks-platform-cell">
                        <span className="tasks-platform-pill">
                          <Server aria-hidden="true" size={12} />
                          <span>{task.platformName}</span>
                        </span>
                        {task.connectorId && (
                          <span className="tasks-connector-tag">
                            {task.connectorId}
                          </span>
                        )}
                      </div>
                    </td>

                    <td className="is-status">
                      <span className={`tasks-status-pill is-${status}`}>
                        <span className="tasks-status-dot" />
                        <span>{t(`tasks.statuses.${status}`)}</span>
                      </span>
                    </td>

                    <td className="is-updated">
                      <span className="tasks-cell-muted">
                        {formatTimestamp(
                          task.updatedAt ?? task.createdAt,
                          i18n.language,
                        )}
                      </span>
                    </td>

                    <td
                      className="is-actions"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <div className="tasks-row-actions">
                        {status === "running" ? (
                          <button
                            aria-label={t("tasks.stopAction")}
                            className="tasks-icon-btn is-danger"
                            disabled={isBusy}
                            onClick={() => void handleStop(task)}
                            title={t("tasks.stopAction")}
                            type="button"
                          >
                            <Square aria-hidden="true" size={13} />
                          </button>
                        ) : task.connectorId ? (
                          <button
                            aria-label={
                              status === "pending"
                                ? t("tasks.startAction")
                                : t("tasks.rerunAction")
                            }
                            className="tasks-icon-btn"
                            disabled={isBusy}
                            onClick={() => void handleStart(task)}
                            title={
                              status === "pending"
                                ? t("tasks.startAction")
                                : t("tasks.rerunAction")
                            }
                            type="button"
                          >
                            <Play aria-hidden="true" size={14} />
                          </button>
                        ) : null}

                        {task.reportId && (
                          <Link
                            aria-label={t("tasks.viewReportAction")}
                            className="tasks-icon-btn"
                            title={t("tasks.viewReportAction")}
                            to={`/reports/${task.reportId}`}
                          >
                            <FileCheck aria-hidden="true" size={14} />
                          </Link>
                        )}

                        <button
                          aria-label={t("tasks.editAction")}
                          className="tasks-icon-btn"
                          onClick={() => openEdit(task)}
                          title={t("tasks.editAction")}
                          type="button"
                        >
                          <Pencil aria-hidden="true" size={14} />
                        </button>

                        <button
                          aria-label={t("tasks.deleteAction")}
                          className="tasks-icon-btn is-danger"
                          onClick={() => void handleDelete(task)}
                          title={t("tasks.deleteAction")}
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

      <TaskFormModal
        datasets={datasets}
        editingTask={editingTask}
        onClose={() => {
          setModalOpen(false);
          setEditingTask(null);
        }}
        onSubmit={handleFormSubmit}
        open={modalOpen}
        platforms={platforms}
      />
    </div>
  );
}
