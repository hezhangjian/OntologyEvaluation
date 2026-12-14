import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createDatasetQaPair,
  deleteDatasetQaPair,
  importDatasetQaPairs,
  listDatasetQaPairs,
  updateDatasetQaPair,
} from "@ontology-evaluation/api/client";
import {
  DatasetQaPairImportMode,
  type DatasetQaPair,
} from "@ontology-evaluation/api/types";
import { Download, Pencil, Plus, Trash2, Upload, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/select/Select";
import {
  buildExportFilePrefix,
  extractDatasetApiError,
  serializeQaPairsCsv,
  serializeQaPairsJsonl,
  triggerTextDownload,
} from "./dataset-utils";

const PAGE_SIZE = 50;
const EXPORT_BATCH_SIZE = 200;

interface QaPairFormDraft {
  id?: string;
  question: string;
  answer: string;
}

interface DatasetQaPairsTabProps {
  datasetId: string;
  datasetName?: string;
  onChanged: () => void;
}

export function DatasetQaPairsTab({
  datasetId,
  datasetName,
  onChanged,
}: DatasetQaPairsTabProps) {
  const { t } = useTranslation();

  const [items, setItems] = useState<DatasetQaPair[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [draft, setDraft] = useState<QaPairFormDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [importMode, setImportMode] = useState<DatasetQaPairImportMode>(
    DatasetQaPairImportMode.append,
  );
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const loadQaPairs = useCallback(
    async (targetOffset: number) => {
      setLoading(true);
      setError(null);
      try {
        const page = await listDatasetQaPairs(datasetId, {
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
        setError(extractDatasetApiError(err, t("datasets.qaPairs.loadError")));
      } finally {
        setLoading(false);
      }
    },
    [datasetId, t],
  );

  useEffect(() => {
    void loadQaPairs(offset);
  }, [loadQaPairs, offset]);

  const openCreate = () => {
    setFormError(null);
    setDraft({ question: "", answer: "" });
  };

  const openEdit = (qaPair: DatasetQaPair) => {
    setFormError(null);
    setDraft({
      id: qaPair.id,
      question: qaPair.question ?? "",
      answer: qaPair.answer ?? "",
    });
  };

  const closeDraftModal = () => {
    if (!saving) {
      setDraft(null);
      setFormError(null);
    }
  };

  const handleSubmitDraft = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }

    const question = draft.question.trim();
    if (!question) {
      setFormError(t("datasets.qaPairs.questionRequired"));
      return;
    }

    const answer = draft.answer.trim();
    if (!answer) {
      setFormError(t("datasets.qaPairs.answerRequired"));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (draft.id) {
        await updateDatasetQaPair(datasetId, draft.id, { question, answer });
      } else {
        await createDatasetQaPair(datasetId, { question, answer });
      }
      setDraft(null);
      onChanged();
      await loadQaPairs(offset);
    } catch (err) {
      setFormError(
        extractDatasetApiError(err, t("datasets.qaPairs.saveError")),
      );
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (qaPair: DatasetQaPair) => {
    if (
      !qaPair.id ||
      !window.confirm(t("datasets.qaPairs.deleteConfirm"))
    ) {
      return;
    }

    setError(null);
    try {
      await deleteDatasetQaPair(datasetId, qaPair.id);
      onChanged();
      await loadQaPairs(offset);
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.qaPairs.deleteError")));
    }
  };

  const openImportModal = () => {
    setImportFile(null);
    setImportMode(DatasetQaPairImportMode.append);
    setImportError(null);
    setImportOpen(true);
  };

  const closeImportModal = () => {
    if (!importing) {
      setImportOpen(false);
      setImportFile(null);
      setImportError(null);
    }
  };

  const handleSubmitImport = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!importFile) {
      setImportError(t("datasets.qaPairs.importFileRequired"));
      return;
    }

    setImporting(true);
    setImportError(null);
    try {
      await importDatasetQaPairs(datasetId, {
        file: importFile,
        mode: importMode,
      });
      setImportOpen(false);
      setImportFile(null);
      const nextOffset =
        importMode === DatasetQaPairImportMode.replace ? 0 : offset;
      if (nextOffset !== offset) {
        setOffset(nextOffset);
      } else {
        await loadQaPairs(nextOffset);
      }
      onChanged();
    } catch (err) {
      setImportError(
        extractDatasetApiError(err, t("datasets.qaPairs.importError")),
      );
    } finally {
      setImporting(false);
    }
  };

  const fetchAllQaPairs = async (): Promise<DatasetQaPair[]> => {
    const all: DatasetQaPair[] = [];
    let currentOffset = 0;

    while (true) {
      const page = await listDatasetQaPairs(datasetId, {
        limit: EXPORT_BATCH_SIZE,
        offset: currentOffset,
      });
      const batch = page.items ?? [];
      all.push(...batch);
      const expectedTotal = page.total ?? all.length;
      currentOffset += batch.length;
      if (batch.length === 0 || currentOffset >= expectedTotal) {
        break;
      }
    }

    return all;
  };

  const handleExport = async (format: "csv" | "jsonl") => {
    if (exporting || total === 0) {
      return;
    }
    setExporting(true);
    setError(null);
    try {
      const allItems = await fetchAllQaPairs();
      const prefix = buildExportFilePrefix(datasetName, datasetId);
      if (format === "csv") {
        triggerTextDownload(
          `${prefix}-qa-pairs.csv`,
          serializeQaPairsCsv(allItems),
          "text/csv;charset=utf-8",
        );
      } else {
        triggerTextDownload(
          `${prefix}-qa-pairs.jsonl`,
          serializeQaPairsJsonl(allItems),
          "application/x-ndjson;charset=utf-8",
        );
      }
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.qaPairs.exportError")));
    } finally {
      setExporting(false);
    }
  };

  const importModeOptions = [
    {
      label: t("datasets.qaPairs.importModeAppend"),
      value: DatasetQaPairImportMode.append,
    },
    {
      label: t("datasets.qaPairs.importModeReplace"),
      value: DatasetQaPairImportMode.replace,
    },
  ] as const;

  const startIndex = total === 0 ? 0 : offset + 1;
  const endIndex = Math.min(offset + items.length, total);

  return (
    <div className="datasets-tab-panel">
      <div className="datasets-toolbar">
        <span className="datasets-count">
          {!loading ? t("datasets.qaPairs.count", { count: total }) : ""}
        </span>
        <div className="datasets-toolbar-actions">
          {total > 0 && (
            <>
              <button
                className="datasets-btn datasets-btn-secondary"
                disabled={exporting}
                onClick={() => void handleExport("csv")}
                type="button"
              >
                <Download aria-hidden="true" size={14} />
                <span>{t("datasets.qaPairs.exportCsvAction")}</span>
              </button>
              <button
                className="datasets-btn datasets-btn-secondary"
                disabled={exporting}
                onClick={() => void handleExport("jsonl")}
                type="button"
              >
                <Download aria-hidden="true" size={14} />
                <span>{t("datasets.qaPairs.exportJsonlAction")}</span>
              </button>
            </>
          )}
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={openImportModal}
            type="button"
          >
            <Upload aria-hidden="true" size={14} />
            <span>{t("datasets.qaPairs.importAction")}</span>
          </button>
          <button
            className="datasets-btn datasets-btn-primary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("datasets.qaPairs.createAction")}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="datasets-error" role="alert">
          <span>{error}</span>
          <button
            className="datasets-btn datasets-btn-secondary"
            onClick={() => void loadQaPairs(offset)}
            type="button"
          >
            {t("datasets.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="datasets-state">{t("datasets.qaPairs.loading")}</div>
      ) : items.length === 0 ? (
        <div className="datasets-empty">
          <span>{t("datasets.qaPairs.empty")}</span>
          <div className="datasets-toolbar-actions">
            <button
              className="datasets-btn datasets-btn-secondary"
              onClick={openImportModal}
              type="button"
            >
              <Upload aria-hidden="true" size={14} />
              <span>{t("datasets.qaPairs.importAction")}</span>
            </button>
            <button
              className="datasets-btn datasets-btn-primary"
              onClick={openCreate}
              type="button"
            >
              <Plus aria-hidden="true" size={15} />
              <span>{t("datasets.qaPairs.createAction")}</span>
            </button>
          </div>
        </div>
      ) : (
        <>
          <div className="datasets-table-wrap">
            <table className="datasets-table">
              <thead>
                <tr>
                  <th className="is-index">
                    {t("datasets.qaPairs.colIndex")}
                  </th>
                  <th>{t("datasets.qaPairs.colQuestion")}</th>
                  <th>{t("datasets.qaPairs.colAnswer")}</th>
                  <th className="is-actions">
                    {t("datasets.qaPairs.colActions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {items.map((qaPair, idx) => (
                  <tr key={qaPair.id}>
                    <td className="datasets-cell-muted is-index">
                      {offset + idx + 1}
                    </td>
                    <td className="datasets-qa-cell">{qaPair.question}</td>
                    <td className="datasets-qa-cell">{qaPair.answer}</td>
                    <td className="is-actions">
                      <div className="datasets-row-actions">
                        <button
                          aria-label={t("datasets.qaPairs.editAction")}
                          className="datasets-icon-btn"
                          onClick={() => openEdit(qaPair)}
                          title={t("datasets.qaPairs.editAction")}
                          type="button"
                        >
                          <Pencil aria-hidden="true" size={14} />
                        </button>
                        <button
                          aria-label={t("datasets.qaPairs.deleteAction")}
                          className="datasets-icon-btn is-danger"
                          onClick={() => void handleDelete(qaPair)}
                          title={t("datasets.qaPairs.deleteAction")}
                          type="button"
                        >
                          <Trash2 aria-hidden="true" size={14} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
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

      {draft && (
        <div
          className="datasets-modal-backdrop"
          onClick={closeDraftModal}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal datasets-modal-medium"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="datasets-modal-header">
              <h2 className="datasets-modal-title">
                {draft.id
                  ? t("datasets.qaPairs.editTitle")
                  : t("datasets.qaPairs.createTitle")}
              </h2>
              <button
                aria-label={t("datasets.cancel")}
                className="datasets-icon-btn"
                disabled={saving}
                onClick={closeDraftModal}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            <form className="datasets-form" onSubmit={handleSubmitDraft}>
              {formError && (
                <div className="datasets-error" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              <label className="datasets-field">
                <span className="datasets-label">
                  {t("datasets.qaPairs.questionLabel")}
                </span>
                <textarea
                  autoFocus
                  className="datasets-textarea"
                  disabled={saving}
                  maxLength={4096}
                  onChange={(event) =>
                    setDraft({ ...draft, question: event.target.value })
                  }
                  placeholder={t("datasets.qaPairs.questionPlaceholder")}
                  required
                  value={draft.question}
                />
              </label>

              <label className="datasets-field">
                <span className="datasets-label">
                  {t("datasets.qaPairs.answerLabel")}
                </span>
                <textarea
                  className="datasets-textarea datasets-textarea-tall"
                  disabled={saving}
                  maxLength={8192}
                  onChange={(event) =>
                    setDraft({ ...draft, answer: event.target.value })
                  }
                  placeholder={t("datasets.qaPairs.answerPlaceholder")}
                  required
                  value={draft.answer}
                />
              </label>

              <div className="datasets-modal-actions">
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={saving}
                  onClick={closeDraftModal}
                  type="button"
                >
                  {t("datasets.cancel")}
                </button>
                <button
                  className="datasets-btn datasets-btn-primary"
                  disabled={saving}
                  type="submit"
                >
                  {saving ? t("datasets.saving") : t("datasets.save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {importOpen && (
        <div
          className="datasets-modal-backdrop"
          onClick={closeImportModal}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal datasets-modal-medium"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="datasets-modal-header">
              <h2 className="datasets-modal-title">
                {t("datasets.qaPairs.importTitle")}
              </h2>
              <button
                aria-label={t("datasets.cancel")}
                className="datasets-icon-btn"
                disabled={importing}
                onClick={closeImportModal}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            <form className="datasets-form" onSubmit={handleSubmitImport}>
              {importError && (
                <div className="datasets-error" role="alert">
                  <span>{importError}</span>
                </div>
              )}

              <label className="datasets-field">
                <span className="datasets-label">
                  {t("datasets.qaPairs.importFileLabel")}
                </span>
                <input
                  accept=".csv,.json,.jsonl"
                  className="datasets-file-input"
                  disabled={importing}
                  onChange={(event) =>
                    setImportFile(event.target.files?.[0] ?? null)
                  }
                  required
                  type="file"
                />
                <span className="datasets-field-hint">
                  {t("datasets.qaPairs.importFormatHint")}
                </span>
              </label>

              <div className="datasets-field">
                <label className="datasets-label" htmlFor="qa-import-mode">
                  {t("datasets.qaPairs.importModeLabel")}
                </label>
                <Select
                  disabled={importing}
                  id="qa-import-mode"
                  onChange={setImportMode}
                  options={importModeOptions}
                  value={importMode}
                />
              </div>

              <div className="datasets-modal-actions">
                <button
                  className="datasets-btn datasets-btn-secondary"
                  disabled={importing}
                  onClick={closeImportModal}
                  type="button"
                >
                  {t("datasets.cancel")}
                </button>
                <button
                  className="datasets-btn datasets-btn-primary"
                  disabled={importing || !importFile}
                  type="submit"
                >
                  {importing
                    ? t("datasets.qaPairs.importing")
                    : t("datasets.qaPairs.importConfirm")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
