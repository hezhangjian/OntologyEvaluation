import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
} from "react";
import {
  deleteDatasetDocument,
  getDownloadDatasetDocumentUrl,
  listDatasetDocuments,
  synthesizeDatasetOntologyDraft,
  uploadDatasetDocument,
} from "@ontology-evaluation/api/client";
import type { DatasetDocument } from "@ontology-evaluation/api/types";
import {
  Download,
  Eye,
  FileText,
  GitCompare,
  Network,
  Sparkles,
  Trash2,
  Upload,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { OntologyDiffModal } from "@/components/ontology/OntologyDiffModal";
import { OntologyGraphModal } from "@/components/ontology/OntologyGraphModal";
import { useToast } from "@/context/ToastContext";
import { DatasetDocumentPreviewModal } from "./DatasetDocumentPreviewModal";
import {
  extractDatasetApiError,
  formatFileSize,
  formatTimestamp,
  isCsvDocument,
  isOntologyInspectableDocument,
} from "./dataset-utils";
import { getDocumentPreviewKind } from "./document-preview";

const PAGE_SIZE = 50;

interface DatasetDocumentsTabProps {
  datasetId: string;
  refreshSeq?: number;
  onChanged: () => void;
}

export function DatasetDocumentsTab({
  datasetId,
  refreshSeq = 0,
  onChanged,
}: DatasetDocumentsTabProps) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [items, setItems] = useState<DatasetDocument[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [synthesizing, setSynthesizing] = useState(false);
  const [dragActive, setDragActive] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [previewDoc, setPreviewDoc] = useState<DatasetDocument | null>(null);

  const [graphDoc, setGraphDoc] = useState<DatasetDocument | null>(null);
  const [diffOpen, setDiffOpen] = useState(false);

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
  }, [loadDocuments, offset, refreshSeq]);

  const hasCsvDocuments = useMemo(
    () => items.some((doc) => isCsvDocument(doc.fileName)),
    [items],
  );
  const ontologyDocuments = useMemo(
    () => items.filter((doc) => isOntologyInspectableDocument(doc.fileName)),
    [items],
  );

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

  const handleSynthesizeCsv = async () => {
    if (synthesizing) return;
    setSynthesizing(true);
    setError(null);
    try {
      const res = await synthesizeDatasetOntologyDraft(datasetId, {
        saveToDataset: true,
      });
      pushToast(
        t("ontology.synthesizedToast", {
          filename: res.fileName ?? "synthesized-ontology.ttl",
          classes: res.classCount ?? 0,
          relations: res.objectPropertyCount ?? 0,
        }),
        "success",
      );
      onChanged();
      await loadDocuments(offset);
      if (res.savedDocument) {
        setGraphDoc(res.savedDocument);
      }
    } catch (err) {
      setError(
        extractDatasetApiError(err, t("datasets.documents.uploadError")),
      );
    } finally {
      setSynthesizing(false);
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

  const startIndex = total === 0 ? 0 : offset + 1;
  const endIndex = Math.min(offset + items.length, total);

  return (
    <div className="datasets-tab-panel">
      <div className="datasets-toolbar">
        <span className="datasets-count">
          {!loading ? t("datasets.documents.count", { count: total }) : ""}
        </span>
        <div className="datasets-toolbar-actions">
          {hasCsvDocuments && (
            <button
              className="datasets-btn datasets-btn-secondary"
              disabled={synthesizing}
              onClick={() => void handleSynthesizeCsv()}
              type="button"
            >
              <Sparkles aria-hidden="true" size={14} />
              <span>{t("ontology.synthesizeCsvBtn")}</span>
            </button>
          )}
          {ontologyDocuments.length > 0 && (
            <button
              className="datasets-btn datasets-btn-secondary"
              onClick={() => setDiffOpen(true)}
              type="button"
            >
              <GitCompare aria-hidden="true" size={14} />
              <span>{t("ontology.diffBtn")}</span>
            </button>
          )}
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
                  const canPreview =
                    getDocumentPreviewKind(doc.fileName, doc.mimeType) !== null;
                  const canInspectOntology = isOntologyInspectableDocument(
                    doc.fileName,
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
                          {canInspectOntology && (
                            <button
                              aria-label={t("ontology.inspectGraph")}
                              className="datasets-icon-btn"
                              onClick={() => setGraphDoc(doc)}
                              title={t("ontology.inspectGraph")}
                              type="button"
                            >
                              <Network aria-hidden="true" size={14} />
                            </button>
                          )}
                          {canPreview && (
                            <button
                              aria-label={t("datasets.documents.previewAction")}
                              className="datasets-icon-btn"
                              onClick={() => setPreviewDoc(doc)}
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
        <DatasetDocumentPreviewModal
          datasetId={datasetId}
          doc={previewDoc}
          onClose={() => setPreviewDoc(null)}
        />
      )}

      <OntologyGraphModal
        datasetId={datasetId}
        documentId={graphDoc?.id ?? null}
        fileName={graphDoc?.fileName ?? "ontology.ttl"}
        onClose={() => setGraphDoc(null)}
        open={Boolean(graphDoc)}
      />

      <OntologyDiffModal
        datasetId={datasetId}
        documents={items}
        onClose={() => setDiffOpen(false)}
        open={diffOpen}
      />
    </div>
  );
}
