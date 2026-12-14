import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  deleteDatasetDocument,
  downloadDatasetDocument,
  getDownloadDatasetDocumentUrl,
  listDatasetDocuments,
  uploadDatasetDocument,
} from "@ontology-evaluation/api/client";
import type { DatasetDocument } from "@ontology-evaluation/api/types";
import { Download, Eye, FileText, Trash2, Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  MAX_INLINE_PREVIEW_BYTES,
  extractDatasetApiError,
  formatFileSize,
  formatTimestamp,
  isTextPreviewableDocument,
} from "./dataset-utils";

const PAGE_SIZE = 50;

interface DatasetDocumentsTabProps {
  datasetId: string;
  onChanged: () => void;
}

export function DatasetDocumentsTab({
  datasetId,
  onChanged,
}: DatasetDocumentsTabProps) {
  const { t, i18n } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [items, setItems] = useState<DatasetDocument[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [previewDoc, setPreviewDoc] = useState<DatasetDocument | null>(null);
  const [previewText, setPreviewText] = useState("");
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const loadDocuments = useCallback(
    async (targetOffset: number) => {
      setLoading(true);
      setError(null);
      try {
        const page = await listDatasetDocuments(datasetId, {
          limit: PAGE_SIZE,
          offset: targetOffset,
        });
        const nextItems = page.items ?? [];
        const nextTotal = page.total ?? nextItems.length;
        if (nextItems.length === 0 && targetOffset > 0 && nextTotal > 0) {
          const fallbackOffset = Math.max(0, targetOffset - PAGE_SIZE);
          setOffset(fallbackOffset);
          return;
        }
        setItems(nextItems);
        setTotal(nextTotal);
      } catch (err) {
        setError(
          extractDatasetApiError(err, t("datasets.documents.loadError")),
        );
      } finally {
        setLoading(false);
      }
    },
    [datasetId, t],
  );

  useEffect(() => {
    void loadDocuments(offset);
  }, [loadDocuments, offset]);

  const handleUploadFiles = async (files: File[]) => {
    if (files.length === 0 || uploading) {
      return;
    }

    setUploading(true);
    setError(null);
    let uploadedAny = false;
    try {
      for (const file of files) {
        await uploadDatasetDocument(datasetId, { file });
        uploadedAny = true;
      }
    } catch (err) {
      setError(
        extractDatasetApiError(err, t("datasets.documents.uploadError")),
      );
    } finally {
      setUploading(false);
      if (uploadedAny) {
        onChanged();
        await loadDocuments(offset);
      }
    }
  };

  const handleFileInputChange = (event: ChangeEvent<HTMLInputElement>) => {
    const selected = Array.from(event.target.files ?? []);
    event.target.value = "";
    void handleUploadFiles(selected);
  };

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault();
    setDragActive(false);
    if (uploading) {
      return;
    }
    const dropped = Array.from(event.dataTransfer.files ?? []);
    void handleUploadFiles(dropped);
  };

  const handleDelete = async (doc: DatasetDocument) => {
    if (
      !doc.id ||
      !window.confirm(
        t("datasets.documents.deleteConfirm", {
          name: doc.fileName ?? doc.id,
        }),
      )
    ) {
      return;
    }

    setError(null);
    try {
      await deleteDatasetDocument(datasetId, doc.id);
      onChanged();
      await loadDocuments(offset);
    } catch (err) {
      setError(
        extractDatasetApiError(err, t("datasets.documents.deleteError")),
      );
    }
  };

  const handleOpenPreview = async (doc: DatasetDocument) => {
    if (!doc.id) {
      return;
    }
    setPreviewDoc(doc);
    setPreviewText("");
    setPreviewError(null);

    if ((doc.sizeBytes ?? 0) > MAX_INLINE_PREVIEW_BYTES) {
      setPreviewError(t("datasets.documents.previewTooLarge"));
      return;
    }

    setPreviewLoading(true);
    try {
      const blob = await downloadDatasetDocument(datasetId, doc.id);
      const content = await blob.text();
      setPreviewText(content);
    } catch (err) {
      setPreviewError(
        extractDatasetApiError(err, t("datasets.documents.previewError")),
      );
    } finally {
      setPreviewLoading(false);
    }
  };

  const startIndex = total === 0 ? 0 : offset + 1;
  const endIndex = Math.min(offset + items.length, total);

  return (
    <div className="datasets-tab-panel">
      <div className="datasets-toolbar">
        <span className="datasets-count">
          {!loading ? t("datasets.documents.count", { count: total }) : ""}
        </span>
        <div className="datasets-toolbar-actions">
          <input
            hidden
            multiple
            onChange={handleFileInputChange}
            ref={fileInputRef}
            type="file"
          />
          <button
            className="datasets-btn datasets-btn-primary"
            disabled={uploading}
            onClick={() => fileInputRef.current?.click()}
            type="button"
          >
            <Upload aria-hidden="true" size={15} />
            <span>
              {uploading
                ? t("datasets.documents.uploading")
                : t("datasets.documents.uploadAction")}
            </span>
          </button>
        </div>
      </div>

      {error && (
        <div className="datasets-error" role="alert">
          <span>{error}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => void loadDocuments(offset)}
            type="button"
          >
            {t("datasets.retry")}
          </button>
        </div>
      )}

      <div
        className={
          dragActive ? "datasets-dropzone is-dragover" : "datasets-dropzone"
        }
        onClick={() => {
          if (!uploading) {
            fileInputRef.current?.click();
          }
        }}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!uploading) {
            setDragActive(true);
          }
        }}
        onDragLeave={(event) => {
          event.preventDefault();
          setDragActive(false);
        }}
        onDragOver={(event) => {
          event.preventDefault();
        }}
        onDrop={handleDrop}
        onKeyDown={(event) => {
          if ((event.key === "Enter" || event.key === " ") && !uploading) {
            event.preventDefault();
            fileInputRef.current?.click();
          }
        }}
        role="button"
        tabIndex={0}
      >
        <Upload aria-hidden="true" size={18} />
        <span className="datasets-dropzone-label">
          {uploading
            ? t("datasets.documents.uploading")
            : t("datasets.documents.dropLabel")}
        </span>
        <span className="datasets-dropzone-hint">
          {t("datasets.documents.dropHint")}
        </span>
      </div>

      {loading ? (
        <div className="datasets-state">{t("datasets.documents.loading")}</div>
      ) : items.length === 0 ? (
        <div className="datasets-empty">
          <span>{t("datasets.documents.empty")}</span>
        </div>
      ) : (
        <>
          <div className="datasets-table-wrap">
            <table className="datasets-table">
              <thead>
                <tr>
                  <th>{t("datasets.documents.colFileName")}</th>
                  <th className="is-compact">
                    {t("datasets.documents.colSize")}
                  </th>
                  <th className="is-compact">
                    {t("datasets.documents.colCreatedAt")}
                  </th>
                  <th className="is-actions">
                    {t("datasets.documents.colActions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((doc) => {
                  const canPreview = isTextPreviewableDocument(
                    doc.fileName,
                    doc.mimeType,
                  );
                  return (
                    <tr key={doc.id}>
                      <td>
                        <div className="datasets-doc-name-cell">
                          <FileText
                            aria-hidden="true"
                            className="datasets-doc-icon"
                            size={15}
                          />
                          <span
                            className="datasets-doc-filename"
                            title={doc.fileName}
                          >
                            {doc.fileName}
                          </span>
                        </div>
                      </td>
                      <td className="datasets-cell-muted is-compact">
                        {formatFileSize(doc.sizeBytes)}
                      </td>
                      <td className="datasets-cell-muted is-compact">
                        {formatTimestamp(doc.createdAt, i18n.language)}
                      </td>
                      <td className="is-actions">
                        <div className="datasets-row-actions">
                          {canPreview && (
                            <button
                              aria-label={t("datasets.documents.previewAction")}
                              className="datasets-icon-btn"
                              onClick={() => void handleOpenPreview(doc)}
                              title={t("datasets.documents.previewAction")}
                              type="button"
                            >
                              <Eye aria-hidden="true" size={14} />
                            </button>
                          )}
                          {doc.id && (
                            <a
                              aria-label={t(
                                "datasets.documents.downloadAction",
                              )}
                              className="datasets-icon-btn"
                              download
                              href={getDownloadDatasetDocumentUrl(
                                datasetId,
                                doc.id,
                              )}
                              title={t("datasets.documents.downloadAction")}
                            >
                              <Download aria-hidden="true" size={14} />
                            </a>
                          )}
                          <button
                            aria-label={t("datasets.documents.deleteAction")}
                            className="datasets-icon-btn is-danger"
                            onClick={() => void handleDelete(doc)}
                            title={t("datasets.documents.deleteAction")}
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

          {total > PAGE_SIZE && (
            <div className="datasets-pagination">
              <span className="datasets-count">
                {t("datasets.paginationInfo", {
                  start: startIndex,
                  end: endIndex,
                  total,
                })}
              </span>
              <div className="datasets-toolbar-actions">
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={offset === 0}
                  onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
                  type="button"
                >
                  {t("datasets.paginationPrev")}
                </button>
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={offset + PAGE_SIZE >= total}
                  onClick={() => setOffset(offset + PAGE_SIZE)}
                  type="button"
                >
                  {t("datasets.paginationNext")}
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {previewDoc && (
        <div
          className="datasets-modal-backdrop"
          onClick={() => setPreviewDoc(null)}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal datasets-modal-wide"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="datasets-modal-header">
              <h2 className="datasets-modal-title" title={previewDoc.fileName}>
                {previewDoc.fileName}
              </h2>
              <button
                aria-label={t("datasets.close")}
                className="datasets-icon-btn"
                onClick={() => setPreviewDoc(null)}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            {previewLoading ? (
              <div className="datasets-state">
                {t("datasets.documents.previewLoading")}
              </div>
            ) : previewError ? (
              <div className="datasets-error" role="alert">
                <span>{previewError}</span>
              </div>
            ) : (
              <pre className="datasets-preview-code">{previewText}</pre>
            )}

            <div className="datasets-modal-actions">
              {previewDoc.id && (
                <a
                  className="datasets-btn datasets-btn-secondary"
                  download
                  href={getDownloadDatasetDocumentUrl(datasetId, previewDoc.id)}
                >
                  <Download aria-hidden="true" size={14} />
                  <span>{t("datasets.documents.downloadAction")}</span>
                </a>
              )}
              <button
                className="datasets-btn datasets-btn-primary"
                onClick={() => setPreviewDoc(null)}
                type="button"
              >
                {t("datasets.close")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
