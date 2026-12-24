import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  batchDeleteDatasetQaPairs,
  batchUpdateDatasetQaPairs,
  createDatasetQaPair,
  deleteDatasetQaPair,
  importDatasetQaPairs,
  listDatasetQaPairs,
  reorderDatasetQaPairs,
  updateDatasetQaPair,
} from "@ontology-evaluation/api/client";
import {
  DatasetQaPairImportMode,
  type BatchUpdateDatasetQaPairsReq,
  type DatasetQaPair,
  type QaPairDifficulty,
} from "@ontology-evaluation/api/types";
import {
  ArrowDown,
  ArrowUp,
  Download,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select } from "@/components/select/Select";
import { Badge } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { localizeDimensionLabel } from "@/lib/category-i18n";
import { detectDuplicateQuestions } from "@/lib/question-duplicates";
import { RUBRIC_PRESETS } from "@/lib/rubric-presets";
import { DatasetQaBulkToolbar } from "./DatasetQaBulkToolbar";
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
  category: string;
  difficulty: string;
  tagsText: string;
  gradingRubric: string;
}

interface DatasetQaPairsTabProps {
  datasetId: string;
  datasetName?: string;
  refreshSeq?: number;
  onChanged: () => void;
  onOpenGenerator?: () => void;
}

