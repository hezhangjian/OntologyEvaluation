import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  cancelTask,
  deleteTask,
  getTask,
  listDatasets,
  listPlatforms,
  startTask,
  updateTask,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Platform,
  Task,
  TaskStage,
  TaskStageKey,
  TaskStatus,
} from "@ontology-evaluation/api/types";
import {
  AlertCircle,
  ArrowLeft,
  CalendarClock,
  CheckCircle2,
  Clock,
  Database,
  FileCheck,
  ListTodo,
  Pencil,
  Play,
  Server,
  Square,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import {
  TaskFormModal,
  type TaskFormSubmitValues,
} from "./TaskFormModal";
import { extractTaskApiError, formatTaskDuration } from "./task-utils";
import "@/pages/schedules/SchedulesPage.css";
import "./TasksPage.css";

const STAGE_ORDER: readonly TaskStageKey[] = [
  "prepare",
  "modeling",
  "evaluate",
];

function StageStatusIcon({ status }: { status?: string }) {
  if (status === "running") {
    return (
      <span className="tasks-status-dot" style={{ background: "#2563eb" }} />
    );
  }
  if (status === "completed") {
    return <CheckCircle2 aria-hidden="true" color="#16a34a" size={15} />;
  }
  if (status === "failed") {
    return <AlertCircle aria-hidden="true" color="#dc2626" size={15} />;
  }
  return <Clock aria-hidden="true" color="var(--text-muted)" size={14} />;
}

export function TaskDetailPage() {
  const { taskId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [task, setTask] = useState<Task | null>(null);
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [platforms, setPlatforms] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [editOpen, setEditOpen] = useState(false);

  const pollInFlightRef = useRef(false);

  const breadcrumbs = useMemo(
    () => [
      { label: t("nav.tasks"), href: "/tasks" },
      { label: task?.name || taskId },
    ],
    [t, task?.name, taskId],
  );
  usePageBreadcrumbs(breadcrumbs);

  const loadTask = useCallback(
    async (silent = false) => {
      if (!taskId) return;
      if (silent && pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      if (!silent) {
        setLoading(true);
        setError(null);
        setNotFound(false);
      }
      try {
        const data = await getTask(taskId);
        setTask(data);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          setTask(null);
        } else {
          setError(extractTaskApiError(err, t("tasks.detailLoadError")));
        }
      } finally {
        pollInFlightRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [t, taskId],
  );

  useEffect(() => {
    void loadTask(false);
  }, [loadTask]);

  useEffect(() => {
    if (task?.status !== "running") return;
    const timer = window.setInterval(() => {
      void loadTask(true);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loadTask, task?.status]);

  const openEdit = async () => {
    try {
      const [dsPage, platPage] = await Promise.all([
        listDatasets({ limit: 200 }),
        listPlatforms({ limit: 200 }),
      ]);
      setDatasets(dsPage.items ?? []);
      setPlatforms(platPage.items ?? []);
    } catch {
      // Keep modal usable even if auxiliary lists fail to refresh.
    }
    setEditOpen(true);
  };

  const handleSaveEdit = async (values: TaskFormSubmitValues) => {
    if (!task?.id) return;
    const updated = await updateTask(task.id, {
      name: values.name,
      description: values.description,
      ...(task.status === "pending"
        ? {
            datasetId: values.datasetId,
            platformId: values.platformIds[0],
          }
        : {}),
    });
    setTask(updated);
    setEditOpen(false);
  };

  const handleStart = async () => {
    if (!task?.id || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await startTask(task.id);
      setTask(updated);
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.startError")));
    } finally {
      setActionBusy(false);
    }
  };

  const handleStop = async () => {
    if (!task?.id || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await cancelTask(task.id);
      setTask(updated);
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.stopError")));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDelete = async () => {
    if (
      !task?.id ||
      !window.confirm(
        t("tasks.deleteConfirm", { name: task.name ?? task.id }),
      )
    ) {
      return;
    }
    setError(null);
    try {
      await deleteTask(task.id);
      navigate("/tasks");
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.deleteError")));
    }
  };

  if (loading && !task) {
    return (
      <div className="tasks-page">
        <div className="tasks-state">{t("tasks.loading")}</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="tasks-page">
        <div className="tasks-empty">
          <span>{t("tasks.notFound")}</span>
          <Link className="tasks-btn tasks-btn-secondary" to="/tasks">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("tasks.backToList")}</span>
          </Link>
        </div>
      </div>
    );
  }

  const status: TaskStatus = task?.status ?? "pending";
  const stageByKey = new Map<TaskStageKey, TaskStage>();
  for (const stage of task?.stages ?? []) {
    if (stage.key) {
      stageByKey.set(stage.key, stage);
    }
  }
  const durationLabel = formatTaskDuration(task?.durationMs);

  return (
    <div className="tasks-page">
      {error && (
        <div className="tasks-error" role="alert">
          <span>{error}</span>
          <button
            className="tasks-btn tasks-btn-secondary"
            onClick={() => void loadTask(false)}
            type="button"
          >
            {t("tasks.retry")}
          </button>
        </div>
      )}

      {task && (
        <>
          <div className="task-detail-header">
            <div className="task-detail-identity">
              <span className="task-detail-icon">
                <ListTodo aria-hidden="true" size={18} />
              </span>
              <div className="task-detail-titles">
                <div className="task-detail-title-row">
                  <h1 className="task-detail-title">{task.name}</h1>
                  <span className={`tasks-status-pill is-${status}`}>
                    <span className="tasks-status-dot" />
                    <span>{t(`tasks.statuses.${status}`)}</span>
                  </span>
                  {task.triggerType === "schedule" &&
                    (task.scheduleId ? (
                      <Link
                        className="schedules-source-tag"
                        to={`/schedules/${task.scheduleId}`}
                      >
                        <CalendarClock aria-hidden="true" size={12} />
                        <span>
                          {task.scheduleName ?? t("tasks.sources.schedule")}
                        </span>
                      </Link>
                    ) : (
                      <span className="schedules-source-tag">
                        <CalendarClock aria-hidden="true" size={12} />
                        <span>
                          {task.scheduleName ?? t("tasks.sources.schedule")}
                        </span>
                      </span>
                    ))}
                </div>
                {task.description && (
                  <p className="task-detail-desc">{task.description}</p>
                )}
              </div>
            </div>

            <div className="task-detail-actions">
              {status === "running" ? (
                <button
                  className="tasks-btn tasks-btn-danger"
                  disabled={actionBusy}
                  onClick={() => void handleStop()}
                  type="button"
                >
                  <Square aria-hidden="true" size={13} />
                  <span>
                    {actionBusy
                      ? t("tasks.stopping")
                      : t("tasks.stopAction")}
                  </span>
                </button>
              ) : task.connectorId ? (
                <button
                  className="tasks-btn tasks-btn-primary"
                  disabled={actionBusy}
                  onClick={() => void handleStart()}
                  type="button"
                >
                  <Play aria-hidden="true" size={14} />
                  <span>
                    {actionBusy
                      ? t("tasks.starting")
                      : status === "pending"
                        ? t("tasks.startAction")
                        : t("tasks.rerunAction")}
                  </span>
                </button>
              ) : null}

              {task.reportId && (
                <Link
                  className="tasks-btn tasks-btn-secondary"
                  to={`/reports/${task.reportId}`}
                >
                  <FileCheck aria-hidden="true" size={14} />
                  <span>{t("tasks.viewReportAction")}</span>
                </Link>
              )}

              <button
                aria-label={t("tasks.editAction")}
                className="tasks-btn tasks-btn-secondary"
                onClick={() => void openEdit()}
                type="button"
              >
                <Pencil aria-hidden="true" size={14} />
                <span>{t("tasks.editAction")}</span>
              </button>

              <button
                aria-label={t("tasks.deleteAction")}
                className="tasks-icon-btn is-danger"
                onClick={() => void handleDelete()}
                title={t("tasks.deleteAction")}
                type="button"
              >
                <Trash2 aria-hidden="true" size={15} />
              </button>
            </div>
          </div>

          <div className="task-meta-grid">
            <div className="task-meta-card">
              <span className="task-meta-label">{t("tasks.datasetLabel")}</span>
              <div className="task-meta-value">
                <Link
                  className="task-meta-link"
                  to={`/datasets/${task.datasetId}`}
                >
                  <Database aria-hidden="true" size={15} />
                  <span>{task.datasetName}</span>
                </Link>
              </div>
              <span className="task-meta-sub">
                {t("tasks.datasetAssets", {
                  documentCount: task.documentCount ?? 0,
                  tableCount: task.tableCount ?? 0,
                })}
              </span>
            </div>

            <div className="task-meta-card">
              <span className="task-meta-label">
                {t("tasks.platformLabel")}
              </span>
              <div className="task-meta-value">
                <Link className="task-meta-link" to="/platforms">
                  <Server aria-hidden="true" size={15} />
                  <span>{task.platformName}</span>
                </Link>
                <span className="tasks-connector-tag">
                  {task.connectorId ?? t("tasks.noConnectorTag")}
                </span>
              </div>
              <span className="task-meta-sub">
                {durationLabel
                  ? `${t("tasks.durationLabel")}: ${durationLabel}`
                  : `${t("tasks.updatedAtLabel")}: ${formatTimestamp(
                      task.updatedAt ?? task.createdAt,
                      i18n.language,
                    )}`}
              </span>
            </div>
          </div>

          <section className="task-flow-card">
            <div className="task-flow-header">
              <h2 className="task-flow-title">{t("tasks.pipelineTitle")}</h2>
              {durationLabel && (
                <span className="task-meta-sub">
                  {t("tasks.durationLabel")}: {durationLabel}
                </span>
              )}
            </div>

            <div className="task-steps">
              {STAGE_ORDER.map((key, index) => {
                const stage = stageByKey.get(key);
                const stageStatus = stage?.status ?? "pending";
                const stageDuration = formatTaskDuration(stage?.durationMs);
                const stageDesc = t(`tasks.stages.${key}Desc`);

                return (
                  <div
                    className={`task-step is-${stageStatus}`}
                    key={key}
                  >
                    <div className="task-step-head">
                      <span className="task-step-name">
                        <StageStatusIcon status={stageStatus} />
                        <span>
                          {index + 1}. {t(`tasks.stages.${key}`)}
                        </span>
                      </span>
                      {stageDuration && (
                        <span className="task-step-duration">
                          {stageDuration}
                        </span>
                      )}
                    </div>
                    <span className="task-step-detail">
                      {stage?.detail || stageDesc}
                    </span>
                  </div>
                );
              })}
            </div>

            {!task.connectorId && (
              <div className="task-notice">
                <span>{t("tasks.noConnectorHint")}</span>
                <Link className="tasks-btn tasks-btn-secondary" to="/platforms">
                  {t("tasks.goToPlatforms")}
                </Link>
              </div>
            )}

            {status === "failed" && task.errorMessage && (
              <div className="tasks-error" role="alert">
                <span>{task.errorMessage}</span>
                {task.connectorId && (
                  <button
                    className="tasks-btn tasks-btn-secondary"
                    disabled={actionBusy}
                    onClick={() => void handleStart()}
                    type="button"
                  >
                    {t("tasks.rerunAction")}
                  </button>
                )}
              </div>
            )}

            {status === "completed" && task.reportId && (
              <div className="task-notice is-success">
                <span>{t("tasks.completedHint")}</span>
                <Link
                  className="tasks-btn tasks-btn-primary"
                  to={`/reports/${task.reportId}`}
                >
                  <FileCheck aria-hidden="true" size={14} />
                  <span>{t("tasks.viewReportAction")}</span>
                </Link>
              </div>
            )}
          </section>

          <TaskFormModal
            datasets={datasets}
            editingTask={task}
            onClose={() => setEditOpen(false)}
            onSubmit={handleSaveEdit}
            open={editOpen}
            platforms={platforms}
          />
        </>
      )}
    </div>
  );
}
