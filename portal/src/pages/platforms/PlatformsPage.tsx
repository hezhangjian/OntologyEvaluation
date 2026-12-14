import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import {
  ApiError,
  createPlatform,
  deletePlatform,
  listConnectors,
  listPlatforms,
  updatePlatform,
} from "@ontology-evaluation/api/client";
import {
  ConnectorId,
  type Connector,
  type Platform,
} from "@ontology-evaluation/api/types";
import { Pencil, Plug, Plus, Server, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  UrlApiKeyConfigFields,
  type UrlApiKeyFormValue,
} from "./UrlApiKeyConfigFields";
import "./PlatformsPage.css";

interface DataArtsFormValue {
  endpoint: string;
  projectId: string;
  workspaceId: string;
}

interface PlatformDraft {
  id?: string;
  name: string;
  description: string;
  connectorId: ConnectorId;
  autoOntology: UrlApiKeyFormValue;
  dataArts: DataArtsFormValue;
  semantica: UrlApiKeyFormValue;
}

const DEFAULT_URL_API_KEY_FORM: UrlApiKeyFormValue = {
  baseUrl: "",
  apiKey: "",
  apiKeyConfigured: false,
  apiKeyMasked: "",
  clearApiKey: false,
};

const DEFAULT_DATAARTS_FORM: DataArtsFormValue = {
  endpoint: "",
  projectId: "",
  workspaceId: "",
};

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

function resolvePrimaryAddress(platform: Platform): string {
  switch (platform.connectorId) {
    case ConnectorId.autoontology:
      return platform.autoOntologyConfig?.baseUrl ?? "";
    case ConnectorId.dataarts:
      return platform.dataArtsConfig?.endpoint ?? "";
    case ConnectorId.semantica:
      return platform.semanticaConfig?.baseUrl ?? "";
    default:
      return "";
  }
}

