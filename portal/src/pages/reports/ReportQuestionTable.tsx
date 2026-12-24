import type { ReportItemComparison } from "@ontology-evaluation/api/types";
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  Pencil,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { AnswerDiffView } from "@/components/reports/AnswerDiffView";
import {
  Badge,
  changeBadgeTone,
  matchBadgeTone,
} from "@/components/ui/PageUi";
import { localizeDimensionLabel } from "@/lib/category-i18n";
import { difficultyI18nKey } from "@/lib/connector-badge";
import type { FailureBucketId } from "@/lib/failure-diagnostics";
import type { ReportQuestionFilter } from "./ReportSummarySection";

interface ReportQuestionTableProps {
  items: ReportItemComparison[];
  filteredItems: ReportItemComparison[];
  filter: ReportQuestionFilter;
  onChangeFilter: (next: ReportQuestionFilter) => void;
  failureBucket: FailureBucketId | null;
  keyword: string;
  onChangeKeyword: (next: string) => void;
  showDiff: boolean;
  onToggleDiff: (next: boolean) => void;
  expandedReasons: Record<string, boolean>;
  onToggleReason: (rowKey: string) => void;
  improvedCount: number;
  regressedCount: number;
  wrongAfterCount: number;
  correctAfterCount: number;
  fallbackCount: number;
  humanReviewedCount: number;
  onExportFilteredCsv: () => void;
  onAuditItem: (item: ReportItemComparison) => void;
  onCopyBugTicket: (item: ReportItemComparison) => void;
}

