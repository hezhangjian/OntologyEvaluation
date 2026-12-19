import type { Report } from "@ontology-evaluation/api/types";
import { Download, GitCompare, Tag, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/PageUi";

export interface ReportsSelectionBarProps {
  items: readonly Report[];
  selectedIds: readonly string[];
  batchTagText: string;
  applyingBatchTag: boolean;
  exportingBundle: boolean;
  deletingBatch: boolean;
  onBatchTagTextChange: (value: string) => void;
  onBatchAddTag: () => void;
  onSelectSameDataset: () => void;
  onGoCompare: (ids: string[]) => void;
  onBatchExport: () => void;
  onOpenBatchDelete: () => void;
  onClearSelection: () => void;
}

export function ReportsSelectionBar({
  items,
  selectedIds,
  batchTagText,
  applyingBatchTag,
  exportingBundle,
  deletingBatch,
  onBatchTagTextChange,
  onBatchAddTag,
  onSelectSameDataset,
  onGoCompare,
  onBatchExport,
  onOpenBatchDelete,
  onClearSelection,
}: ReportsSelectionBarProps) {
  const { t } = useTranslation();

  if (selectedIds.length === 0) {
    return null;
  }

  return (
    <div className="rpt-selection-bar">
      <div className="oe-inline-row">
        {selectedIds.slice(0, 6).map((id, idx) => {
          const found = items.find((r) => r.id === id);
          return (
            <Badge key={id} tone={idx === 0 ? "info" : "neutral"}>
              {idx === 0 ? `[${t("reports.baselineBadge")}] ` : ""}
              {found?.name ?? id}
            </Badge>
          );
        })}
        <span className="oe-muted" style={{ fontSize: 12 }}>
          {t("reports.selectionHint")}
        </span>
      </div>

      <div className="oe-inline-row" style={{ flexWrap: "wrap", gap: 6 }}>
        <input
          aria-label={t("reports.batchTagPlaceholder")}
          className="oe-input"
          disabled={applyingBatchTag}
          onChange={(e) => onBatchTagTextChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              onBatchAddTag();
            }
          }}
          placeholder={t("reports.batchTagPlaceholder")}
          style={{ width: 120, height: 28, fontSize: 12 }}
          type="text"
          value={batchTagText}
        />
        <button
          className="oe-btn oe-btn-sm"
          disabled={applyingBatchTag || !batchTagText.trim()}
          onClick={onBatchAddTag}
          type="button"
        >
          <Tag size={12} />
          <span>{t("reports.batchTagBtn")}</span>
        </button>
        {selectedIds.length === 1 && items.length >= 2 && (
          <button
            className="oe-btn oe-btn-sm"
            onClick={onSelectSameDataset}
            type="button"
          >
            {t("reports.selectSameDatasetBtn")}
          </button>
        )}
        <button
          className="oe-btn oe-btn-sm oe-btn-primary"
          disabled={selectedIds.length < 2}
          onClick={() => onGoCompare([...selectedIds])}
          type="button"
        >
          <GitCompare size={12} />
          <span>
            {t("reports.compareWithCountBtn", {
              count: Math.min(6, selectedIds.length),
            })}
          </span>
        </button>
        <button
          className="oe-btn oe-btn-sm"
          disabled={exportingBundle}
          onClick={onBatchExport}
          type="button"
        >
          <Download size={12} />
          <span>
            {t("reports.batchExportBtn", { count: selectedIds.length })}
          </span>
        </button>
        <button
          className="oe-btn oe-btn-sm oe-btn-danger"
          disabled={deletingBatch}
          onClick={onOpenBatchDelete}
          type="button"
        >
          <Trash2 size={12} />
          <span>
            {t("reports.batchDeleteBtn", { count: selectedIds.length })}
          </span>
        </button>
        <button
          className="oe-btn oe-btn-sm"
          onClick={onClearSelection}
          type="button"
        >
          {t("common.clear")}
        </button>
      </div>
    </div>
  );
}
