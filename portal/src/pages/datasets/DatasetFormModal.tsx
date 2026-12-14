import { useState, type FormEvent } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { extractDatasetApiError } from "./dataset-utils";

export interface DatasetFormValues {
  name: string;
  description: string;
}

interface DatasetFormModalProps {
  initialValues: DatasetFormValues;
  isEdit: boolean;
  onClose: () => void;
  onSave: (values: DatasetFormValues) => Promise<void>;
}

export function DatasetFormModal({
  initialValues,
  isEdit,
  onClose,
  onSave,
}: DatasetFormModalProps) {
  const { t } = useTranslation();
  const [name, setName] = useState(initialValues.name);
  const [description, setDescription] = useState(initialValues.description);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const handleClose = () => {
    if (!saving) {
      onClose();
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError(t("datasets.nameRequired"));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      await onSave({
        name: trimmedName,
        description: description.trim(),
      });
    } catch (err) {
      setFormError(extractDatasetApiError(err, t("datasets.saveError")));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="datasets-modal-backdrop"
      onClick={handleClose}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="datasets-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="datasets-modal-header">
          <h2 className="datasets-modal-title">
            {isEdit ? t("datasets.editTitle") : t("datasets.createTitle")}
          </h2>
          <button
            aria-label={t("datasets.cancel")}
            className="datasets-icon-btn"
            disabled={saving}
            onClick={handleClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        <form className="datasets-form" onSubmit={handleSubmit}>
          {formError && (
            <div className="datasets-error" role="alert">
              <span>{formError}</span>
            </div>
          )}

          <label className="datasets-field">
            <span className="datasets-label">{t("datasets.nameLabel")}</span>
            <input
              autoFocus
              className="datasets-input"
              disabled={saving}
              maxLength={32}
              onChange={(event) => setName(event.target.value)}
              placeholder={t("datasets.namePlaceholder")}
              required
              value={name}
            />
          </label>

          <label className="datasets-field">
            <span className="datasets-label">
              {t("datasets.descriptionLabel")}
            </span>
            <textarea
              className="datasets-textarea"
              disabled={saving}
              maxLength={1024}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("datasets.descriptionPlaceholder")}
              value={description}
            />
          </label>

          <div className="datasets-modal-actions">
            <button
              className="datasets-btn datasets-btn-secondary"
              disabled={saving}
              onClick={handleClose}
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
  );
}