export function ReportQuestionTable({
  items,
  filteredItems,
  filter,
  onChangeFilter,
  failureBucket,
  keyword,
  onChangeKeyword,
  showDiff,
  onToggleDiff,
  expandedReasons,
  onToggleReason,
  improvedCount,
  regressedCount,
  wrongAfterCount,
  correctAfterCount,
  fallbackCount,
  humanReviewedCount,
  onExportFilteredCsv,
  onAuditItem,
  onCopyBugTicket,
}: ReportQuestionTableProps) {
  const { t, i18n } = useTranslation();

  return (
    <section className="oe-card">
      <div className="rpt-toolbar">
        <div className="oe-tabs" style={{ marginBottom: 0 }}>
          <button
            className={filter === "all" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onChangeFilter("all")}
            type="button"
          >
            {t("reports.filterAll")} ({items.length})
          </button>
          <button
            className={filter === "improved" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onChangeFilter("improved")}
            type="button"
          >
            {t("reports.filterImproved")} ({improvedCount})
          </button>
          <button
            className={filter === "regressed" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onChangeFilter("regressed")}
            type="button"
          >
            {t("reports.filterRegressed")} ({regressedCount})
          </button>
          <button
            className={filter === "wrong_after" ? "oe-tab is-active" : "oe-tab"}
            onClick={() => onChangeFilter("wrong_after")}
            type="button"
          >
            {t("reports.filterWrongAfter")} ({wrongAfterCount})
          </button>
          <button
            className={
              filter === "correct_after" ? "oe-tab is-active" : "oe-tab"
            }
            onClick={() => onChangeFilter("correct_after")}
            type="button"
          >
            {t("reports.filterCorrectAfter")} ({correctAfterCount})
          </button>
          {fallbackCount > 0 && (
            <button
              className={filter === "fallback" ? "oe-tab is-active" : "oe-tab"}
              onClick={() => onChangeFilter("fallback")}
              type="button"
            >
              {t("reports.filterFallback")} ({fallbackCount})
            </button>
          )}
          {humanReviewedCount > 0 && (
            <button
              className={
                filter === "human_reviewed" ? "oe-tab is-active" : "oe-tab"
              }
              onClick={() => onChangeFilter("human_reviewed")}
              type="button"
            >
              {t("reports.filterHumanReviewed")} ({humanReviewedCount})
            </button>
          )}
        </div>

        <div className="oe-inline-row">
          <label
            className="oe-inline-row oe-muted"
            style={{ fontSize: 12.5, cursor: "pointer" }}
          >
            <input
              checked={showDiff}
              onChange={(e) => onToggleDiff(e.target.checked)}
              type="checkbox"
            />
            <span>{t("reports.highlightDiff")}</span>
          </label>
          <input
            className="ev-search-input"
            onChange={(e) => onChangeKeyword(e.target.value)}
            placeholder={t("reports.questionSearchPlaceholder")}
            style={{ minWidth: 260, flex: "0 1 280px" }}
            type="search"
            value={keyword}
          />
          {filteredItems.length > 0 &&
            (filter !== "all" ||
              Boolean(failureBucket) ||
              Boolean(keyword.trim()) ||
              filteredItems.length < items.length) && (
              <button
                className="oe-btn oe-btn-sm"
                onClick={onExportFilteredCsv}
                type="button"
              >
                <Download aria-hidden="true" size={12} />
                <span>
                  {t("reports.exportFilteredCsvBtn", {
                    count: filteredItems.length,
                  })}
                </span>
              </button>
            )}
        </div>
      </div>

      <div className="oe-table-wrap">
        <table className="oe-table">
          <thead>
            <tr>
              <th style={{ width: 42 }}>#</th>
              <th style={{ width: "30%" }}>{t("reports.colQuestion")}</th>
              <th style={{ width: "28%" }}>{t("reports.colBefore")}</th>
              <th style={{ width: "28%" }}>{t("reports.colAfter")}</th>
              <th style={{ width: 96 }}>{t("reports.colChange")}</th>
            </tr>
          </thead>
          <tbody>
            {filteredItems.map((item) => {
              const rowKey = String(item.qaPairId || item.index);
              const bStatus = item.beforeStatus ?? "wrong";
              const aStatus = item.afterStatus ?? "wrong";
              const ch = item.change ?? "unchanged";
              const hasReason = Boolean(item.beforeReason || item.afterReason);
              const isExpanded = Boolean(expandedReasons[rowKey]);
              return (
                <tr key={rowKey}>
                  <td className="oe-mono oe-muted">{item.index}</td>
                  <td>
                    <div style={{ fontWeight: 500, marginBottom: 4 }}>
                      {item.question}
                    </div>
                    <div className="oe-muted" style={{ fontSize: 12 }}>
                      {t("datasets.qaPairs.colAnswer")}:{" "}
                      <span style={{ color: "var(--text-primary)" }}>
                        {item.answer}
                      </span>
                    </div>
                    {(hasReason ||
                      item.judgeFallback ||
                      item.humanReviewed ||
                      item.category ||
                      item.difficulty) && (
                      <div
                        className="oe-inline-row"
                        style={{ marginTop: 6, gap: 6 }}
                      >
                        {item.category && (
                          <Badge tone="info">
                            {localizeDimensionLabel(
                              item.category,
                              i18n.language,
                            )}
                          </Badge>
                        )}
                        {item.difficulty && (
                          <Badge>{t(difficultyI18nKey(item.difficulty))}</Badge>
                        )}
                        {item.humanReviewed && (
                          <Badge tone="success">
                            <CheckCircle2 aria-hidden="true" size={11} />
                            <span>{t("reports.humanAuditedBadge")}</span>
                          </Badge>
                        )}
                        {item.judgeFallback && (
                          <Badge tone="warning">
                            {t("reports.judgeFallbackBadge")}
                          </Badge>
                        )}
                        {hasReason && (
                          <button
                            className="oe-btn oe-btn-sm"
                            onClick={() => onToggleReason(rowKey)}
                            type="button"
                          >
                            {isExpanded ? (
                              <ChevronDown size={12} />
                            ) : (
                              <ChevronRight size={12} />
                            )}
                            <span>{t("reports.judgeReason")}</span>
                          </button>
                        )}
                        {item.judgeModel && (
                          <span
                            className="oe-muted oe-mono"
                            style={{ fontSize: 11 }}
                          >
                            {item.judgeModel}
                            {item.judgeLatencyMs
                              ? ` · ${item.judgeLatencyMs}ms`
                              : ""}
                          </span>
                        )}
                      </div>
                    )}
                    {item.judgeError && (
                      <div
                        className="oe-muted"
                        style={{
                          marginTop: 4,
                          fontSize: 11.5,
                          color: "var(--color-warning)",
                        }}
                      >
                        {item.judgeError}
                      </div>
                    )}
                    {item.reviewNote && (
                      <div
                        style={{
                          marginTop: 6,
                          padding: "6px 9px",
                          borderRadius: 6,
                          background: "var(--color-success-soft)",
                          fontSize: 12,
                        }}
                      >
                        <strong>{t("reports.reviewNoteLabel")}: </strong>
                        {item.reviewNote}
                      </div>
                    )}
                    {hasReason && isExpanded && (
                      <div
                        style={{
                          marginTop: 8,
                          padding: "8px 10px",
                          borderRadius: 6,
                          background: "var(--surface-control-track)",
                          fontSize: 12,
                          lineHeight: 1.5,
                        }}
                      >
                        {item.beforeReason && (
                          <div>
                            <strong>{t("reports.colBefore")}: </strong>
                            <span>{item.beforeReason}</span>
                          </div>
                        )}
                        {item.afterReason && (
                          <div style={{ marginTop: item.beforeReason ? 4 : 0 }}>
                            <strong>{t("reports.colAfter")}: </strong>
                            <span>{item.afterReason}</span>
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td>
                    <div
                      style={{
                        marginBottom: 5,
                        display: "flex",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <Badge tone={matchBadgeTone(bStatus)}>
                        {t(`match.${bStatus}`)}
                      </Badge>
                      {item.beforeLatencyMs != null && (
                        <span
                          className="oe-muted oe-mono"
                          style={{ fontSize: 11 }}
                        >
                          {item.beforeLatencyMs}ms
                        </span>
                      )}
                    </div>
                    <div className={item.beforeAnswer ? "" : "oe-muted"}>
                      {item.beforeAnswer || t("reports.emptyAnswer")}
                    </div>
                  </td>
                  <td>
                    <div
                      style={{
                        marginBottom: 5,
                        display: "flex",
                        gap: 6,
                        alignItems: "center",
                      }}
                    >
                      <Badge tone={matchBadgeTone(aStatus)}>
                        {t(`match.${aStatus}`)}
                      </Badge>
                      {item.afterLatencyMs != null && (
                        <span
                          className="oe-muted oe-mono"
                          style={{ fontSize: 11 }}
                        >
                          {item.afterLatencyMs}ms
                        </span>
                      )}
                    </div>
                    <div className={item.afterAnswer ? "" : "oe-muted"}>
                      {showDiff && item.afterAnswer ? (
                        <AnswerDiffView
                          after={item.afterAnswer}
                          before={item.beforeAnswer ?? ""}
                        />
                      ) : (
                        item.afterAnswer || t("reports.emptyAnswer")
                      )}
                    </div>
                  </td>
                  <td>
                    <div
                      style={{
                        display: "flex",
                        flexDirection: "column",
                        gap: 6,
                        alignItems: "flex-start",
                      }}
                    >
                      <Badge tone={changeBadgeTone(ch)}>
                        {t(`change.${ch}`)}
                      </Badge>
                      <button
                        className="oe-btn oe-btn-sm"
                        onClick={() => onAuditItem(item)}
                        type="button"
                      >
                        <Pencil aria-hidden="true" size={11} />
                        <span>{t("reports.auditBtn")}</span>
                      </button>
                      {aStatus !== "correct" && (
                        <button
                          className="oe-btn oe-btn-sm"
                          onClick={() => onCopyBugTicket(item)}
                          title={t("reports.copyIssueHint")}
                          type="button"
                        >
                          <Copy aria-hidden="true" size={11} />
                          <span>{t("reports.copyIssueBtn")}</span>
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </section>
  );
}
