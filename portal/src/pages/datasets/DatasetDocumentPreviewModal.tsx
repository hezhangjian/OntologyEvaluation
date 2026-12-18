import { useCallback, useEffect, useRef, useState } from "react";
import {
  downloadDatasetDocument,
  getDownloadDatasetDocumentUrl,
} from "@ontology-evaluation/api/client";
import type { DatasetDocument } from "@ontology-evaluation/api/types";
import { Download, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { extractDatasetApiError } from "./dataset-utils";
import {
  getDocumentPreviewKind,
  getDocumentPreviewLimitBytes,
  getExcelColumnLabel,
  normalizeSheetGrid,
  type NormalizedSheetGrid,
} from "./document-preview";

interface ParsedWorksheet {
  name: string;
  grid: NormalizedSheetGrid;
}

type PreviewState =
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "text"; content: string }
  | { status: "pdf"; objectUrl: string }
  | { status: "docx"; blob: Blob }
  | { status: "xlsx"; sheets: ParsedWorksheet[] };

interface DatasetDocumentPreviewModalProps {
  datasetId: string;
  doc: DatasetDocument;
  onClose: () => void;
}

interface DocxPreviewViewProps {
  blob: Blob;
  loadingLabel: string;
  errorFallback: string;
  onError: (message: string) => void;
}

function DocxPreviewView({
  blob,
  loadingLabel,
  errorFallback,
  onError,
}: DocxPreviewViewProps) {
  const styleContainerRef = useRef<HTMLDivElement | null>(null);
  const bodyContainerRef = useRef<HTMLDivElement | null>(null);
  const [rendering, setRendering] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const styleEl = styleContainerRef.current;
    const bodyEl = bodyContainerRef.current;

    if (!styleEl || !bodyEl) {
      return;
    }

    setRendering(true);
    styleEl.innerHTML = "";
    bodyEl.innerHTML = "";

    void (async () => {
      try {
        const { renderAsync } = await import("docx-preview");
        if (cancelled) {
          return;
        }
        await renderAsync(blob, bodyEl, styleEl, {
          breakPages: true,
          className: "datasets-docx",
          ignoreHeight: false,
          ignoreWidth: false,
          inWrapper: true,
          useBase64URL: true,
        });
        if (!cancelled) {
          setRendering(false);
        }
      } catch (err) {
        if (!cancelled) {
          onError(extractDatasetApiError(err, errorFallback));
        }
      }
    })();

    return () => {
      cancelled = true;
      styleEl.innerHTML = "";
      bodyEl.innerHTML = "";
    };
  }, [blob, errorFallback, onError]);

  return (
    <div className="datasets-preview-docx-shell">
      {rendering && <div className="datasets-state">{loadingLabel}</div>}
      <div
        className="datasets-preview-docx"
        hidden={rendering}
      >
        <div ref={styleContainerRef} />
        <div ref={bodyContainerRef} />
      </div>
    </div>
  );
}

interface XlsxPreviewViewProps {
  sheets: readonly ParsedWorksheet[];
}

