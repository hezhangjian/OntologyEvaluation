import type {
  ComparedReportColumn,
  ReportComparison,
  ReportComparisonRow,
} from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { Badge, matchBadgeTone } from "@/components/ui/PageUi";

export type MatrixFilter = "all" | "diff" | "worse" | "better" | "all_wrong";

interface AgreementStats {
  total: number;
  unanimousPass: number;
  disputed: number;
  unanimousFail: number;
}

interface ReportComparisonMatrixProps {
  comparison: ReportComparison;
  cols: readonly ComparedReportColumn[];
  filteredRows: readonly ReportComparisonRow[];
  agreementStats: AgreementStats;
  viewFullStages: boolean;
  onViewFullStagesChange: (val: boolean) => void;
  matrixFilter: MatrixFilter;
  onMatrixFilterChange: (val: MatrixFilter) => void;
  keyword: string;
  onKeywordChange: (val: string) => void;
}

export function ReportComparisonMatrix({
  comparison,
  cols,
  filteredRows,
  agreementStats,
  viewFullStages,
  onViewFullStagesChange,
  matrixFilter,
  onMatrixFilterChange,
  keyword,
  onKeywordChange,
}: ReportComparisonMatrixProps) {
  const { t } = useTranslation();

  return (
    <section className="oe-card">
      <div className="oe-card-header">
        <h2 className="oe-card-title">
          {t("reports.matrixTitle")} ({comparison.totalAlignedQuestions})
        </h2>
        <div className="oe-tabs" style={{ marginBottom: 0 }}>
          <button
            className={!viewFullStages ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onViewFullStagesChange(false)}
            type="button"
          >
            {t("reports.matrixViewAfterOnly")}
          </button>
          <button
            className={viewFullStages ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onViewFullStagesChange(true)}
            type="button"
          >
            {t("reports.matrixViewFull")}
          </button>
        </div>
      </div>

      {agreementStats.total > 0 && (
        <div style={{ marginBottom: 14 }}>
          <div
            style={{
              display: "flex",
              height: 10,
              borderRadius: 999,
              overflow: "hidden",
              background: "var(--border-subtle)",
              marginBottom: 8,
            }}
          >
            {agreementStats.unanimousPass > 0 && (
              <div
                style={{
                  width: `${(agreementStats.unanimousPass / agreementStats.total) * 100}%`,
                  background: "var(--color-success-bar)",
                }}
                title={`${t("reports.unanimousPass")}: ${agreementStats.unanimousPass}`}
              />
            )}
            {agreementStats.disputed > 0 && (
              <div
                style={{
                  width: `${(agreementStats.disputed / agreementStats.total) * 100}%`,
                  background: "var(--color-accent)",
                }}
                title={`${t("reports.disputedCases")}: ${agreementStats.disputed}`}
              />
            )}
            {agreementStats.unanimousFail > 0 && (
              <div
                style={{
                  width: `${(agreementStats.unanimousFail / agreementStats.total) * 100}%`,
                  background: "#dc2626",
                }}
                title={`${t("reports.unanimousFail")}: ${agreementStats.unanimousFail}`}
              />
            )}
          </div>
          <div className="oe-inline-row" style={{ gap: 12, fontSize: 12 }}>
            <span style={{ color: "var(--color-success)" }}>
              ● {t("reports.unanimousPass")}:{" "}
              <strong>{agreementStats.unanimousPass}</strong>
            </span>
            <button
              className="oe-link-text"
              onClick={() => onMatrixFilterChange("diff")}
              style={{ fontSize: 12 }}
              type="button"
            >
              ● {t("reports.disputedCases")}:{" "}
              <strong>{agreementStats.disputed}</strong>
            </button>
            <button
              className="oe-link-text"
              onClick={() => onMatrixFilterChange("all_wrong")}
              style={{ fontSize: 12, color: "var(--color-danger)" }}
              type="button"
            >
              ● {t("reports.unanimousFail")}:{" "}
              <strong>{agreementStats.unanimousFail}</strong>
            </button>
          </div>
        </div>
      )}

      <div className="rpt-toolbar">
        <div className="oe-tabs" style={{ marginBottom: 0 }}>
          <button
            className={matrixFilter === "all" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onMatrixFilterChange("all")}
            type="button"
          >
            {t("reports.matrixFilterAll")} ({comparison.totalAlignedQuestions})
          </button>
          <button
            className={matrixFilter === "diff" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onMatrixFilterChange("diff")}
            type="button"
          >
            {t("reports.matrixFilterDiff")} (
            {comparison.diffQuestionCount ?? 0})
          </button>
          <button
            className={
              matrixFilter === "better" ? "oe-tab is-active" : "oe-tab"
            }
            onClick={() => onMatrixFilterChange("better")}
            type="button"
          >
            {t("reports.matrixFilterBetter")}
          </button>
          <button
            className={matrixFilter === "worse" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onMatrixFilterChange("worse")}
            type="button"
          >
            {t("reports.matrixFilterWorse")}
          </button>
          <button
            className={
              matrixFilter === "all_wrong" ? "oe-tab is-active" : "oe-tab"
            }
            onClick={() => onMatrixFilterChange("all_wrong")}
            type="button"
          >
            {t("reports.matrixFilterAllWrong")} (
            {comparison.allWrongQuestionCount ?? 0})
          </button>
        </div>

        <input
          className="ev-search-input"
          onChange={(e) => onKeywordChange(e.target.value)}
          placeholder={t("reports.questionSearchPlaceholder")}
          style={{ minWidth: 280, flex: "0 1 320px" }}
          type="search"
          value={keyword}
        />
      </div>

      {filteredRows.length === 0 ? (
        <div className="oe-empty">{t("common.noData")}</div>
      ) : (
        <div className="oe-table-wrap">
          <table className="oe-table rpt-compare-table">
            <thead>
              <tr>
                <th style={{ width: 44, minWidth: 44 }}>#</th>
                <th style={{ minWidth: 260 }}>{t("reports.colQuestion")}</th>
                {cols.map((col) => (
                  <th key={col.reportId}>
                    {col.name}
                    {col.isBaseline ? ` (${t("reports.baselineBadge")})` : ""}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filteredRows.map((row) => (
                <tr key={row.questionKey}>
                  <td className="oe-mono oe-muted">{row.index}</td>
                  <td>
                    <div style={{ fontWeight: 500, marginBottom: 4 }}>
                      {row.question}
                    </div>
                    <div className="oe-muted" style={{ fontSize: 12 }}>
                      {t("datasets.qaPairs.colAnswer")}:{" "}
                      <span style={{ color: "var(--text-primary)" }}>
                        {row.answer || "—"}
                      </span>
                    </div>
                  </td>

                  {(row.cells ?? []).map((cell) => {
                    if (!cell.present) {
                      return (
                        <td className="oe-muted" key={cell.reportId}>
                          <Badge>{t("reports.vsMissing")}</Badge>
                        </td>
                      );
                    }
                    const cellCls =
                      cell.vsBaseline === "better"
                        ? "rpt-cell-better"
                        : cell.vsBaseline === "worse"
                          ? "rpt-cell-worse"
                          : "";
                    const aStatus = cell.afterStatus ?? "wrong";
                    const bStatus = cell.beforeStatus ?? "wrong";
                    return (
                      <td className={cellCls} key={cell.reportId}>
                        <div
                          className="oe-inline-row"
                          style={{ gap: 5, marginBottom: 5 }}
                        >
                          <Badge tone={matchBadgeTone(cell.afterStatus ?? undefined)}>
                            {t(`match.${aStatus}`)}
                          </Badge>
                          {cell.vsBaseline === "better" && (
                            <Badge tone="success">↑ vs Base</Badge>
                          )}
                          {cell.vsBaseline === "worse" && (
                            <Badge tone="danger">↓ vs Base</Badge>
                          )}
                        </div>

                        {viewFullStages && (
                          <div
                            className="oe-muted"
                            style={{
                              fontSize: 11.5,
                              marginBottom: 5,
                              paddingBottom: 5,
                              borderBottom: "1px dashed var(--border-subtle)",
                            }}
                          >
                            <strong>{t("reports.beforeLabel")}:</strong>{" "}
                            {cell.beforeAnswer || t("reports.emptyAnswer")} (
                            {t(`match.${bStatus}`)})
                          </div>
                        )}

                        <div className={cell.afterAnswer ? "" : "oe-muted"}>
                          {cell.afterAnswer || t("reports.emptyAnswer")}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
