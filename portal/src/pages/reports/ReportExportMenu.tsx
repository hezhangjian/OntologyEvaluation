import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getExportReportUrl } from "@ontology-evaluation/api/client";
import type {
  ReportComparison,
  ReportExportFormat,
} from "@ontology-evaluation/api/types";
import {
  ChevronDown,
  Copy,
  Download,
  FileCode2,
  FileJson,
  FileSpreadsheet,
  FileText,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { buildComparisonMarkdown } from "@/lib/compare-markdown-export";
import {
  downloadTextFile,
  escapeCsvCell,
  triggerUrlDownload,
} from "@/lib/format";

export function ReportExportMenu({
  reportId,
  compact = false,
  onCopyPrSummary,
}: {
  reportId: string;
  compact?: boolean;
  onCopyPrSummary?: () => void;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: 0,
    left: 0,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const reposition = useCallback(() => {
    const rect = btnRef.current?.getBoundingClientRect();
    if (!rect) return;
    const menuWidth = 224;
    const menuHeight = onCopyPrSummary ? 204 : 168;
    const spaceBelow = window.innerHeight - rect.bottom;
    const top =
      spaceBelow < menuHeight + 12 && rect.top > menuHeight + 12
        ? rect.top - menuHeight - 6
        : rect.bottom + 6;
    const left = Math.max(
      12,
      Math.min(window.innerWidth - menuWidth - 12, rect.right - menuWidth),
    );
    setCoords({ top, left });
  }, [onCopyPrSummary]);

  useEffect(() => {
    if (!open) return;
    reposition();
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        !btnRef.current?.contains(target) &&
        !menuRef.current?.contains(target)
      ) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        btnRef.current?.focus();
      }
    };
    const handleScrollOrResize = () => reposition();

    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScrollOrResize, true);
    window.addEventListener("resize", handleScrollOrResize);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScrollOrResize, true);
      window.removeEventListener("resize", handleScrollOrResize);
    };
  }, [open, reposition]);

  const handleDownload = (format: ReportExportFormat) => {
    setOpen(false);
    triggerUrlDownload(getExportReportUrl(reportId, { format }));
  };

  return (
    <div className="rpt-export-dropdown">
      <button
        aria-expanded={open}
        aria-haspopup="menu"
        className={compact ? "oe-btn oe-btn-sm" : "oe-btn"}
        onClick={() => setOpen((prev) => !prev)}
        ref={btnRef}
        type="button"
      >
        <Download aria-hidden="true" size={compact ? 12 : 14} />
        <span>{t("reports.exportMenuBtn")}</span>
        <ChevronDown aria-hidden="true" size={12} />
      </button>

      {open &&
        createPortal(
          <div
            className="rpt-export-menu"
            ref={menuRef}
            role="menu"
            style={{
              position: "fixed",
              top: coords.top,
              left: coords.left,
              right: "auto",
              zIndex: 80,
            }}
          >
            {onCopyPrSummary && (
              <button
                className="rpt-export-item"
                onClick={() => {
                  setOpen(false);
                  onCopyPrSummary();
                }}
                role="menuitem"
                type="button"
              >
                <Copy aria-hidden="true" size={14} />
                <span>{t("reports.copyPrMarkdown")}</span>
              </button>
            )}
            <button
              className="rpt-export-item"
              onClick={() => handleDownload("json")}
              role="menuitem"
              type="button"
            >
              <FileJson aria-hidden="true" size={14} />
              <span>{t("reports.exportJsonBundle")}</span>
            </button>
            <button
              className="rpt-export-item"
              onClick={() => handleDownload("html")}
              role="menuitem"
              type="button"
            >
              <FileCode2 aria-hidden="true" size={14} />
              <span>{t("reports.exportHtmlReport")}</span>
            </button>
            <button
              className="rpt-export-item"
              onClick={() => handleDownload("markdown")}
              role="menuitem"
              type="button"
            >
              <FileText aria-hidden="true" size={14} />
              <span>{t("reports.exportMd")}</span>
            </button>
            <button
              className="rpt-export-item"
              onClick={() => handleDownload("csv")}
              role="menuitem"
              type="button"
            >
              <FileSpreadsheet aria-hidden="true" size={14} />
              <span>{t("reports.exportCsv")}</span>
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}

export function exportComparisonMarkdown(
  comparison: ReportComparison,
  rowsOverride?: ReportComparison["rows"],
): void {
  downloadTextFile(
    "report-comparison.md",
    buildComparisonMarkdown(comparison, rowsOverride),
    "text/markdown;charset=utf-8",
  );
}

export function exportComparisonCsv(
  comparison: ReportComparison,
  rowsOverride?: ReportComparison["rows"],
): void {
  const cols = comparison.reports ?? [];
  const rows = rowsOverride ?? comparison.rows ?? [];

  const headerCells = ["index", "question", "answer", "hasDifference"];
  for (const col of cols) {
    const prefix = col.name || col.reportId || "report";
    headerCells.push(
      escapeCsvCell(`${prefix}_afterStatus`),
      escapeCsvCell(`${prefix}_afterAnswer`),
      escapeCsvCell(`${prefix}_vsBaseline`),
    );
  }

  const dataLines = rows.map((row) => {
    const line = [
      String(row.index ?? ""),
      escapeCsvCell(row.question ?? ""),
      escapeCsvCell(row.answer ?? ""),
      String(Boolean(row.hasDifference)),
    ];
    for (const cell of row.cells ?? []) {
      line.push(
        cell.present ? String(cell.afterStatus ?? "") : "missing",
        escapeCsvCell(cell.afterAnswer ?? ""),
        String(cell.vsBaseline ?? ""),
      );
    }
    return line.join(",");
  });

  downloadTextFile(
    "report-comparison.csv",
    `\uFEFF${[headerCells.join(","), ...dataLines].join("\n")}`,
    "text/csv;charset=utf-8",
  );
}

export function exportComparisonJson(
  comparison: ReportComparison,
  rowsOverride?: ReportComparison["rows"],
): void {
  const payload = rowsOverride
    ? { ...comparison, rows: rowsOverride }
    : comparison;
  downloadTextFile(
    "report-comparison.json",
    JSON.stringify(payload, null, 2),
    "application/json;charset=utf-8",
  );
}
