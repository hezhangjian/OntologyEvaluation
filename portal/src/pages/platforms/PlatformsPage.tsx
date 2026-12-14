import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  createPlatform,
  deletePlatform,
  listConnectors,
  listPlatforms,
  updatePlatform,
} from "@ontology-evaluation/api/client";
import type {
  Connector,
  ConnectorConfigField,
  Platform,
  SecretFieldState,
} from "@ontology-evaluation/api/types";
import {
  Eye,
  EyeOff,
  KeyRound,
  Pencil,
  Plug,
  Plus,
  Server,
  Trash2,
  X,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { enUS } from "@/i18n/resources";
import "./PlatformsPage.css";

type KnownLabelKey = keyof typeof enUS.connectorFields.labels;
type KnownPlaceholderKey = keyof typeof enUS.connectorFields.placeholders;

interface PlatformDraft {
  id?: string;
  name: string;
  description: string;
  connectorId: string;
  config: Record<string, string>;
  savedSecretState: Record<string, SecretFieldState>;
  clearSecrets: Record<string, boolean>;
}

function isKnownLabelKey(key: string): key is KnownLabelKey {
  return Object.prototype.hasOwnProperty.call(enUS.connectorFields.labels, key);
}

function isKnownPlaceholderKey(key: string): key is KnownPlaceholderKey {
  return Object.prototype.hasOwnProperty.call(
    enUS.connectorFields.placeholders,
    key,
  );
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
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

function buildInitialConfig(
  connector: Connector | undefined,
  existing?: Record<string, string>,
): Record<string, string> {
  const next: Record<string, string> = {};
  for (const field of connector?.configFields ?? []) {
    const key = field.key ?? "";
    if (!key) {
      continue;
    }
    next[key] = field.type === "secret" ? "" : (existing?.[key] ?? "");
  }
  return next;
}

function resolvePrimaryAddress(platform: Platform): string {
  const config = platform.config;
  if (!config) {
    return "";
  }
  return config.baseUrl || config.endpoint || "";
}

export function PlatformsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Platform[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlatformDraft | null>(null);
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>(
    {},
  );
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const connectorById = useMemo(() => {
    const map = new Map<string, Connector>();
    for (const connector of connectors) {
      if (connector.id) {
        map.set(connector.id, connector);
      }
    }
    return map;
  }, [connectors]);

  const resolveFieldLabel = useCallback(
    (field: ConnectorConfigField): string => {
      const key = field.key ?? "";
      if (isKnownLabelKey(key)) {
        return t(`connectorFields.labels.${key}`);
      }
      return field.label ?? key;
    },
    [t],
  );

  const resolveFieldPlaceholder = useCallback(
    (field: ConnectorConfigField): string => {
      const key = field.key ?? "";
      if (isKnownPlaceholderKey(key)) {
        return t(`connectorFields.placeholders.${key}`);
      }
      return field.placeholder ?? "";
    },
    [t],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [platformPage, connectorPage] = await Promise.all([
        listPlatforms(),
        listConnectors(),
      ]);
      const nextItems = platformPage.items ?? [];
      setItems(nextItems);
      setTotal(platformPage.total ?? nextItems.length);
      setConnectors(connectorPage.items ?? []);
    } catch (err) {
      setError(extractErrorMessage(err, t("platforms.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openCreate = () => {
    const defaultConnector = connectors[0];
    const defaultConnectorId = defaultConnector?.id ?? "";
    setFormError(null);
    setRevealedSecrets({});
    setDraft({
      name: "",
      description: "",
      connectorId: defaultConnectorId,
      config: buildInitialConfig(defaultConnector),
      savedSecretState: {},
      clearSecrets: {},
    });
  };

  const openEdit = (platform: Platform) => {
    const connectorId = platform.connectorId ?? "";
    const connector = connectorById.get(connectorId);
    setFormError(null);
    setRevealedSecrets({});
    setDraft({
      id: platform.id,
      name: platform.name ?? "",
      description: platform.description ?? "",
      connectorId,
      config: buildInitialConfig(connector, platform.config),
      savedSecretState: platform.secretState ?? {},
      clearSecrets: {},
    });
  };

  const closeModal = () => {
    if (!saving) {
      setDraft(null);
      setFormError(null);
      setRevealedSecrets({});
    }
  };

  const handleConnectorChange = (nextConnectorId: string) => {
    if (!draft) {
      return;
    }
    const nextConnector = connectorById.get(nextConnectorId);
    setFormError(null);
    setRevealedSecrets({});
    setDraft({
      ...draft,
      connectorId: nextConnectorId,
      config: buildInitialConfig(nextConnector),
      savedSecretState: {},
      clearSecrets: {},
    });
  };

  const handleConfigValueChange = (key: string, value: string) => {
    setDraft((prev) =>
      prev
        ? {
            ...prev,
            config: {
              ...prev.config,
              [key]: value,
            },
          }
        : prev,
    );
  };

  const toggleClearSecret = (key: string) => {
    setDraft((prev) => {
      if (!prev) {
        return prev;
      }
      const nextClear = !prev.clearSecrets[key];
      return {
        ...prev,
        clearSecrets: {
          ...prev.clearSecrets,
          [key]: nextClear,
        },
        config: nextClear
          ? {
              ...prev.config,
              [key]: "",
            }
          : prev.config,
      };
    });
  };

  const toggleRevealSecret = (key: string) => {
    setRevealedSecrets((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const activeConnector = draft
    ? connectorById.get(draft.connectorId)
    : undefined;
  const activeConfigFields = activeConnector?.configFields ?? [];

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

    if (!draft.id && !draft.connectorId) {
      setFormError(t("platforms.connectorRequired"));
      return;
    }

    const configPayload: Record<string, string> = {};
    const clearSecrets: string[] = [];

    for (const field of activeConfigFields) {
      const key = field.key ?? "";
      if (!key) {
        continue;
      }
      const label = resolveFieldLabel(field);
      const rawValue = (draft.config[key] ?? "").trim();

      if (field.type === "secret") {
        const isCleared = Boolean(draft.clearSecrets[key]);
        const hasStored =
          Boolean(draft.savedSecretState[key]?.configured) && !isCleared;

        if (isCleared) {
          clearSecrets.push(key);
        } else if (rawValue.length > 0) {
          configPayload[key] = rawValue;
        }

        if (field.required && rawValue.length === 0 && !hasStored) {
          setFormError(t("platforms.fieldRequired", { label }));
          return;
        }
        continue;
      }

      if (field.required && rawValue.length === 0) {
        setFormError(t("platforms.fieldRequired", { label }));
        return;
      }

      if (rawValue.length > 0 && field.type === "url" && !isValidHttpUrl(rawValue)) {
        setFormError(t("platforms.fieldInvalidUrl", { label }));
        return;
      }

      configPayload[key] = rawValue;
    }

    setSaving(true);
    setFormError(null);
    try {
      const description = draft.description.trim();
      if (draft.id) {
        await updatePlatform(draft.id, {
          name,
          description,
          config: configPayload,
          ...(clearSecrets.length > 0 ? { clearSecrets } : {}),
        });
      } else {
        await createPlatform({
          name,
          description,
          connectorId: draft.connectorId,
          config: configPayload,
        });
      }
      setDraft(null);
      setRevealedSecrets({});
      await loadData();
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
      await loadData();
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
            onClick={() => void loadData()}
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
          {items.map((platform) => {
            const connector = platform.connectorId
              ? connectorById.get(platform.connectorId)
              : undefined;
            const connectorTitle =
              connector?.name || platform.connectorId || "";
            const primaryAddress = resolvePrimaryAddress(platform);

            return (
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

                {connectorTitle && (
                  <div className="platform-card-meta">
                    <span className="platform-card-connector">
                      <Plug aria-hidden="true" size={11} />
                      <span>{connectorTitle}</span>
                    </span>
                    {primaryAddress && (
                      <span
                        className="platform-card-endpoint"
                        title={primaryAddress}
                      >
                        {primaryAddress}
                      </span>
                    )}
                  </div>
                )}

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
            );
          })}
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

            <form className="platforms-form" noValidate onSubmit={handleSubmit}>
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
                  {t("platforms.connectorLabel")}
                </span>
                <select
                  className="platforms-input"
                  disabled={saving || Boolean(draft.id)}
                  onChange={(event) =>
                    handleConnectorChange(event.target.value)
                  }
                  required
                  value={draft.connectorId}
                >
                  {connectors.map((connector) => (
                    <option key={connector.id} value={connector.id}>
                      {connector.name ?? connector.id}
                    </option>
                  ))}
                </select>
              </label>

              {activeConfigFields.length > 0 && (
                <div className="platforms-config-section">
                  <div className="platforms-config-title">
                    {t("platforms.configSectionTitle")}
                  </div>

                  {activeConfigFields.map((field) => {
                    const key = field.key ?? "";
                    if (!key) {
                      return null;
                    }
                    const label = resolveFieldLabel(field);
                    const placeholder = resolveFieldPlaceholder(field);
                    const value = draft.config[key] ?? "";

                    if (field.type === "secret") {
                      const secretInfo = draft.savedSecretState[key];
                      const isConfigured = Boolean(secretInfo?.configured);
                      const isCleared = Boolean(draft.clearSecrets[key]);
                      const isRevealed = Boolean(revealedSecrets[key]);

                      return (
                        <div className="platforms-field" key={key}>
                          <div className="platforms-label-row">
                            <label
                              className="platforms-label"
                              htmlFor={`platform-field-${key}`}
                            >
                              <span>{label}</span>
                              {!field.required && (
                                <span className="platforms-optional-tag">
                                  ({t("platforms.optionalTag")})
                                </span>
                              )}
                            </label>

                            {isConfigured && (
                              <div className="platforms-secret-meta">
                                {!isCleared && (
                                  <span className="platforms-secret-badge">
                                    <KeyRound aria-hidden="true" size={11} />
                                    <span>
                                      {t("platforms.secretConfigured")}
                                      {secretInfo?.masked
                                        ? ` · ${secretInfo.masked}`
                                        : ""}
                                    </span>
                                  </span>
                                )}
                                <button
                                  className="platforms-inline-action"
                                  disabled={saving}
                                  onClick={() => toggleClearSecret(key)}
                                  type="button"
                                >
                                  {isCleared
                                    ? t("platforms.secretUndoClear")
                                    : t("platforms.secretClear")}
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="platforms-secret-wrapper">
                            <input
                              autoComplete="new-password"
                              className="platforms-input platforms-secret-input"
                              disabled={saving || isCleared}
                              id={`platform-field-${key}`}
                              maxLength={512}
                              onChange={(event) =>
                                handleConfigValueChange(key, event.target.value)
                              }
                              placeholder={
                                isConfigured && !isCleared
                                  ? t("platforms.secretKeepPlaceholder")
                                  : placeholder
                              }
                              type={isRevealed ? "text" : "password"}
                              value={value}
                            />
                            <button
                              aria-label={
                                isRevealed
                                  ? t("platforms.hideSecret")
                                  : t("platforms.showSecret")
                              }
                              className="platforms-secret-toggle"
                              disabled={saving || isCleared}
                              onClick={() => toggleRevealSecret(key)}
                              title={
                                isRevealed
                                  ? t("platforms.hideSecret")
                                  : t("platforms.showSecret")
                              }
                              type="button"
                            >
                              {isRevealed ? (
                                <EyeOff aria-hidden="true" size={15} />
                              ) : (
                                <Eye aria-hidden="true" size={15} />
                              )}
                            </button>
                          </div>

                          {isCleared && (
                            <p className="platforms-field-hint">
                              {t("platforms.secretClearedHint")}
                            </p>
                          )}
                        </div>
                      );
                    }

                    return (
                      <label className="platforms-field" key={key}>
                        <span className="platforms-label">
                          <span>{label}</span>
                          {!field.required && (
                            <span className="platforms-optional-tag">
                              ({t("platforms.optionalTag")})
                            </span>
                          )}
                        </span>
                        <input
                          autoComplete="off"
                          className="platforms-input"
                          disabled={saving}
                          maxLength={512}
                          onChange={(event) =>
                            handleConfigValueChange(key, event.target.value)
                          }
                          placeholder={placeholder}
                          required={Boolean(field.required)}
                          type={field.type === "url" ? "url" : "text"}
                          value={value}
                        />
                      </label>
                    );
                  })}
                </div>
              )}

              <label className="platforms-field">
                <span className="platforms-label">
                  <span>{t("platforms.descriptionLabel")}</span>
                  <span className="platforms-optional-tag">
                    ({t("platforms.optionalTag")})
                  </span>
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