export function PlatformsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Platform[]>([]);
  const [connectors, setConnectors] = useState<Connector[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlatformDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const connectorNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const connector of connectors) {
      if (connector.id) {
        map.set(connector.id, connector.name ?? connector.id);
      }
    }
    return map;
  }, [connectors]);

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
    const defaultConnectorId =
      connectors[0]?.id ?? ConnectorId.autoontology;
    setFormError(null);
    setDraft({
      name: "",
      description: "",
      connectorId: defaultConnectorId,
      autoOntology: { ...DEFAULT_URL_API_KEY_FORM },
      dataArts: { ...DEFAULT_DATAARTS_FORM },
      semantica: { ...DEFAULT_URL_API_KEY_FORM },
    });
  };

  const openEdit = (platform: Platform) => {
    setFormError(null);
    setDraft({
      id: platform.id,
      name: platform.name ?? "",
      description: platform.description ?? "",
      connectorId: platform.connectorId ?? ConnectorId.autoontology,
      autoOntology: {
        baseUrl: platform.autoOntologyConfig?.baseUrl ?? "",
        apiKey: "",
        apiKeyConfigured: Boolean(platform.autoOntologyConfig?.apiKeyConfigured),
        apiKeyMasked: platform.autoOntologyConfig?.apiKeyMasked ?? "",
        clearApiKey: false,
      },
      dataArts: {
        endpoint: platform.dataArtsConfig?.endpoint ?? "",
        projectId: platform.dataArtsConfig?.projectId ?? "",
        workspaceId: platform.dataArtsConfig?.workspaceId ?? "",
      },
      semantica: {
        baseUrl: platform.semanticaConfig?.baseUrl ?? "",
        apiKey: "",
        apiKeyConfigured: Boolean(platform.semanticaConfig?.apiKeyConfigured),
        apiKeyMasked: platform.semanticaConfig?.apiKeyMasked ?? "",
        clearApiKey: false,
      },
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

    const description = draft.description.trim();

    if (draft.connectorId === ConnectorId.autoontology) {
      const baseUrl = draft.autoOntology.baseUrl.trim();
      const apiKey = draft.autoOntology.apiKey.trim();
      if (!isValidHttpUrl(baseUrl)) {
        setFormError(t("platforms.baseUrlInvalid"));
        return;
      }

      setSaving(true);
      setFormError(null);
      try {
        if (draft.id) {
          await updatePlatform(draft.id, {
            name,
            description,
            autoOntologyConfig: {
              baseUrl,
              apiKey: draft.autoOntology.clearApiKey
                ? undefined
                : apiKey || undefined,
              clearApiKey: draft.autoOntology.clearApiKey || undefined,
            },
          });
        } else {
          await createPlatform({
            name,
            description,
            connectorId: ConnectorId.autoontology,
            autoOntologyConfig: {
              baseUrl,
              apiKey: apiKey || undefined,
            },
          });
        }
        setDraft(null);
        await loadData();
      } catch (err) {
        setFormError(extractErrorMessage(err, t("platforms.saveError")));
      } finally {
        setSaving(false);
      }
      return;
    }

    if (draft.connectorId === ConnectorId.dataarts) {
      const endpoint = draft.dataArts.endpoint.trim();
      const projectId = draft.dataArts.projectId.trim();
      const workspaceId = draft.dataArts.workspaceId.trim();

      if (!isValidHttpUrl(endpoint)) {
        setFormError(t("platforms.endpointInvalid"));
        return;
      }
      if (!projectId) {
        setFormError(t("platforms.projectIdRequired"));
        return;
      }
      if (!workspaceId) {
        setFormError(t("platforms.workspaceIdRequired"));
        return;
      }

      setSaving(true);
      setFormError(null);
      try {
        const dataArtsConfig = { endpoint, projectId, workspaceId };
        if (draft.id) {
          await updatePlatform(draft.id, {
            name,
            description,
            dataArtsConfig,
          });
        } else {
          await createPlatform({
            name,
            description,
            connectorId: ConnectorId.dataarts,
            dataArtsConfig,
          });
        }
        setDraft(null);
        await loadData();
      } catch (err) {
        setFormError(extractErrorMessage(err, t("platforms.saveError")));
      } finally {
        setSaving(false);
      }
      return;
    }

    const baseUrl = draft.semantica.baseUrl.trim();
    const apiKey = draft.semantica.apiKey.trim();
    if (!isValidHttpUrl(baseUrl)) {
      setFormError(t("platforms.baseUrlInvalid"));
      return;
    }

    setSaving(true);
    setFormError(null);
    try {
      if (draft.id) {
        await updatePlatform(draft.id, {
          name,
          description,
          semanticaConfig: {
            baseUrl,
            apiKey: draft.semantica.clearApiKey
              ? undefined
              : apiKey || undefined,
            clearApiKey: draft.semantica.clearApiKey || undefined,
          },
        });
      } else {
        await createPlatform({
          name,
          description,
          connectorId: ConnectorId.semantica,
          semanticaConfig: {
            baseUrl,
            apiKey: apiKey || undefined,
          },
        });
      }
      setDraft(null);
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
            const connectorTitle = platform.connectorId
              ? (connectorNameById.get(platform.connectorId) ??
                platform.connectorId)
              : "";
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
                  onChange={(event) => {
                    setFormError(null);
                    setDraft({
                      ...draft,
                      connectorId: event.target.value as ConnectorId,
                    });
                  }}
                  required
                  value={draft.connectorId}
                >
                  {(connectors.length > 0
                    ? connectors
                    : [
                        { id: ConnectorId.autoontology, name: "AutoOntology" },
                        { id: ConnectorId.dataarts, name: "DataArts" },
                        { id: ConnectorId.semantica, name: "Semantica" },
                      ]
                  ).map((connector) => (
                    <option key={connector.id} value={connector.id}>
                      {connector.name ?? connector.id}
                    </option>
                  ))}
                </select>
              </label>

              <div className="platforms-config-section">
                <div className="platforms-config-title">
                  {t("platforms.configSectionTitle")}
                </div>

                {draft.connectorId === ConnectorId.autoontology && (
                  <UrlApiKeyConfigFields
                    baseUrlPlaceholder="http://localhost:3001"
                    disabled={saving}
                    idPrefix="autoontology"
                    onChange={(autoOntology) =>
                      setDraft({ ...draft, autoOntology })
                    }
                    value={draft.autoOntology}
                  />
                )}

                {draft.connectorId === ConnectorId.dataarts && (
                  <>
                    <label className="platforms-field">
                      <span className="platforms-label">
                        {t("platforms.endpointLabel")}
                      </span>
                      <input
                        autoComplete="off"
                        className="platforms-input"
                        disabled={saving}
                        maxLength={512}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            dataArts: {
                              ...draft.dataArts,
                              endpoint: event.target.value,
                            },
                          })
                        }
                        placeholder="https://dataarts.cn-north-4.myhuaweicloud.com"
                        required
                        type="url"
                        value={draft.dataArts.endpoint}
                      />
                    </label>

                    <label className="platforms-field">
                      <span className="platforms-label">
                        {t("platforms.projectIdLabel")}
                      </span>
                      <input
                        autoComplete="off"
                        className="platforms-input"
                        disabled={saving}
                        maxLength={64}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            dataArts: {
                              ...draft.dataArts,
                              projectId: event.target.value,
                            },
                          })
                        }
                        placeholder={t("platforms.projectIdPlaceholder")}
                        required
                        value={draft.dataArts.projectId}
                      />
                    </label>

                    <label className="platforms-field">
                      <span className="platforms-label">
                        {t("platforms.workspaceIdLabel")}
                      </span>
                      <input
                        autoComplete="off"
                        className="platforms-input"
                        disabled={saving}
                        maxLength={64}
                        onChange={(event) =>
                          setDraft({
                            ...draft,
                            dataArts: {
                              ...draft.dataArts,
                              workspaceId: event.target.value,
                            },
                          })
                        }
                        placeholder={t("platforms.workspaceIdPlaceholder")}
                        required
                        value={draft.dataArts.workspaceId}
                      />
                    </label>
                  </>
                )}

                {draft.connectorId === ConnectorId.semantica && (
                  <UrlApiKeyConfigFields
                    baseUrlPlaceholder="http://localhost:8000"
                    disabled={saving}
                    idPrefix="semantica"
                    onChange={(semantica) =>
                      setDraft({ ...draft, semantica })
                    }
                    value={draft.semantica}
                  />
                )}
              </div>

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
