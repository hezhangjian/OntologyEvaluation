import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ApiError,
  listDatasets,
  listPlatforms,
  listReports,
  listTasks,
} from "@ontology-evaluation/api/client";
import type { Report, Task, TaskStatus } from "@ontology-evaluation/api/types";
import {
  ArrowRight,
  Check,
  Database,
  FileCheck,
  ListTodo,
  Server,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import "@/pages/tasks/TasksPage.css";
import "./OverviewPage.css";

function extractOverviewError(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function OverviewPage() {
  const { t, i18n } = useTranslation();

  const [tasks, setTasks] = useState<Task[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [counts, setCounts] = useState({
    tasks: 0,
    reports: 0,
    datasets: 0,
    platforms: 0,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const pollInFlightRef = useRef(false);

  const loadOverview = useCallback(
    async (silent = false) => {
      if (silent && pollInFlightRef.current) return;
      pollInFlightRef.current = true;
      if (!silent) {
        setLoading(true);
        setError(null);
      }
      try {
        const [taskPage, reportPage, datasetPage, platformPage] =
          await Promise.all([
            listTasks({ limit: 50 }),
            listReports({ limit: 5 }),
            listDatasets({ limit: 1 }),
            listPlatforms({ limit: 1 }),
          ]);
        const taskItems = taskPage.items ?? [];
        const reportItems = reportPage.items ?? [];
        setTasks(taskItems);
        setReports(reportItems);
        setCounts({
          tasks: taskPage.total ?? taskItems.length,
          reports: reportPage.total ?? reportItems.length,
          datasets: datasetPage.total ?? datasetPage.items?.length ?? 0,
          platforms: platformPage.total ?? platformPage.items?.length ?? 0,
        });
      } catch (err) {
        if (!silent) {
          setError(extractOverviewError(err, t("overview.loadError")));
        }
      } finally {
        pollInFlightRef.current = false;
        if (!silent) {
          setLoading(false);
        }
      }
    },
    [t],
  );

  useEffect(() => {
    void loadOverview(false);
  }, [loadOverview]);

  const runningCount = useMemo(
    () => tasks.filter((item) => item.status === "running").length,
    [tasks],
  );

  const failedCount = useMemo(
    () => tasks.filter((item) => item.status === "failed").length,
    [tasks],
  );

  useEffect(() => {
    if (runningCount === 0) return;
    const timer = window.setInterval(() => {
      void loadOverview(true);
    }, 1500);
    return () => window.clearInterval(timer);
  }, [loadOverview, runningCount]);

  if (loading) {
    return (
      <div className="overview-page">
        <div className="overview-state">{t("overview.loading")}</div>
      </div>
    );
  }

  const recentTasks = tasks.slice(0, 5);
  const showQuickStart = counts.tasks === 0 && counts.reports === 0;

  return (
    <div className="overview-page">
      {error && (
        <div className="overview-error" role="alert">
          <span>{error}</span>
          <button
            className="overview-btn-secondary"
            onClick={() => void loadOverview(false)}
            type="button"
          >
            {t("overview.retry")}
          </button>
        </div>
      )}

      <div className="overview-stats-grid">
        <Link className="overview-stat-card" to="/tasks">
          <div className="overview-stat-head">
            <span className="overview-stat-label">{t("nav.tasks")}</span>
            <span className="overview-stat-icon">
              <ListTodo aria-hidden="true" size={15} />
            </span>
          </div>
          <span className="overview-stat-value">{counts.tasks}</span>
          {runningCount > 0 ? (
            <span className="overview-stat-sub is-running">
              <span
                className="tasks-status-dot"
                style={{ background: "#2563eb" }}
              />
              <span>
                {t("overview.runningCount", { count: runningCount })}
              </span>
            </span>
          ) : failedCount > 0 ? (
            <span className="overview-stat-sub is-failed">
              {t("overview.failedCount", { count: failedCount })}
            </span>
          ) : (
            <span className="overview-stat-sub">{t("overview.tasksHint")}</span>
          )}
        </Link>

        <Link className="overview-stat-card" to="/reports">
          <div className="overview-stat-head">
            <span className="overview-stat-label">{t("nav.reports")}</span>
            <span className="overview-stat-icon">
              <FileCheck aria-hidden="true" size={15} />
            </span>
          </div>
          <span className="overview-stat-value">{counts.reports}</span>
          <span className="overview-stat-sub">{t("overview.reportsHint")}</span>
        </Link>

        <Link className="overview-stat-card" to="/datasets">
          <div className="overview-stat-head">
            <span className="overview-stat-label">{t("nav.datasets")}</span>
            <span className="overview-stat-icon">
              <Database aria-hidden="true" size={15} />
            </span>
          </div>
          <span className="overview-stat-value">{counts.datasets}</span>
          <span className="overview-stat-sub">
            {t("overview.datasetsHint")}
          </span>
        </Link>

        <Link className="overview-stat-card" to="/platforms">
          <div className="overview-stat-head">
            <span className="overview-stat-label">{t("nav.platforms")}</span>
            <span className="overview-stat-icon">
              <Server aria-hidden="true" size={15} />
            </span>
          </div>
          <span className="overview-stat-value">{counts.platforms}</span>
          <span className="overview-stat-sub">
            {t("overview.platformsHint")}
          </span>
        </Link>
      </div>

      {showQuickStart ? (
        <section className="overview-guide-section">
          <h2 className="overview-section-title">{t("overview.guideTitle")}</h2>
          <div className="overview-guide-grid">
            <div className="overview-guide-card">
              <div className="overview-guide-top">
                <div className="overview-guide-head">
                  <h3 className="overview-guide-title">
                    {t("overview.guideStep1Title")}
                  </h3>
                  {counts.datasets > 0 && (
                    <span className="overview-ready-pill">
                      <Check aria-hidden="true" size={12} />
                      <span>{t("overview.readyBadge")}</span>
                    </span>
                  )}
                </div>
                <p className="overview-guide-desc">
                  {t("overview.guideStep1Desc")}
                </p>
              </div>
              <Link className="overview-guide-link" to="/datasets">
                <span>{t("overview.guideStep1Action")}</span>
                <ArrowRight aria-hidden="true" size={14} />
              </Link>
            </div>

            <div className="overview-guide-card">
              <div className="overview-guide-top">
                <div className="overview-guide-head">
                  <h3 className="overview-guide-title">
                    {t("overview.guideStep2Title")}
                  </h3>
                  {counts.platforms > 0 && (
                    <span className="overview-ready-pill">
                      <Check aria-hidden="true" size={12} />
                      <span>{t("overview.readyBadge")}</span>
                    </span>
                  )}
                </div>
                <p className="overview-guide-desc">
                  {t("overview.guideStep2Desc")}
                </p>
              </div>
              <Link className="overview-guide-link" to="/platforms">
                <span>{t("overview.guideStep2Action")}</span>
                <ArrowRight aria-hidden="true" size={14} />
              </Link>
            </div>

            <div className="overview-guide-card">
              <div className="overview-guide-top">
                <div className="overview-guide-head">
                  <h3 className="overview-guide-title">
                    {t("overview.guideStep3Title")}
                  </h3>
                </div>
                <p className="overview-guide-desc">
                  {t("overview.guideStep3Desc")}
                </p>
              </div>
              <Link className="overview-guide-link" to="/tasks">
                <span>{t("overview.guideStep3Action")}</span>
                <ArrowRight aria-hidden="true" size={14} />
              </Link>
            </div>
          </div>
        </section>
      ) : (
        <div className="overview-panels-grid">
          <section className="overview-panel">
            <div className="overview-panel-header">
              <h2 className="overview-section-title">
                {t("overview.recentTasksTitle")}
              </h2>
              <Link className="overview-panel-link" to="/tasks">
                <span>{t("overview.viewAll")}</span>
                <ArrowRight aria-hidden="true" size={13} />
              </Link>
            </div>
            {recentTasks.length === 0 ? (
              <div className="overview-panel-empty">
                {t("overview.emptyTasks")}
              </div>
            ) : (
              <ul className="overview-list">
                {recentTasks.map((task) => {
                  const status: TaskStatus = task.status ?? "pending";
                  return (
                    <li className="overview-list-item" key={task.id}>
                      <Link
                        className="overview-item-link"
                        to={`/tasks/${task.id}`}
                      >
                        <div className="overview-item-main">
                          <span className="overview-item-name">
                            {task.name}
                          </span>
                          <span className="overview-item-meta">
                            {task.datasetName} · {task.platformName}
                          </span>
                        </div>
                        <div className="overview-item-right">
                          <span className={`tasks-status-pill is-${status}`}>
                            <span className="tasks-status-dot" />
                            <span>{t(`tasks.statuses.${status}`)}</span>
                          </span>
                        </div>
                      </Link>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          <section className="overview-panel">
            <div className="overview-panel-header">
              <h2 className="overview-section-title">
                {t("overview.recentReportsTitle")}
              </h2>
              <Link className="overview-panel-link" to="/reports">
                <span>{t("overview.viewAll")}</span>
                <ArrowRight aria-hidden="true" size={13} />
              </Link>
            </div>
            {reports.length === 0 ? (
              <div className="overview-panel-empty">
                {t("overview.emptyReports")}
              </div>
            ) : (
              <ul className="overview-list">
                {reports.map((report) => (
                  <li className="overview-list-item" key={report.id}>
                    <Link
                      className="overview-item-link"
                      to={`/reports/${report.id}`}
                    >
                      <div className="overview-item-main">
                        <span className="overview-item-name">
                          {report.name}
                        </span>
                        <span className="overview-item-meta">
                          {report.platformName} · {report.datasetName}
                        </span>
                      </div>
                      <div className="overview-item-right">
                        <span className="overview-item-time">
                          {formatTimestamp(report.createdAt, i18n.language)}
                        </span>
                      </div>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