export function DatasetQaPairsTab({
  datasetId,
  datasetName,
  refreshSeq = 0,
  onChanged,
  onOpenGenerator,
}: DatasetQaPairsTabProps) {
  const { t, i18n } = useTranslation();
  const { pushToast } = useToast();

  const [items, setItems] = useState<DatasetQaPair[]>([]);
  const [total, setTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [reordering, setReordering] = useState(false);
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
        setSelectedIds((prev) =>
          prev.filter((id) => nextItems.some((item) => item.id === id)),
        );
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
  }, [loadQaPairs, offset, refreshSeq]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => {
      const hay = [
        item.question ?? "",
        item.answer ?? "",
        item.category ?? "",
        item.difficulty ?? "",
        ...(item.tags ?? []),
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }, [items, searchQuery]);

  const duplicateSummary = useMemo(
    () => detectDuplicateQuestions(items),
    [items],
  );

  const openCreate = () => {
    setFormError(null);
    setDraft({
      question: "",
      answer: "",
      category: "",
      difficulty: "",
      tagsText: "",
      gradingRubric: "",
    });
  };

  const openEdit = (qaPair: DatasetQaPair) => {
    setFormError(null);
    setDraft({
      id: qaPair.id,
      question: qaPair.question ?? "",
      answer: qaPair.answer ?? "",
      category: qaPair.category ?? "",
      difficulty: qaPair.difficulty ?? "",
      tagsText: (qaPair.tags ?? []).join(", "),
      gradingRubric: qaPair.gradingRubric ?? "",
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

    const category = draft.category.trim();
    const difficulty =
      draft.difficulty === "easy" ||
      draft.difficulty === "medium" ||
      draft.difficulty === "hard"
        ? (draft.difficulty as QaPairDifficulty)
        : undefined;
    const tags = draft.tagsText
      .split(/[,;，；]/)
      .map((tag) => tag.trim())
      .filter(Boolean)
      .slice(0, 16);
    const gradingRubric = draft.gradingRubric.trim();

    setSaving(true);
    setFormError(null);
    try {
      if (draft.id) {
        await updateDatasetQaPair(datasetId, draft.id, {
          question,
          answer,
          category,
          ...(difficulty ? { difficulty } : { clearDifficulty: true }),
          tags,
          gradingRubric,
        });
      } else {
        await createDatasetQaPair(datasetId, {
          question,
          answer,
          ...(category ? { category } : {}),
          ...(difficulty ? { difficulty } : {}),
          ...(tags.length > 0 ? { tags } : {}),
          ...(gradingRubric ? { gradingRubric } : {}),
        });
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

  const handleBatchUpdate = async (
    payload: Omit<BatchUpdateDatasetQaPairsReq, "qaPairIds">,
  ): Promise<boolean> => {
    if (selectedIds.length === 0) return false;
    setError(null);
    try {
      const res = await batchUpdateDatasetQaPairs(datasetId, {
        qaPairIds: selectedIds,
        ...payload,
      });
      pushToast(
        t("datasets.bulkUpdatedToast", { count: res.updatedCount ?? selectedIds.length }),
        "success",
      );
      onChanged();
      await loadQaPairs(offset);
      return true;
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.qaPairs.saveError")));
      return false;
    }
  };

  const handleBatchDelete = async () => {
    if (
      selectedIds.length === 0 ||
      !window.confirm(t("datasets.qaPairs.deleteConfirm"))
    ) {
      return;
    }
    setError(null);
    try {
      const res = await batchDeleteDatasetQaPairs(datasetId, {
        qaPairIds: selectedIds,
      });
      setSelectedIds([]);
      pushToast(
        t("datasets.bulkDeletedToast", { count: res.deletedCount ?? 0 }),
        "success",
      );
      onChanged();
      await loadQaPairs(offset);
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.qaPairs.deleteError")));
    }
  };

  const handleMove = async (index: number, direction: -1 | 1) => {
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= items.length || reordering) {
      return;
    }
    const nextOrder = items
      .map((item) => item.id)
      .filter(Boolean) as string[];
    const [moved] = nextOrder.splice(index, 1);
    if (!moved) return;
    nextOrder.splice(targetIdx, 0, moved);

    setReordering(true);
    setError(null);
    try {
      await reorderDatasetQaPairs(datasetId, { qaPairIds: nextOrder });
      await loadQaPairs(offset);
    } catch (err) {
      setError(extractDatasetApiError(err, t("datasets.qaPairs.saveError")));
    } finally {
      setReordering(false);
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

  const visibleIds = filteredItems
    .map((item) => item.id)
    .filter(Boolean) as string[];
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));

  const startIndex = total === 0 ? 0 : offset + 1;
  const endIndex = Math.min(offset + items.length, total);

  return (
    <div className="datasets-tab-panel">
      <div className="datasets-toolbar">
        <div className="datasets-toolbar-actions">
          <span className="datasets-count">
            {!loading ? t("datasets.qaPairs.count", { count: total }) : ""}
          </span>
          {total > 0 && (
            <input
              aria-label={t("datasets.searchQuestionsPlaceholder")}
              className="datasets-search-input"
              onChange={(event) => setSearchQuery(event.target.value)}
              placeholder={t("datasets.searchQuestionsPlaceholder")}
              type="search"
              value={searchQuery}
            />
          )}
          {duplicateSummary.extraDuplicateIds.length > 0 && (
            <button
              className="datasets-btn datasets-btn-secondary"
              onClick={() =>
                setSelectedIds(duplicateSummary.extraDuplicateIds)
              }
              title={t("datasets.selectDuplicatesHint")}
              type="button"
            >
              <span>
                {t("datasets.selectDuplicatesBtn", {
                  count: duplicateSummary.extraDuplicateIds.length,
                })}
              </span>
            </button>
          )}
        </div>

        <div className="datasets-toolbar-actions">
          {onOpenGenerator && (
            <button
              className="datasets-btn datasets-btn-secondary"
              onClick={onOpenGenerator}
              type="button"
            >
              <Sparkles aria-hidden="true" size={14} />
              <span>{t("datasets.genBtn")}</span>
            </button>
          )}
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

      <DatasetQaBulkToolbar
        onBatchDelete={() => void handleBatchDelete()}
        onBatchUpdate={handleBatchUpdate}
        selectedCount={selectedIds.length}
      />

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
            {onOpenGenerator && (
              <button
                className="datasets-btn datasets-btn-secondary"
                onClick={onOpenGenerator}
                type="button"
              >
                <Sparkles aria-hidden="true" size={14} />
                <span>{t("datasets.genBtn")}</span>
              </button>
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
      ) : (
        <>
          <div className="datasets-table-wrap">
            <table className="datasets-table">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      aria-label={t("datasets.selectAllCasesAria")}
                      checked={allVisibleSelected}
                      onChange={(event) => {
                        if (event.target.checked) {
                          setSelectedIds((prev) => [
                            ...new Set([...prev, ...visibleIds]),
                          ]);
                        } else {
                          setSelectedIds((prev) =>
                            prev.filter((id) => !visibleIds.includes(id)),
                          );
                        }
                      }}
                      type="checkbox"
                    />
                  </th>
                  <th className="is-index">
                    {t("datasets.qaPairs.colIndex")}
                  </th>
                  <th>{t("datasets.qaPairs.colQuestion")}</th>
                  <th>{t("datasets.qaPairs.colAnswer")}</th>
                  <th>{t("datasets.metaCol")}</th>
                  <th className="is-actions">
                    {t("datasets.qaPairs.colActions")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((qaPair, idx) => {
                  const isDup = Boolean(
                    qaPair.id && duplicateSummary.duplicateIds.has(qaPair.id),
                  );
                  const canReorder = !searchQuery.trim();
                  return (
                    <tr
                      className={isDup ? "is-duplicate" : undefined}
                      key={qaPair.id}
                    >
                      <td>
                        {qaPair.id && (
                          <input
                            checked={selectedIds.includes(qaPair.id)}
                            onChange={(event) => {
                              const id = qaPair.id!;
                              setSelectedIds((prev) =>
                                event.target.checked
                                  ? [...prev, id]
                                  : prev.filter((x) => x !== id),
                              );
                            }}
                            type="checkbox"
                          />
                        )}
                      </td>
                      <td className="datasets-cell-muted is-index">
                        {offset + idx + 1}
                      </td>
                      <td className="datasets-qa-cell">
                        <div>{qaPair.question}</div>
                        {qaPair.gradingRubric && (
                          <div
                            className="datasets-field-hint"
                            style={{ marginTop: 4 }}
                          >
                            {qaPair.gradingRubric}
                          </div>
                        )}
                      </td>
                      <td className="datasets-qa-cell">{qaPair.answer}</td>
                      <td>
                        <div className="datasets-meta-pills">
                          {isDup && (
                            <Badge tone="warning">
                              {t("datasets.duplicateBadge")}
                            </Badge>
                          )}
                          {qaPair.category && (
                            <Badge>
                              {localizeDimensionLabel(
                                qaPair.category,
                                i18n.language,
                              )}
                            </Badge>
                          )}
                          {qaPair.difficulty && (
                            <Badge
                              tone={
                                qaPair.difficulty === "hard"
                                  ? "danger"
                                  : qaPair.difficulty === "medium"
                                    ? "warning"
                                    : "success"
                              }
                            >
                              {localizeDimensionLabel(
                                qaPair.difficulty,
                                i18n.language,
                              )}
                            </Badge>
                          )}
                          {(qaPair.tags ?? []).map((tag) => (
                            <Badge key={tag} tone="info">
                              #{tag}
                            </Badge>
                          ))}
                        </div>
                      </td>
                      <td className="is-actions">
                        <div className="datasets-row-actions">
                          {canReorder && (
                            <>
                              <button
                                aria-label={t("datasets.moveUpBtn")}
                                className="datasets-icon-btn"
                                disabled={reordering || idx === 0}
                                onClick={() => void handleMove(idx, -1)}
                                title={t("datasets.moveUpBtn")}
                                type="button"
                              >
                                <ArrowUp aria-hidden="true" size={13} />
                              </button>
                              <button
                                aria-label={t("datasets.moveDownBtn")}
                                className="datasets-icon-btn"
                                disabled={
                                  reordering || idx === filteredItems.length - 1
                                }
                                onClick={() => void handleMove(idx, 1)}
                                title={t("datasets.moveDownBtn")}
                                type="button"
                              >
                                <ArrowDown aria-hidden="true" size={13} />
                              </button>
                            </>
                          )}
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

      {draft && (
        <div
          className="datasets-modal-backdrop"
          onClick={closeDraftModal}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="datasets-modal datasets-modal-wide"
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

              <div className="datasets-grid-3">
                <label className="datasets-field">
                  <span className="datasets-label">
                    {t("datasets.categoryLabel")}
                  </span>
                  <input
                    className="datasets-input"
                    disabled={saving}
                    maxLength={64}
                    onChange={(event) =>
                      setDraft({ ...draft, category: event.target.value })
                    }
                    placeholder="e.g. cross_table_join"
                    value={draft.category}
                  />
                </label>

                <label className="datasets-field">
                  <span className="datasets-label">
                    {t("datasets.difficultyLabel")}
                  </span>
                  <select
                    className="datasets-input"
                    disabled={saving}
                    onChange={(event) =>
                      setDraft({ ...draft, difficulty: event.target.value })
                    }
                    value={draft.difficulty}
                  >
                    <option value="">{t("datasets.difficultyNone")}</option>
                    <option value="easy">{t("datasets.difficultyEasy")}</option>
                    <option value="medium">
                      {t("datasets.difficultyMedium")}
                    </option>
                    <option value="hard">{t("datasets.difficultyHard")}</option>
                  </select>
                </label>

                <label className="datasets-field">
                  <span className="datasets-label">
                    {t("datasets.tagsLabel")}
                  </span>
                  <input
                    className="datasets-input"
                    disabled={saving}
                    onChange={(event) =>
                      setDraft({ ...draft, tagsText: event.target.value })
                    }
                    placeholder="crm, join, numeric"
                    value={draft.tagsText}
                  />
                </label>
              </div>

              <div className="datasets-field">
                <div
                  className="datasets-toolbar"
                  style={{ gap: 8, alignItems: "center" }}
                >
                  <label className="datasets-label" htmlFor="qa-rubric-input">
                    {t("datasets.rubricLabel")}
                  </label>
                  <div className="datasets-rubric-chips">
                    {RUBRIC_PRESETS.map((preset) => (
                      <button
                        className="oe-btn oe-btn-sm"
                        disabled={saving}
                        key={preset.id}
                        onClick={() =>
                          setDraft({ ...draft, gradingRubric: preset.rubric })
                        }
                        type="button"
                      >
                        {t(preset.labelKey)}
                      </button>
                    ))}
                  </div>
                </div>
                <textarea
                  className="datasets-textarea"
                  disabled={saving}
                  id="qa-rubric-input"
                  maxLength={2048}
                  onChange={(event) =>
                    setDraft({ ...draft, gradingRubric: event.target.value })
                  }
                  placeholder={t("datasets.rubricPlaceholder")}
                  value={draft.gradingRubric}
                />
              </div>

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
