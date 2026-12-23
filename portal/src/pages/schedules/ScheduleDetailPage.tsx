import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  deleteSchedule,
  getSchedule,
  listDatasets,
  listPlatforms,
  listScheduleTriggers,
  triggerSchedule,
  updateSchedule,
} from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Platform,
  Schedule,
  ScheduleTrigger,
} from "@ontology-evaluation/api/types";
import {
  ArrowLeft,
  CalendarClock,
  Database,
  FileCheck,
  Pause,
  Pencil,
  Play,
  Server,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router";
import { usePageBreadcrumbs } from "@/components/app-header/BreadcrumbContext";
import { formatTaskDuration } from "@/pages/tasks/task-utils";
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

export function ScheduleDetailPage() {
  const { scheduleId = "" } = useParams();
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();

  const [schedule, setSchedule] = useState<Schedule | null>(null);
  const [triggers, setTriggers] = useState<ScheduleTrigger[]>([]);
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
      { label: t("nav.schedules"), href: "/schedules" },
      { label: schedule?.name || scheduleId },
    ],
    [schedule?.name, scheduleId, t],
  );
  usePageBreadcrumbs(breadcrumbs);

  const loadDetail = useCallback(
    async (silent = false) => {
      if (!scheduleId) return;
      if (silent && pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      if (!silent) {
        setLoading(true);
        setError(null);
        setNotFound(false);
      }
      try {
        const [scheduleData, triggerPage] = await Promise.all([
          getSchedule(scheduleId),
          listScheduleTriggers(scheduleId, { limit: 100 }),
        ]);
        setSchedule(scheduleData);
        setTriggers(triggerPage.items ?? []);
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          setNotFound(true);
          setSchedule(null);
        } else {
          setError(extractScheduleApiError(err, t("schedules.detailLoadError")));
        }
      } finally {
        pollInFlightRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [scheduleId, t],
  );

  useEffect(() => {
    void loadDetail(false);
  }, [loadDetail]);

  const hasRunningTrigger = useMemo(
    () => triggers.some((item) => item.taskStatus === "running"),
    [triggers],
  );

  useEffect(() => {
    if (!hasRunningTrigger) return;
    const timer = window.setInterval(() => {
      void loadDetail(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [hasRunningTrigger, loadDetail]);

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

  const handleSaveEdit = async (values: ScheduleFormSubmitValues) => {
    if (!schedule?.id) return;
    const updated = await updateSchedule(schedule.id, {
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
    setSchedule(updated);
    setEditOpen(false);
  };

  const handleToggleEnabled = async () => {
    if (!schedule?.id || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      const updated = await updateSchedule(schedule.id, {
        enabled: !schedule.enabled,
      });
      setSchedule(updated);
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.toggleError")));
    } finally {
      setActionBusy(false);
    }
  };

  const handleTrigger = async () => {
    if (!schedule?.id || actionBusy) return;
    setActionBusy(true);
    setError(null);
    try {
      await triggerSchedule(schedule.id);
      await loadDetail(true);
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.triggerError")));
    } finally {
      setActionBusy(false);
    }
  };

  const handleDelete = async () => {
    if (
      !schedule?.id ||
      !window.confirm(
        t("schedules.deleteConfirm", { name: schedule.name ?? schedule.id }),
      )
    ) {
      return;
    }
    setError(null);
    try {
      await deleteSchedule(schedule.id);
      navigate("/schedules");
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.deleteError")));
    }
  };

  if (loading && !schedule) {
    return (
      <div className="tasks-page">
        <div className="tasks-state">{t("schedules.loading")}</div>
      </div>
    );
  }

  if (notFound) {
    return (
      <div className="tasks-page">
        <div className="tasks-empty">
          <span>{t("schedules.notFound")}</span>
          <Link className="tasks-btn tasks-btn-secondary" to="/schedules">
            <ArrowLeft aria-hidden="true" size={14} />
            <span>{t("schedules.backToList")}</span>
          </Link>
        </div>
      </div>
    );
  }

  const ruleSummary = schedule
    ? formatScheduleRuleSummary(schedule, t, i18n.language)
    : "";

  return (
    <div className="tasks-page">
      {error && (
        <div className="tasks-error" role="alert">
          <span>{error}</span>
          <button
            className="tasks-btn tasks-btn-secondary"
            onClick={() => void loadDetail(false)}
            type="button"
          >
            {t("schedules.retry")}
          </button>
        </div>
      )}

      {schedule && (
        <>
          <div className="task-detail-header">
            <div className="task-detail-identity">
              <span className="task-detail-icon">
                <CalendarClock aria-hidden="true" size={18} />
              </span>
              <div className="task-detail-titles">
                <div className="task-detail-title-row">
                  <h1 className="task-detail-title">{schedule.name}</h1>
                  <span
                    className={
                      schedule.enabled
                        ? "tasks-status-pill is-completed"
                        : "tasks-status-pill"
                    }
                  >
                    <span className="tasks-status-dot" />
                    <span>
                      {schedule.enabled
                        ? t("schedules.enabledBadge")
                        : t("schedules.disabledBadge")}
                    </span>
                  </span>
                </div>
                {schedule.description && (
                  <p className="task-detail-desc">{schedule.description}</p>
                )}
              </div>
            </div>

            <div className="task-detail-actions">
              <button
                className="tasks-btn tasks-btn-primary"
                disabled={actionBusy}
                onClick={() => void handleTrigger()}
                type="button"
              >
                <Play aria-hidden="true" size={14} />
                <span>
                  {actionBusy
                    ? t("schedules.triggering")
                    : t("schedules.triggerAction")}
                </span>
              </button>

              <button
                className="tasks-btn tasks-btn-secondary"
                disabled={actionBusy}
                onClick={() => void handleToggleEnabled()}
                type="button"
              >
                {schedule.enabled ? (
                  <>
                    <Pause aria-hidden="true" size={14} />
                    <span>{t("schedules.disableAction")}</span>
                  </>
                ) : (
                  <>
                    <Play aria-hidden="true" size={14} />
                    <span>{t("schedules.enableAction")}</span>
                  </>
                )}
              </button>

              <button
                className="tasks-btn tasks-btn-secondary"
                onClick={() => void openEdit()}
                type="button"
              >
                <Pencil aria-hidden="true" size={14} />
                <span>{t("schedules.editAction")}</span>
              </button>

              <button
                aria-label={t("schedules.deleteAction")}
                className="tasks-icon-btn is-danger"
                onClick={() => void handleDelete()}
                title={t("schedules.deleteAction")}
                type="button"
              >
                <Trash2 aria-hidden="true" size={15} />
              </button>
            </div>
          </div>

          {schedule.lastTriggerOutcome === "failed" && schedule.lastError && (
            <div className="tasks-error" role="alert">
              <span>{schedule.lastError}</span>
            </div>
          )}

          <div className="task-meta-grid">
            <div className="task-meta-card">
              <span className="task-meta-label">
                {t("schedules.datasetLabel")}
              </span>
              <div className="task-meta-value">
                <Link
                  className="task-meta-link"
                  to={`/datasets/${schedule.datasetId}`}
                >
                  <Database aria-hidden="true" size={15} />
                  <span>{schedule.datasetName}</span>
                </Link>
              </div>
              <span className="task-meta-sub">
                {t("schedules.runCountLabel")}: {schedule.runCount ?? 0}
              </span>
            </div>

            <div className="task-meta-card">
              <span className="task-meta-label">
                {t("schedules.platformLabel")}
              </span>
              <div className="task-meta-value">
                <Link className="task-meta-link" to="/platforms">
                  <Server aria-hidden="true" size={15} />
                  <span>{schedule.platformName}</span>
                </Link>
                {schedule.connectorId && (
                  <span className="tasks-connector-tag">
                    {schedule.connectorId}
                  </span>
                )}
              </div>
              <span className="task-meta-sub">
                {t("schedules.nextRunLabel")}:{" "}
                {schedule.nextRunAt
                  ? formatTimestampInTimezone(
                      schedule.nextRunAt,
                      i18n.language,
                      schedule.timezone,
                    )
                  : t("schedules.noNextRun")}
              </span>
            </div>

            <div className="task-meta-card">
              <span className="task-meta-label">
                {t("schedules.ruleLabel")}
              </span>
              <div className="task-meta-value">
                <span>{ruleSummary}</span>
                {schedule.timezone && (
                  <span className="tasks-connector-tag">
                    {schedule.timezone}
                  </span>
                )}
              </div>
              <span className="task-meta-sub">
                {t("schedules.policySummaryLabel")}:{" "}
                {t(
                  `schedules.overlapPolicies.${schedule.overlapPolicy ?? "skip"}`,
                )}{" "}
                /{" "}
                {t(
                  `schedules.misfirePolicies.${schedule.misfirePolicy ?? "skip"}`,
                )}
              </span>
            </div>
          </div>

          <section className="task-flow-card">
            <div className="task-flow-header">
              <h2 className="task-flow-title">
                {t("schedules.historyTitle")}
              </h2>
            </div>

            {triggers.length === 0 ? (
              <div className="tasks-empty">
                <span>{t("schedules.historyEmpty")}</span>
              </div>
            ) : (
              <div className="tasks-table-wrap">
                <table className="tasks-table">
                  <thead>
                    <tr>
                      <th>{t("schedules.triggerColTime")}</th>
                      <th>{t("schedules.triggerColPlanned")}</th>
                      <th>{t("schedules.triggerColSource")}</th>
                      <th>{t("schedules.triggerColOutcome")}</th>
                      <th>{t("schedules.triggerColTask")}</th>
                      <th>{t("schedules.triggerColMessage")}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {triggers.map((trigger) => {
                      const durationLabel = formatTaskDuration(
                        trigger.taskDurationMs,
                      );
                      return (
                        <tr key={trigger.id}>
                          <td>
                            <span className="tasks-cell-muted">
                              {formatTimestampInTimezone(
                                trigger.triggeredAt,
                                i18n.language,
                                schedule.timezone,
                              )}
                            </span>
                          </td>
                          <td>
                            <span className="tasks-cell-muted">
                              {trigger.scheduledAt
                                ? formatTimestampInTimezone(
                                    trigger.scheduledAt,
                                    i18n.language,
                                    schedule.timezone,
                                  )
                                : "—"}
                            </span>
                          </td>
                          <td>
                            <span className="schedules-source-tag">
                              {t(
                                `schedules.sources.${trigger.triggerSource ?? "schedule"}`,
                              )}
                            </span>
                          </td>
                          <td>
                            {trigger.outcome && (
                              <span
                                className={`schedules-outcome-pill is-${trigger.outcome}`}
                              >
                                {t(`schedules.outcomes.${trigger.outcome}`)}
                              </span>
                            )}
                          </td>
                          <td>
                            {trigger.taskId ? (
                              <div className="tasks-platform-cell">
                                <Link
                                  className="schedules-inline-link"
                                  to={`/tasks/${trigger.taskId}`}
                                >
                                  {trigger.taskName ?? trigger.taskId}
                                </Link>
                                {trigger.taskStatus && (
                                  <span
                                    className={`tasks-status-pill is-${trigger.taskStatus}`}
                                  >
                                    <span className="tasks-status-dot" />
                                    <span>
                                      {t(
                                        `tasks.statuses.${trigger.taskStatus}`,
                                      )}
                                    </span>
                                  </span>
                                )}
                                {durationLabel && (
                                  <span className="tasks-cell-muted">
                                    {durationLabel}
                                  </span>
                                )}
                                {trigger.taskReportId && (
                                  <Link
                                    aria-label={t("tasks.viewReportAction")}
                                    className="tasks-icon-btn"
                                    title={t("tasks.viewReportAction")}
                                    to={`/reports/${trigger.taskReportId}`}
                                  >
                                    <FileCheck aria-hidden="true" size={14} />
                                  </Link>
                                )}
                              </div>
                            ) : (
                              <span className="tasks-cell-muted">—</span>
                            )}
                          </td>
                          <td>
                            <span className="tasks-sub" title={trigger.message}>
                              {trigger.message || "—"}
                            </span>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <ScheduleFormModal
            datasets={datasets}
            editingSchedule={schedule}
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
