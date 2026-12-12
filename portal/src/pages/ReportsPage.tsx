import { useCallback, useEffect, useState } from "react";
import {
  deleteReport,
  listReports,
  regradeReport,
} from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import { Code2, FileCheck, RefreshCw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import {
  Badge,
  ErrorAlert,
  IntegrationGuidePanel,
  Modal,
} from "@/components/ui/PageUi";
import {
  extractApiError,
  formatDateTime,
  formatPct,
  formatSignedPct,
} from "@/lib/format";

export function ReportsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mcpGuideOpen, setMcpGuideOpen] = useState(false);
  const [regradingId, setRegradingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listReports({ limit: 200 });
      setItems(res.items ?? []);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleDelete = async (rpt: Report) => {
    if (!rpt.id || !window.confirm(t("common.confirmDelete"))) return;
    try {
      await deleteReport(rpt.id);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  const handleRegrade = async (rpt: Report) => {
    if (!rpt.id || regradingId) return;
    setRegradingId(rpt.id);
    setError(null);
    try {
      await regradeReport(rpt.id);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRegradingId(null);
    }
  };

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("nav.reports")}</h1>
          <p className="oe-page-subtitle">{t("reports.subtitle")}</p>
        </div>
        <div className="oe-header-actions">
          <button
            className="oe-btn oe-btn-primary"
            onClick={() => setMcpGuideOpen(true)}
            type="button"
          >
            <Code2 size={14} />
            <span>{t("reports.mcpWriteBtn")}</span>
          </button>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <section className="oe-card">
        {loading ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : items.length === 0 ? (
          <div className="oe-empty">{t("reports.noReports")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("nav.platforms")}</th>
                  <th>{t("nav.datasets")}</th>
                  <th>{t("evaluations.beforeCol")}</th>
                  <th>{t("evaluations.afterCol")}</th>
                  <th>{t("evaluations.upliftCol")}</th>
                  <th>{t("common.updatedAt")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(rpt => {
                  const s = rpt.summary;
                  const delta = s?.accuracyDelta ?? 0;
                  return (
                    <tr key={rpt.id}>
                      <td>
                        <div className="oe-inline-row" style={{ gap: 6 }}>
                          <Link
                            className="oe-link-text"
                            style={{ fontSize: 13.5 }}
                            to={`/reports/${rpt.id}`}
                          >
                            {rpt.name}
                          </Link>
                          <Badge
                            tone={s?.judgeMode === "llm" ? "success" : "neutral"}
                          >
                            {s?.judgeMode === "llm"
                              ? t("reports.judgeModeLlm")
                              : t("reports.judgeModeText")}
                          </Badge>
                        </div>
                      </td>
                      <td>
                        <div>{rpt.platformName}</div>
                        <div className="oe-muted" style={{ fontSize: 11.5 }}>
                          {t(`modes.${rpt.integrationMode ?? "http_sync"}`)}
                        </div>
                      </td>
                      <td>{rpt.datasetName}</td>
                      <td className="oe-mono">
                        {formatPct(s?.beforeAccuracy)} ({s?.beforeCorrectCount ?? 0}/
                        {s?.totalQuestions ?? 0})
                      </td>
                      <td className="oe-mono">
                        <strong>{formatPct(s?.afterAccuracy)}</strong> (
                        {s?.afterCorrectCount ?? 0}/{s?.totalQuestions ?? 0})
                      </td>
                      <td>
                        <Badge
                          tone={
                            delta > 0
                              ? "success"
                              : delta < 0
                                ? "danger"
                                : "neutral"
                          }
                        >
                          {formatSignedPct(delta)}
                        </Badge>
                      </td>
                      <td className="oe-muted">
                        {formatDateTime(rpt.updatedAt)}
                      </td>
                      <td>
                        <div className="oe-inline-row">
                          <Link
                            className="oe-btn oe-btn-sm oe-btn-primary"
                            to={`/reports/${rpt.id}`}
                          >
                            <FileCheck size={12} />
                            <span>{t("common.view")}</span>
                          </Link>
                          <button
                            className="oe-btn oe-btn-sm"
                            disabled={regradingId !== null}
                            onClick={() => void handleRegrade(rpt)}
                            title={t("reports.regradeBtn")}
                            type="button"
                          >
                            <RefreshCw size={12} />
                            <span>
                              {regradingId === rpt.id
                                ? t("reports.regrading")
                                : t("reports.regradeBtn")}
                            </span>
                          </button>
                          <button
                            className="oe-btn oe-btn-sm oe-btn-danger"
                            onClick={() => handleDelete(rpt)}
                            type="button"
                          >
                            <Trash2 size={12} />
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
      </section>

      <Modal
        onClose={() => setMcpGuideOpen(false)}
        open={mcpGuideOpen}
        title={t("reports.mcpModalTitle")}
        wide
      >
        <IntegrationGuidePanel lockedMode="mcp" />
      </Modal>
    </div>
  );
}