function XlsxPreviewView({ sheets }: XlsxPreviewViewProps) {
  const { t } = useTranslation();
  const [activeIndex, setActiveIndex] = useState(0);

  useEffect(() => {
    setActiveIndex(0);
  }, [sheets]);

  if (sheets.length === 0) {
    return (
      <div className="datasets-state">{t("datasets.documents.previewNoSheets")}</div>
    );
  }

  const currentSheet = sheets[activeIndex] ?? sheets[0];
  const { grid } = currentSheet;
  const colIndices = Array.from({ length: grid.columnCount }, (_, idx) => idx);

  return (
    <div className="datasets-preview-xlsx">
      <div className="datasets-preview-sheet-bar" role="tablist">
        {sheets.map((sheet, idx) => {
          const isActive = idx === activeIndex;
          return (
            <button
              aria-selected={isActive}
              className={
                isActive
                  ? "datasets-preview-sheet-tab is-active"
                  : "datasets-preview-sheet-tab"
              }
              key={`${sheet.name}-${idx}`}
              onClick={() => setActiveIndex(idx)}
              role="tab"
              type="button"
            >
              {sheet.name}
            </button>
          );
        })}
      </div>

      {grid.truncated && (
        <div className="datasets-preview-notice">
          {t("datasets.documents.previewSheetTruncated", {
            rows: grid.rows.length,
            totalRows: grid.totalRows,
            cols: grid.columnCount,
            totalCols: grid.totalCols,
          })}
        </div>
      )}

      {grid.rows.length === 0 || grid.columnCount === 0 ? (
        <div className="datasets-state">
          {t("datasets.documents.previewEmptySheet")}
        </div>
      ) : (
        <div className="datasets-preview-sheet-wrap">
          <table className="datasets-preview-sheet-table">
            <thead>
              <tr>
                <th className="datasets-preview-sheet-corner" scope="col">
                  #
                </th>
                {colIndices.map((colIdx) => (
                  <th key={colIdx} scope="col">
                    {getExcelColumnLabel(colIdx)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {grid.rows.map((row, rowIdx) => (
                <tr key={rowIdx}>
                  <th className="datasets-preview-sheet-row-num" scope="row">
                    {rowIdx + 1}
                  </th>
                  {row.map((cell, colIdx) => (
                    <td key={colIdx}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function DatasetDocumentPreviewModal({
  datasetId,
  doc,
  onClose,
}: DatasetDocumentPreviewModalProps) {
  const { t } = useTranslation();
  const [state, setState] = useState<PreviewState>({ status: "loading" });

  const handlePreviewError = useCallback((message: string) => {
    setState({ status: "error", message });
  }, []);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onClose]);

  useEffect(() => {
    let cancelled = false;
    let pdfObjectUrl: string | null = null;

    const loadPreview = async () => {
      if (!doc.id) {
        return;
      }

      const kind = getDocumentPreviewKind(doc.fileName, doc.mimeType);
      if (!kind) {
        setState({
          status: "error",
          message: t("datasets.documents.previewUnsupported"),
        });
        return;
      }

      const limitBytes = getDocumentPreviewLimitBytes(kind);
      if ((doc.sizeBytes ?? 0) > limitBytes) {
        const limitMb = `${Math.round(limitBytes / (1024 * 1024))} MB`;
        setState({
          status: "error",
          message: t("datasets.documents.previewTooLarge", { limit: limitMb }),
        });
        return;
      }

      setState({ status: "loading" });

      try {
        const blob = await downloadDatasetDocument(datasetId, doc.id);
        if (cancelled) {
          return;
        }

        if (kind === "text") {
          const content = await blob.text();
          if (!cancelled) {
            setState({ status: "text", content });
          }
          return;
        }

        if (kind === "pdf") {
          const pdfBlob = new Blob([blob], { type: "application/pdf" });
          pdfObjectUrl = URL.createObjectURL(pdfBlob);
          if (!cancelled) {
            setState({ status: "pdf", objectUrl: pdfObjectUrl });
          }
          return;
        }

        if (kind === "docx") {
          if (!cancelled) {
            setState({ status: "docx", blob });
          }
          return;
        }

        if (kind === "xlsx") {
          const { default: readXlsxFile } = await import(
            "read-excel-file/browser"
          );
          if (cancelled) {
            return;
          }
          const rawSheets = await readXlsxFile(blob);
          if (cancelled) {
            return;
          }
          const sheets: ParsedWorksheet[] = rawSheets.map((item) => ({
            name: item.sheet,
            grid: normalizeSheetGrid(item.data),
          }));
          setState({ status: "xlsx", sheets });
        }
      } catch (err) {
        if (!cancelled) {
          setState({
            status: "error",
            message: extractDatasetApiError(
              err,
              t("datasets.documents.previewError"),
            ),
          });
        }
      }
    };

    void loadPreview();

    return () => {
      cancelled = true;
      if (pdfObjectUrl) {
        URL.revokeObjectURL(pdfObjectUrl);
      }
    };
  }, [datasetId, doc.fileName, doc.id, doc.mimeType, doc.sizeBytes, t]);

  return (
    <div
      className="datasets-modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="datasets-modal datasets-modal-preview"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="datasets-modal-header">
          <h2 className="datasets-modal-title" title={doc.fileName}>
            {doc.fileName}
          </h2>
          <button
            aria-label={t("datasets.close")}
            className="datasets-icon-btn"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        {state.status === "loading" && (
          <div className="datasets-state">
            {t("datasets.documents.previewLoading")}
          </div>
        )}

        {state.status === "error" && (
          <div className="datasets-error" role="alert">
            <span>{state.message}</span>
          </div>
        )}

        {state.status === "text" && (
          <pre className="datasets-preview-code">{state.content}</pre>
        )}

        {state.status === "pdf" && (
          <iframe
            className="datasets-preview-pdf"
            src={state.objectUrl}
            title={doc.fileName ?? "PDF preview"}
          />
        )}

        {state.status === "docx" && (
          <DocxPreviewView
            blob={state.blob}
            errorFallback={t("datasets.documents.previewError")}
            loadingLabel={t("datasets.documents.previewLoading")}
            onError={handlePreviewError}
          />
        )}

        {state.status === "xlsx" && <XlsxPreviewView sheets={state.sheets} />}

        <div className="datasets-modal-actions">
          {doc.id && (
            <a
              className="datasets-btn datasets-btn-secondary"
              download
              href={getDownloadDatasetDocumentUrl(datasetId, doc.id)}
            >
              <Download aria-hidden="true" size={14} />
              <span>{t("datasets.documents.downloadAction")}</span>
            </a>
          )}
          <button
            className="datasets-btn datasets-btn-primary"
            onClick={onClose}
            type="button"
          >
            {t("datasets.close")}
          </button>
        </div>
      </div>
    </div>
  );
}
