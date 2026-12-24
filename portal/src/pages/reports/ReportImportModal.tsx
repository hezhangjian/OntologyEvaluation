import {
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { importReports } from "@ontology-evaluation/api/client";
import type { ImportReportsResp } from "@ontology-evaluation/api/types";
import { FileArchive, FileJson, Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { formatFileSize } from "@/pages/datasets/dataset-utils";
import {
  extractReportApiError,
  isSupportedReportImportFileName,
} from "./report-utils";

interface ReportImportModalProps {
  open: boolean;
  onClose: () => void;
  onImported: (result: ImportReportsResp) => void;
}

export function ReportImportModal({
  open,
  onClose,
  onImported,
}: ReportImportModalProps) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) {
      setSelectedFile(null);
      setDragActive(false);
      setImporting(false);
      setError(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !importing) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [importing, onClose, open]);

  if (!open) {
    return null;
  }

  const acceptCandidateFile = (candidate: File | null) => {
    if (!candidate) {
      setSelectedFile(null);
      return;
    }
    if (!isSupportedReportImportFileName(candidate.name)) {
      setSelectedFile(null);
      setError(t("reports.importUnsupportedFormat"));
      return;
    }
    setError(null);
    setSelectedFile(candidate);
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    acceptCandidateFile(event.target.files?.[0] ?? null);
    event.target.value = "";
  };

  const handleDragOver = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    if (!importing) {
      setDragActive(true);
    }
  };

  const handleDragLeave = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (importing) return;
    acceptCandidateFile(event.dataTransfer.files?.[0] ?? null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!selectedFile) {
      setError(t("reports.importFileRequired"));
      return;
    }

    setImporting(true);
    setError(null);
    try {
      const result = await importReports({ file: selectedFile });
      onImported(result);
    } catch (err) {
      setError(extractReportApiError(err, t("reports.importError")));
    } finally {
      setImporting(false);
    }
  };

  const isZip = selectedFile?.name.toLowerCase().endsWith(".zip") ?? false;

  return (
    <div
      className="reports-modal-backdrop"
      onClick={() => {
        if (!importing) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        aria-labelledby="reports-import-modal-title"
        aria-modal="true"
        className="reports-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="reports-modal-header">
          <h2 className="reports-modal-title" id="reports-import-modal-title">
            {t("reports.importTitle")}
          </h2>
          <button
            aria-label={t("reports.cancel")}
            className="reports-icon-btn"
            disabled={importing}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        <form className="reports-import-form" onSubmit={handleSubmit}>
          {error && (
            <div className="reports-error" role="alert">
              <span>{error}</span>
            </div>
          )}

          <input
            accept=".json,.zip,application/json,application/zip"
            className="reports-sr-only"
            disabled={importing}
            onChange={handleFileInputChange}
            ref={fileInputRef}
            type="file"
          />

          <div
            className={`reports-dropzone${dragActive ? " is-dragover" : ""}`}
            onClick={() => {
              if (!importing) {
                fileInputRef.current?.click();
              }
            }}
            onDragLeave={handleDragLeave}
            onDragOver={handleDragOver}
            onDrop={handleDrop}
            onKeyDown={(event) => {
              if (!importing && (event.key === "Enter" || event.key === " ")) {
                event.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            role="button"
            tabIndex={0}
          >
            <span className="reports-dropzone-icon">
              <Upload aria-hidden="true" size={18} />
            </span>
            <span className="reports-dropzone-title">
              {t("reports.importDropPrompt")}
            </span>
            <span className="reports-dropzone-hint">
              {t("reports.importFormatHint")}
            </span>
          </div>

          {selectedFile && (
            <div className="reports-selected-file">
              <div className="reports-selected-file-info">
                <span className="reports-row-icon">
                  {isZip ? (
                    <FileArchive aria-hidden="true" size={15} />
                  ) : (
                    <FileJson aria-hidden="true" size={15} />
                  )}
                </span>
                <div className="reports-selected-file-meta">
                  <span
                    className="reports-selected-file-name"
                    title={selectedFile.name}
                  >
                    {selectedFile.name}
                  </span>
                  <span className="reports-selected-file-size">
                    {formatFileSize(selectedFile.size)}
                  </span>
                </div>
              </div>
              <button
                aria-label={t("reports.clearSelectedFile")}
                className="reports-icon-btn"
                disabled={importing}
                onClick={() => setSelectedFile(null)}
                title={t("reports.clearSelectedFile")}
                type="button"
              >
                <X aria-hidden="true" size={14} />
              </button>
            </div>
          )}

          <div className="reports-modal-actions">
            <button
              className="reports-btn reports-btn-secondary"
              disabled={importing}
              onClick={onClose}
              type="button"
            >
              {t("reports.cancel")}
            </button>
            <button
              className="reports-btn reports-btn-primary"
              disabled={importing || !selectedFile}
              type="submit"
            >
              {importing
                ? t("reports.importing")
                : t("reports.importConfirm")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
