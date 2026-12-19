import type { Report } from "@ontology-evaluation/api/types";
import {
  Database,
  FileCheck,
  GitCompare,
  Server,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Link } from "react-router";
import { Badge } from "@/components/ui/PageUi";
import { formatPct, formatSignedPct } from "@/lib/format";
import { formatTimestamp } from "@/pages/datasets/dataset-utils";
import { ReportExportMenu } from "./ReportExportMenu";

export interface ReportsTableProps {
  filteredItems: readonly Report[];
  totalItemCount: number;
  selectedIds: readonly string[];
  onToggleSelect: (reportId: string) => void;
  onToggleSelectAllVisible: () => void;
  onRequestDelete: (report: Report) => void;
}

export function ReportsTable({
  filteredItems,
  totalItemCount,
  selectedIds,
  onToggleSelect,
  onToggleSelectAllVisible,
  onRequestDelete,
}: ReportsTableProps) {
  const { t, i18n } = useTranslation();

  const allVisibleSelected =
    filteredItems.length > 0 &&
    filteredItems.every((r) => Boolean(r.id && selectedIds.includes(r.id)));

  return (
    <div className="reports-table-wrap">
      <table className="reports-table">
        <thead>
          <tr>
            <th className="is-checkbox">
              <input
                aria-label={t("reports.selectAllVisible")}
                checked={allVisibleSelected}
                onChange={onToggleSelectAllVisible}
                type="checkbox"
              />
            </th>
            <th>{t("reports.colName")}</th>
            <th>{t("reports.colPlatform")}</th>
            <th>{t("reports.colDataset")}</th>
            <th>
              {t("evaluations.beforeCol")} → {t("evaluations.afterCol")}
            </th>
            <th className="is-created">{t("reports.colCreatedAt")}</th>
            <th className="is-actions">{t("reports.colActions")}</th>
          </tr>
        </thead>
        <tbody>
          {filteredItems.map((rpt) => {
            const s = rpt.summary;
            const delta = s?.accuracyDelta ?? 0;
            const checked = rpt.id ? selectedIds.includes(rpt.id) : false;

            return (
              <tr className="reports-row" key={rpt.id}>
                <td className="is-checkbox">
                  <input
                    aria-label={t("common.selectItem", {
                      name: rpt.name ?? "",
                    })}
                    checked={checked}
                    onChange={() => rpt.id && onToggleSelect(rpt.id)}
                    type="checkbox"
                  />
                </td>
                <td>
                  <div className="reports-name-cell">
                    <span className="reports-row-icon">
                      <FileCheck aria-hidden="true" size={15} />
                    </span>
                    <div className="reports-name-meta">
                      <Link
                        className="reports-name"
                        title={rpt.name}
                        to={`/reports/${rpt.id}`}
                      >
                        {rpt.name}
                      </Link>
                      {rpt.tags && rpt.tags.length > 0 && (
                        <div
                          className="oe-inline-row"
                          style={{ marginTop: 2, gap: 4, flexWrap: "wrap" }}
                        >
                          {rpt.tags.slice(0, 4).map((tg) => (
                            <span
                              className="reports-sub oe-mono"
                              key={tg}
                              style={{ fontSize: 11 }}
                            >
                              #{tg}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </td>
                <td>
                  <div className="reports-platform-cell">
                    <span className="reports-platform-pill">
                      <Server aria-hidden="true" size={14} />
                      <span>{rpt.platformName}</span>
                    </span>
                    {rpt.connectorId && (
                      <span className="reports-connector-tag">
                        {rpt.connectorId}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <div className="reports-name-meta">
                    <span className="reports-dataset-name">
                      <Database aria-hidden="true" size={14} />
                      <span>{rpt.datasetName}</span>
                    </span>
                    {s?.totalQuestions != null && (
                      <span className="reports-sub">
                        {t("evaluations.casesUnit", {
                          count: s.totalQuestions,
                        })}
                      </span>
                    )}
                  </div>
                </td>
                <td>
                  <div
                    className="oe-inline-row"
                    style={{ gap: 5, flexWrap: "wrap" }}
                  >
                    <span className="oe-mono" style={{ whiteSpace: "nowrap" }}>
                      {formatPct(s?.beforeAccuracy)} →{" "}
                      <strong>{formatPct(s?.afterAccuracy)}</strong>
                    </span>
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
                    {rpt.gateResult?.configured && (
                      <Badge
                        tone={rpt.gateResult.passed ? "success" : "danger"}
                      >
                        {rpt.gateResult.passed
                          ? t("evaluations.gatePass")
                          : t("evaluations.gateFail")}
                      </Badge>
                    )}
                    {rpt.ontologyQuality?.qualityScore != null && (
                      <Badge
                        tone={
                          rpt.ontologyQuality.qualityScore >= 80
                            ? "success"
                            : rpt.ontologyQuality.qualityScore >= 60
                              ? "warning"
                              : "danger"
                        }
                      >
                        {t("reports.ontologyScoreBadge", {
                          score: rpt.ontologyQuality.qualityScore,
                        })}
                      </Badge>
                    )}
                  </div>
                </td>
                <td className="reports-cell-muted is-created">
                  {formatTimestamp(rpt.updatedAt ?? rpt.createdAt, i18n.language)}
                </td>
                <td className="is-actions">
                  <div className="reports-row-actions">
                    {totalItemCount >= 2 && rpt.id && (
                      <button
                        aria-label={t("reports.compareBtn")}
                        className="reports-icon-btn"
                        onClick={() => onToggleSelect(rpt.id!)}
                        title={t("reports.compareBtn")}
                        type="button"
                      >
                        <GitCompare aria-hidden="true" size={14} />
                      </button>
                    )}

                    {rpt.id && <ReportExportMenu compact reportId={rpt.id} />}

                    <button
                      aria-label={t("reports.deleteAction")}
                      className="reports-icon-btn is-danger"
                      onClick={() => onRequestDelete(rpt)}
                      title={t("reports.deleteAction")}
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
  );
}
