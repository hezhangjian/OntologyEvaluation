import { useCallback, useEffect, useRef, useState } from "react";
import {
  exportWorkspaceBackup,
  getSystemHealth,
  listAuditEvents,
  restoreWorkspaceBackup,
} from "@ontology-evaluation/api/client";
import type {
  AuditEvent,
  SystemHealth,
  WorkspaceBackup,
  WorkspaceRestoreResult,
} from "@ontology-evaluation/api/types";
import {
  Activity,
  Archive,
  Download,
  RefreshCw,
  Server,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, ErrorAlert } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import {
  downloadTextFile,
  escapeCsvCell,
  extractApiError,
  formatBytes,
  formatDateTime,
} from "@/lib/format";

function formatUptime(seconds: number | undefined): string {
  const s = seconds ?? 0;
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  if (h > 0) return `${h}h ${m}m`;
  if (m > 0) return `${m}m ${rem}s`;
  return `${rem}s`;
}

export function SystemHealthPanel() {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const [health, setHealth] = useState<SystemHealth | null>(null);
  const [events, setEvents] = useState<AuditEvent[]>([]);
  const [entityFilter, setEntityFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [lastRestore, setLastRestore] = useState<WorkspaceRestoreResult | null>(
    null,
  );
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(
    async (filter = entityFilter) => {
      setLoading(true);
      setError(null);
      try {
        const [h, ev] = await Promise.all([
          getSystemHealth(),
          listAuditEvents({
            limit: 50,
            ...(filter !== "all" ? { entityType: filter } : {}),
          }),
        ]);
        setHealth(h);
        setEvents(ev.items ?? []);
      } catch (err) {
        setError(extractApiError(err));
      } finally {
        setLoading(false);
      }
    },
    [entityFilter],
  );

  useEffect(() => {
    void load(entityFilter);
  }, [load, entityFilter]);

  async function handleExportBackup() {
    setExporting(true);
    setError(null);
    try {
      const backup = await exportWorkspaceBackup();
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      downloadTextFile(
        `ontology-evaluation-backup-${stamp}.json`,
        JSON.stringify(backup, null, 2),
        "application/json;charset=utf-8",
      );
      pushToast(t("settings.system.backupExported"), "success");
      await load(entityFilter);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setExporting(false);
    }
  }

  async function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setRestoring(true);
    setError(null);
    setLastRestore(null);
    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as WorkspaceBackup;
      const result = await restoreWorkspaceBackup(parsed);
      setLastRestore(result);
      pushToast(
        t("settings.system.restoreDone", {
          datasets: result.datasetsImported ?? 0,
          platforms: result.platformsImported ?? 0,
          skipped: result.platformsSkipped ?? 0,
          reports: result.reportsImported ?? 0,
        }),
        "success",
      );
      await load(entityFilter);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRestoring(false);
    }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <section className="oe-card">
        <div className="oe-card-header">
          <div className="oe-inline-row">
            <Server size={16} />
            <h2 className="oe-card-title">
              {t("settings.system.healthTitle")}
            </h2>
            {health && (
              <Badge tone={health.status === "ok" ? "success" : "warning"}>
                {health.status?.toUpperCase()}
              </Badge>
            )}
          </div>
          <button
            className="oe-btn oe-btn-sm"
            disabled={loading}
            onClick={() => void load(entityFilter)}
            type="button"
          >
            <RefreshCw size={12} />
            <span>{t("common.refresh")}</span>
          </button>
        </div>

        {health && (
          <>
            <div
              style={{
                display: "grid",
                gridTemplateColumns: "repeat(auto-fit, minmax(150px, 1fr))",
                gap: 10,
                marginBottom: 14,
              }}
            >
              <div className="oe-stat-card">
                <span className="oe-stat-label">Node.js</span>
                <span className="oe-stat-value" style={{ fontSize: 18 }}>
                  {health.nodeVersion}
                </span>
                <span className="oe-stat-sub">
                  {t("settings.system.uptimeLabel")}:{" "}
                  {formatUptime(health.uptimeSeconds)}
                </span>
              </div>
              <div className="oe-stat-card">
                <span className="oe-stat-label">
                  {t("settings.system.sqliteStorage")}
                </span>
                <span className="oe-stat-value" style={{ fontSize: 18 }}>
                  {formatBytes(health.dbSizeBytes)}
                </span>
                <span className="oe-stat-sub">
                  {t("settings.system.storageSummary", {
                    reports: health.counts?.reports ?? 0,
                    tasks: health.counts?.tasks ?? 0,
                  })}
                </span>
              </div>
              <div className="oe-stat-card">
                <span className="oe-stat-label">
                  {t("settings.system.llmJudgeLabel")}
                </span>
                <span className="oe-stat-value" style={{ fontSize: 18 }}>
                  {health.judgeEnabled
                    ? t("settings.system.llmActive")
                    : t("settings.system.textMode")}
                </span>
                <span className="oe-stat-sub">
                  {health.llmConfigured
                    ? t("settings.system.llmConfigured")
                    : t("settings.system.llmNotSet")}
                </span>
              </div>
              <div className="oe-stat-card">
                <span className="oe-stat-label">
                  {t("settings.system.activeRuns")}
                </span>
                <span className="oe-stat-value" style={{ fontSize: 18 }}>
                  {health.activeRunningTasks ?? 0}
                </span>
                <span className="oe-stat-sub">
                  {t("settings.system.mockAdapters")}:{" "}
                  {health.mockPlatformsEnabled
                    ? t("settings.system.enabled")
                    : t("settings.system.disabled")}
                </span>
              </div>
            </div>

            <div className="oe-inline-row" style={{ flexWrap: "wrap", gap: 8 }}>
              <Badge>
                {t("nav.datasets")}: {health.counts?.datasets ?? 0}
              </Badge>
              <Badge>
                {t("settings.system.documents")}:{" "}
                {health.counts?.datasetDocuments ?? 0}
              </Badge>
              <Badge>
                {t("settings.system.qaPairs")}:{" "}
                {health.counts?.datasetQaPairs ?? 0}
              </Badge>
              <Badge>
                {t("nav.platforms")}: {health.counts?.platforms ?? 0}
              </Badge>
              <Badge>
                {t("nav.tasks")}: {health.counts?.tasks ?? 0}
              </Badge>
              <Badge>
                {t("nav.reports")}: {health.counts?.reports ?? 0}
              </Badge>
            </div>
          </>
        )}
      </section>

      <section className="oe-card">
        <div className="oe-card-header">
          <div className="oe-inline-row">
            <Archive size={16} />
            <h2 className="oe-card-title">
              {t("settings.system.backupTitle")}
            </h2>
          </div>
          <div className="oe-inline-row" style={{ flexWrap: "wrap", gap: 8 }}>
            <button
              className="oe-btn oe-btn-sm oe-btn-primary"
              disabled={exporting}
              onClick={() => void handleExportBackup()}
              type="button"
            >
              <Download size={13} />
              <span>
                {exporting
                  ? t("settings.system.exporting")
                  : t("settings.system.exportBackup")}
              </span>
            </button>
            <button
              className="oe-btn oe-btn-sm"
              disabled={restoring}
              onClick={() => fileInputRef.current?.click()}
              type="button"
            >
              <Upload size={13} />
              <span>
                {restoring
                  ? t("settings.system.restoring")
                  : t("settings.system.restoreBackup")}
              </span>
            </button>
            <input
              accept=".json,application/json"
              onChange={(e) => void handleRestoreFile(e)}
              ref={fileInputRef}
              style={{ display: "none" }}
              type="file"
            />
          </div>
        </div>
        <p className="oe-muted" style={{ fontSize: 13, margin: 0 }}>
          {t("settings.system.backupDesc")}
        </p>
        {lastRestore && (
          <div
            style={{
              marginTop: 12,
              padding: "10px 12px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-sidebar)",
              fontSize: 12.5,
            }}
          >
            <div style={{ fontWeight: 600 }}>
              {t("settings.system.restoreDone", {
                datasets: lastRestore.datasetsImported ?? 0,
                platforms: lastRestore.platformsImported ?? 0,
                skipped: lastRestore.platformsSkipped ?? 0,
                reports: lastRestore.reportsImported ?? 0,
              })}
            </div>
            {(lastRestore.warnings ?? []).length > 0 && (
              <ul style={{ margin: "6px 0 0 18px", padding: 0 }}>
                {(lastRestore.warnings ?? []).map((w, idx) => (
                  <li className="oe-muted" key={idx}>
                    {w}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="oe-card">
        <div className="oe-card-header">
          <div className="oe-inline-row">
            <Activity size={16} />
            <h2 className="oe-card-title">{t("settings.system.auditTitle")}</h2>
          </div>
          <div className="oe-inline-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <select
              aria-label={t("settings.system.filterEntityAria")}
              className="oe-select"
              onChange={(e) => setEntityFilter(e.target.value)}
              style={{ width: "auto", height: 32 }}
              value={entityFilter}
            >
              <option value="all">{t("common.all")}</option>
              <option value="dataset">{t("nav.datasets")}</option>
              <option value="platform">{t("nav.platforms")}</option>
              <option value="task">{t("nav.tasks")}</option>
              <option value="report">{t("nav.reports")}</option>
              <option value="settings">{t("settings.title")}</option>
              <option value="system">
                {t("settings.system.entitySystem")}
              </option>
            </select>
            {events.length > 0 && (
              <button
                className="oe-btn oe-btn-sm"
                onClick={() => {
                  const header =
                    "id,action,entityType,entityId,summary,createdAt";
                  const rows = events.map((ev) =>
                    [
                      escapeCsvCell(ev.id ?? ""),
                      escapeCsvCell(ev.action ?? ""),
                      escapeCsvCell(ev.entityType ?? ""),
                      escapeCsvCell(ev.entityId ?? ""),
                      escapeCsvCell(ev.summary ?? ""),
                      escapeCsvCell(ev.createdAt ?? ""),
                    ].join(","),
                  );
                  downloadTextFile(
                    "workspace-audit-log.csv",
                    `${header}\n${rows.join("\n")}\n`,
                    "text/csv;charset=utf-8",
                  );
                }}
                type="button"
              >
                <Download aria-hidden="true" size={12} />
                <span>{t("settings.system.exportAuditCsv")}</span>
              </button>
            )}
          </div>
        </div>

        {loading && events.length === 0 ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : events.length === 0 ? (
          <div className="oe-empty">{t("common.noData")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("settings.system.colAction")}</th>
                  <th>{t("settings.system.colEntity")}</th>
                  <th>{t("settings.system.colSummary")}</th>
                  <th>{t("common.updatedAt")}</th>
                </tr>
              </thead>
              <tbody>
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="oe-mono" style={{ fontSize: 12 }}>
                      <Badge tone="info">{ev.action}</Badge>
                    </td>
                    <td className="oe-mono oe-muted" style={{ fontSize: 12 }}>
                      {ev.entityType}
                      {ev.entityId ? ` · ${ev.entityId}` : ""}
                    </td>
                    <td>{ev.summary}</td>
                    <td className="oe-muted" style={{ whiteSpace: "nowrap" }}>
                      {formatDateTime(ev.createdAt)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
