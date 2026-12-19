import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Dataset, Platform, Task } from "@ontology-evaluation/api/types";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select, type SelectOption } from "@/components/select/Select";
import { buildDefaultTaskName, extractTaskApiError } from "./task-utils";

export interface TaskFormSubmitValues {
  name: string;
  description: string;
  datasetId: string;
  platformIds: string[];
  autoStart: boolean;
}

interface TaskFormModalProps {
  open: boolean;
  editingTask?: Task | null;
  datasets: readonly Dataset[];
  platforms: readonly Platform[];
  onClose: () => void;
  onSubmit: (values: TaskFormSubmitValues) => Promise<void>;
}

export function TaskFormModal({
  open,
  editingTask,
  datasets,
  platforms,
  onClose,
  onSubmit,
}: TaskFormModalProps) {
  const { t } = useTranslation();
  const isEdit = Boolean(editingTask?.id);
  const canEditTarget = !isEdit || editingTask?.status === "pending";

  const [datasetId, setDatasetId] = useState("");
  const [selectedPlatformIds, setSelectedPlatformIds] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState("");
  const [autoStart, setAutoStart] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    if (editingTask) {
      setDatasetId(editingTask.datasetId ?? "");
      setSelectedPlatformIds(
        editingTask.platformId ? [editingTask.platformId] : [],
      );
      setName(editingTask.name ?? "");
      setNameTouched(true);
      setDescription(editingTask.description ?? "");
      setAutoStart(false);
      return;
    }

    const firstDataset = datasets[0];
    const preferredPlatform =
      platforms.find((p) => Boolean(p.connectorId)) ?? platforms[0];
    const nextDatasetId = firstDataset?.id ?? "";
    const nextPlatformIds = preferredPlatform?.id ? [preferredPlatform.id] : [];

    setDatasetId(nextDatasetId);
    setSelectedPlatformIds(nextPlatformIds);
    setName(
      buildDefaultTaskName(
        firstDataset?.name ?? "",
        preferredPlatform?.name ?? "",
      ),
    );
    setNameTouched(false);
    setDescription("");
    setAutoStart(false);
  }, [datasets, editingTask, open, platforms]);

  useEffect(() => {
    if (!open || isEdit || nameTouched) return;
    const ds = datasets.find((d) => d.id === datasetId);
    if (selectedPlatformIds.length === 1) {
      const plat = platforms.find((p) => p.id === selectedPlatformIds[0]);
      setName(buildDefaultTaskName(ds?.name ?? "", plat?.name ?? ""));
    } else if (selectedPlatformIds.length > 1) {
      setName((ds?.name ?? "").trim().slice(0, 20));
    }
  }, [
    datasetId,
    datasets,
    isEdit,
    nameTouched,
    open,
    platforms,
    selectedPlatformIds,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, submitting]);

  const datasetOptions = useMemo<readonly SelectOption[]>(() => {
    return [
      { label: t("tasks.datasetPlaceholder"), muted: true, value: "" },
      ...datasets
        .filter((d): d is Dataset & { id: string } => Boolean(d.id))
        .map((d) => ({
          label: `${d.name ?? d.id} (${t("tasks.datasetAssets", {
            documentCount: d.documentCount ?? 0,
            tableCount: d.tableCount ?? 0,
          })})`,
          value: d.id,
        })),
    ];
  }, [datasets, t]);

  const editPlatformOptions = useMemo<readonly SelectOption[]>(() => {
    return [
      { label: t("tasks.platformPlaceholder"), muted: true, value: "" },
      ...platforms
        .filter((p): p is Platform & { id: string } => Boolean(p.id))
        .map((p) => ({
          label: p.connectorId
            ? `${p.name ?? p.id} (${p.connectorId})`
            : (p.name ?? p.id),
          value: p.id,
        })),
    ];
  }, [platforms, t]);

  const hasRunnableSelectedPlatform = useMemo(
    () =>
      selectedPlatformIds.some((id) =>
        Boolean(platforms.find((p) => p.id === id)?.connectorId),
      ),
    [platforms, selectedPlatformIds],
  );

  if (!open) {
    return null;
  }

  const isMultiPlatform = !isEdit && selectedPlatformIds.length > 1;

  const togglePlatform = (platformId: string) => {
    setSelectedPlatformIds((prev) =>
      prev.includes(platformId)
        ? prev.filter((id) => id !== platformId)
        : [...prev, platformId],
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t("tasks.nameRequired"));
      return;
    }
    if (!datasetId) {
      setError(t("tasks.datasetRequired"));
      return;
    }
    if (selectedPlatformIds.length === 0) {
      setError(t("tasks.platformRequired"));
      return;
    }

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim(),
        datasetId,
        platformIds: selectedPlatformIds,
        autoStart: !isEdit && hasRunnableSelectedPlatform && autoStart,
      });
    } catch (err) {
      setError(extractTaskApiError(err, t("tasks.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="tasks-modal-backdrop"
      onClick={() => {
        if (!submitting) onClose();
      }}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="tasks-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="tasks-modal-header">
          <h2 className="tasks-modal-title">
            {isEdit ? t("tasks.editTitle") : t("tasks.createTitle")}
          </h2>
          <button
            aria-label={t("tasks.cancel")}
            className="tasks-icon-btn"
            disabled={submitting}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        <form className="tasks-form" noValidate onSubmit={handleSubmit}>
          {error && (
            <div className="tasks-error" role="alert">
              <span>{error}</span>
            </div>
          )}

          <div className="tasks-field">
            <label className="tasks-label" htmlFor="task-dataset-select">
              {t("tasks.datasetLabel")}
            </label>
            {datasets.length === 0 ? (
              <span className="tasks-field-hint">
                {t("tasks.noDatasetsHint")}
              </span>
            ) : (
              <Select
                disabled={submitting || !canEditTarget}
                id="task-dataset-select"
                onChange={setDatasetId}
                options={datasetOptions}
                value={datasetId}
              />
            )}
          </div>

          <div className="tasks-field">
            <div className="tasks-label-row">
              <label
                className="tasks-label"
                htmlFor={isEdit ? "task-platform-select" : undefined}
              >
                {isEdit ? t("tasks.platformLabel") : t("tasks.platformsLabel")}
              </label>
              {!isEdit && selectedPlatformIds.length > 0 && (
                <span className="tasks-field-hint">
                  {t("tasks.platformsSelected", {
                    count: selectedPlatformIds.length,
                  })}
                </span>
              )}
            </div>

            {platforms.length === 0 ? (
              <span className="tasks-field-hint">
                {t("tasks.noPlatformsHint")}
              </span>
            ) : isEdit ? (
              <Select
                disabled={submitting || !canEditTarget}
                id="task-platform-select"
                onChange={(nextId) =>
                  setSelectedPlatformIds(nextId ? [nextId] : [])
                }
                options={editPlatformOptions}
                value={selectedPlatformIds[0] ?? ""}
              />
            ) : (
              <div className="tasks-platform-list">
                {platforms.map((platform) => {
                  if (!platform.id) return null;
                  const checked = selectedPlatformIds.includes(platform.id);
                  return (
                    <label className="tasks-platform-option" key={platform.id}>
                      <span className="tasks-platform-option-left">
                        <input
                          checked={checked}
                          disabled={submitting}
                          onChange={() => togglePlatform(platform.id!)}
                          type="checkbox"
                        />
                        <span>{platform.name}</span>
                      </span>
                      <span className="tasks-connector-tag">
                        {platform.connectorId ?? t("tasks.noConnectorTag")}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}

            {!canEditTarget && (
              <span className="tasks-field-hint">
                {t("tasks.targetLockedHint")}
              </span>
            )}
          </div>

          <label className="tasks-field">
            <span className="tasks-label">
              {isMultiPlatform
                ? t("tasks.namePrefixLabel")
                : t("tasks.nameLabel")}
            </span>
            <input
              autoFocus
              className="tasks-input"
              disabled={submitting}
              maxLength={32}
              onChange={(event) => {
                setName(event.target.value);
                setNameTouched(true);
              }}
              placeholder={
                isMultiPlatform
                  ? t("tasks.namePrefixPlaceholder")
                  : t("tasks.namePlaceholder")
              }
              required
              value={name}
            />
            {isMultiPlatform && (
              <span className="tasks-field-hint">
                {t("tasks.namePrefixHint")}
              </span>
            )}
          </label>

          <label className="tasks-field">
            <span className="tasks-label">{t("tasks.descriptionLabel")}</span>
            <textarea
              className="tasks-textarea"
              disabled={submitting}
              maxLength={1024}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("tasks.descriptionPlaceholder")}
              value={description}
            />
          </label>

          {!isEdit && hasRunnableSelectedPlatform && (
            <label className="tasks-checkbox-row">
              <input
                checked={autoStart}
                disabled={submitting}
                onChange={(event) => setAutoStart(event.target.checked)}
                type="checkbox"
              />
              <span>{t("tasks.autoStartLabel")}</span>
            </label>
          )}

          <div className="tasks-modal-actions">
            <button
              className="tasks-btn tasks-btn-secondary"
              disabled={submitting}
              onClick={onClose}
              type="button"
            >
              {t("tasks.cancel")}
            </button>
            <button
              className="tasks-btn tasks-btn-primary"
              disabled={
                submitting ||
                datasets.length === 0 ||
                platforms.length === 0
              }
              type="submit"
            >
              {submitting
                ? isEdit
                  ? t("tasks.saving")
                  : t("tasks.creating")
                : isEdit
                  ? t("tasks.save")
                  : isMultiPlatform
                    ? t("tasks.createBatchConfirm", {
                        count: selectedPlatformIds.length,
                      })
                    : t("tasks.createConfirm")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
