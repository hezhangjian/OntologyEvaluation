import { useEffect, useState } from "react";
import {
  listDatasets,
  listEvaluations,
  listPlatforms,
  listReports,
} from "@ontology-evaluation/api/client";
import type { Report } from "@ontology-evaluation/api/types";
import { ArrowRight, Database, FileCheck, FlaskConical, Server } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge, ErrorAlert } from "@/components/ui/PageUi";
import {
  extractApiError,
  formatDateTime,
  formatPct,
  formatSignedPct,
} from "@/lib/format";
import { ALL_INTEGRATION_MODES } from "@/lib/integration-snippets";

export function OverviewPage() {
  const { t } = useTranslation();
  const [counts, setCounts] = useState({
    datasets: 0,
    platforms: 0,
    evaluations: 0,
    reports: 0,
  });
  const [recentReports, setRecentReports] = useState<Report[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    void Promise.all([
      listDatasets({ limit: 1 }),
      listPlatforms({ limit: 1 }),
      listEvaluations({ limit: 1 }),
      listReports({ limit: 5 }),
    ])
      .then(([ds, plat, ev, rpt]) => {
        if (!active) return;
        setCounts({
          datasets: ds.total ?? 0,
          platforms: plat.total ?? 0,
          evaluations: ev.total ?? 0,
          reports: rpt.total ?? 0,
        });
        setRecentReports(rpt.items ?? []);
      })
      .catch(err => {
        if (active) setError(extractApiError(err));
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("overview.title")}</h1>
          <p className="oe-page-subtitle">{t("overview.subtitle")}</p>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <div className="oe-grid-3">
        <div className="oe-card">
          <div className="oe-card-header">
            <div className="oe-inline-row">
              <Database size={17} />
              <h2 className="oe-card-title">{t("overview.step1Title")}</h2>
            </div>
            <Badge>{counts.datasets}</Badge>
          </div>
          <p className="oe-card-hint" style={{ marginBottom: 14 }}>
            {t("overview.step1Desc")}
          </p>
          <Link className="oe-btn oe-btn-primary" to="/datasets">
            <span>{t("overview.step1Action")}</span>
            <ArrowRight size={14} />
          </Link>
        </div>

        <div className="oe-card">
          <div className="oe-card-header">
            <div className="oe-inline-row">
              <Server size={17} />
              <h2 className="oe-card-title">{t("overview.step2Title")}</h2>
            </div>
            <Badge>{counts.platforms}</Badge>
          </div>
          <p className="oe-card-hint" style={{ marginBottom: 14 }}>
            {t("overview.step2Desc")}
          </p>
          <Link className="oe-btn" to="/platforms">
            <span>{t("overview.step2Action")}</span>
            <ArrowRight size={14} />
          </Link>
        </div>

        <div className="oe-card">
          <div className="oe-card-header">
            <div className="oe-inline-row">
              <FlaskConical size={17} />
              <h2 className="oe-card-title">{t("overview.step3Title")}</h2>
            </div>
            <Badge>{counts.evaluations}</Badge>
          </div>
          <p className="oe-card-hint" style={{ marginBottom: 14 }}>
            {t("overview.step3Desc")}
          </p>
          <Link className="oe-btn" to="/evaluations">
            <span>{t("overview.step3Action")}</span>
            <ArrowRight size={14} />
          </Link>
        </div>
      </div>

      <section className="oe-card">
        <div className="oe-card-header">
          <h2 className="oe-card-title">{t("overview.integrationQuickRef")}</h2>
          <Link className="oe-link-text" to="/platforms">
            {t("platforms.guideToggleOpen")} →
          </Link>
        </div>
        <div className="oe-table-wrap">
          <table className="oe-table">
            <thead>
              <tr>
                <th>{t("platforms.modeLabel")}</th>
                <th>{t("common.description")}</th>
              </tr>
            </thead>
            <tbody>
              {ALL_INTEGRATION_MODES.map(mode => (
                <tr key={mode}>
                  <td style={{ whiteSpace: "nowrap", fontWeight: 500 }}>
                    {t(`modes.${mode}`)}
                  </td>
                  <td className="oe-muted">{t(`modeHints.${mode}`)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {recentReports.length > 0 && (
        <section className="oe-card">
          <div className="oe-card-header">
            <div className="oe-inline-row">
              <FileCheck size={16} />
              <h2 className="oe-card-title">{t("overview.recentReports")}</h2>
            </div>
            <Link className="oe-link-text" to="/reports">
              {t("nav.reports")} ({counts.reports}) →
            </Link>
          </div>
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
                </tr>
              </thead>
              <tbody>
                {recentReports.map(r => {
                  const delta = r.summary?.accuracyDelta ?? 0;
                  return (
                    <tr key={r.id}>
                      <td>
                        <Link className="oe-link-text" to={`/reports/${r.id}`}>
                          {r.name}
                        </Link>
                      </td>
                      <td>{r.platformName}</td>
                      <td>{r.datasetName}</td>
                      <td className="oe-mono">
                        {formatPct(r.summary?.beforeAccuracy)}
                      </td>
                      <td className="oe-mono">
                        <strong>{formatPct(r.summary?.afterAccuracy)}</strong>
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
                      <td className="oe-muted">{formatDateTime(r.updatedAt)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
