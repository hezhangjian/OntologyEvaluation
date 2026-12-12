import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  createPlatform,
  deletePlatform,
  listPlatforms,
  updatePlatform,
} from "@ontology-evaluation/api/client";
import type { Platform } from "@ontology-evaluation/api/types";
import { Pencil, Plus, Server, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./PlatformsPage.css";

interface PlatformDraft {
  id?: string;
  name: string;
  description: string;
}

function extractErrorMessage(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function PlatformsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Platform[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlatformDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPlatforms = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listPlatforms();
      const nextItems = page.items ?? [];
      setItems(nextItems);
      setTotal(page.total ?? nextItems.length);
    } catch (err) {
      setError(extractErrorMessage(err, t("platforms.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadPlatforms();
  }, [loadPlatforms]);

  const openCreate = () => {
    setFormError(null);
    setDraft({ name: "", description: "" });
  };

  const openEdit = (platform: Platform) => {
    setFormError(null);
    setDraft({
      id: platform.id,
      name: platform.name ?? "",
      description: platform.description ?? "",
    });
  };

  const closeModal = () => {
    if (!saving) {
      setDraft(null);
      setFormError(null);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!draft) {
      return;
    }

    const name = draft.name.trim();
    if (!name) {
      setFormError(t("platforms.nameRequired"));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      const description = draft.description.trim();
      if (draft.id) {
        await updatePlatform(draft.id, { name, description });
      } else {
        await createPlatform({ name, description });
      }
      setDraft(null);
      await loadPlatforms();
    } catch (err) {
      setFormError(extractErrorMessage(err, t("platforms.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (platform: Platform) => {
    if (
      !platform.id ||
      !window.confirm(
        t("platforms.deleteConfirm", { name: platform.name ?? platform.id }),
      )
    ) {
      return;
    }

    setError(null);
    try {
      await deletePlatform(platform.id);
      await loadPlatforms();
    } catch (err) {
      setError(extractErrorMessage(err, t("platforms.deleteError")));
    }
  };

  return (
    <div className="platforms-page">
      <div className="platforms-toolbar">
        <span className="platforms-count">
          {!loading ? t("platforms.count", { count: total }) : ""}
        </span>
        <button
          className="platforms-btn platforms-btn-primary"
          onClick={openCreate}
          type="button"
        >
          <Plus aria-hidden="true" size={15} />
          <span>{t("platforms.createAction")}</span>
        </button>
      </div>

      {error && (
        <div className="platforms-error" role="alert">
          <span>{error}</span>
          <button
            className="platforms-btn platforms-btn-secondary"
            onClick={() => void loadPlatforms()}
            type="button"
          >
            {t("platforms.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="platforms-state">{t("platforms.loading")}</div>
      ) : items.length === 0 ? (
        <div className="platforms-empty">
          <span>{t("platforms.empty")}</span>
          <button
            className="platforms-btn platforms-btn-secondary"
            onClick={openCreate}
            type="button"
          >
            <Plus aria-hidden="true" size={15} />
            <span>{t("platforms.createAction")}</span>
          </button>
        </div>
      ) : (
        <ul className="platforms-grid">
          {items.map((platform) => (
            <li className="platform-card" key={platform.id}>
              <div className="platform-card-header">
                <div className="platform-card-identity">
                  <span className="platform-card-icon">
                    <Server aria-hidden="true" size={15} />
                  </span>
                  <span className="platform-card-name" title={platform.name}>
                    {platform.name}
                  </span>
                </div>
                <div className="platform-card-actions">
                  <button
                    aria-label={t("platforms.editAction")}
                    className="platforms-icon-btn"
                    onClick={() => openEdit(platform)}
                    title={t("platforms.editAction")}
                    type="button"
                  >
                    <Pencil aria-hidden="true" size={14} />
                  </button>
                  <button
                    aria-label={t("platforms.deleteAction")}
                    className="platforms-icon-btn is-danger"
                    onClick={() => void handleDelete(platform)}
                    title={t("platforms.deleteAction")}
                    type="button"
                  >
                    <Trash2 aria-hidden="true" size={14} />
                  </button>
                </div>
              </div>

              <p
                className={
                  platform.description
                    ? "platform-card-desc"
                    : "platform-card-desc is-empty"
                }
              >
                {platform.description || t("platforms.noDescription")}
              </p>
            </li>
          ))}
        </ul>
      )}

      {draft && (
        <div
          className="platforms-modal-backdrop"
          onClick={closeModal}
          role="presentation"
        >
          <div
            aria-modal="true"
            className="platforms-modal"
            onClick={(event) => event.stopPropagation()}
            role="dialog"
          >
            <div className="platforms-modal-header">
              <h2 className="platforms-modal-title">
                {draft.id
                  ? t("platforms.editTitle")
                  : t("platforms.createTitle")}
              </h2>
              <button
                aria-label={t("platforms.cancel")}
                className="platforms-icon-btn"
                disabled={saving}
                onClick={closeModal}
                type="button"
              >
                <X aria-hidden="true" size={16} />
              </button>
            </div>

            <form className="platforms-form" onSubmit={handleSubmit}>
              {formError && (
                <div className="platforms-error" role="alert">
                  <span>{formError}</span>
                </div>
              )}

              <label className="platforms-field">
                <span className="platforms-label">
                  {t("platforms.nameLabel")}
                </span>
                <input
                  autoFocus
                  className="platforms-input"
                  disabled={saving}
                  maxLength={32}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value })
                  }
                  placeholder={t("platforms.namePlaceholder")}
                  required
                  value={draft.name}
                />
              </label>

              <label className="platforms-field">
                <span className="platforms-label">
                  {t("platforms.descriptionLabel")}
                </span>
                <textarea
                  className="platforms-textarea"
                  disabled={saving}
                  maxLength={1024}
                  onChange={(event) =>
                    setDraft({ ...draft, description: event.target.value })
                  }
                  placeholder={t("platforms.descriptionPlaceholder")}
                  value={draft.description}
                />
              </label>

              <div className="platforms-modal-actions">
                <button
                  className="platforms-btn platforms-btn-secondary"
                  disabled={saving}
                  onClick={closeModal}
                  type="button"
                >
                  {t("platforms.cancel")}
                </button>
                <button
                  className="platforms-btn platforms-btn-primary"
                  disabled={saving}
                  type="submit"
                >
                  {saving ? t("platforms.saving") : t("platforms.save")}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
