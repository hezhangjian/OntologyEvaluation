import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type FormEvent,
} from "react";
import {
  ApiError,
  clonePlatform,
  createPlatform,
  deletePlatform,
  listConnectors,
  listPlatforms,
  probePlatformConnection,
  testPlatformConnection,
  updatePlatform,
} from "@ontology-evaluation/api/client";
import {
  ConnectorId,
  LlmProvider,
  type Connector,
  type Platform,
  type PlatformConnectionResult,
} from "@ontology-evaluation/api/types";
import { Activity, Copy, Pencil, Plus, Server, Trash2, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select, type SelectOption } from "@/components/select/Select";
import {
  UrlApiKeyConfigFields,
  type UrlApiKeyFormValue,
} from "./UrlApiKeyConfigFields";
import "./PlatformsPage.css";

type ConnectorSelection = "" | ConnectorId;

interface DataArtsFormValue {
  endpoint: string;
  projectId: string;
  workspaceId: string;
}

interface LlmPromptFormValue {
  provider: LlmProvider;
  urlApiKey: UrlApiKeyFormValue;
  model: string;
  temperature: string;
  timeoutSeconds: string;
  systemPrompt: string;
}

interface PlatformDraft {
  id?: string;
  initialConnectorId: ConnectorSelection;
  name: string;
  description: string;
  connectorId: ConnectorSelection;
  autoOntology: UrlApiKeyFormValue;
  dataArts: DataArtsFormValue;
  semantica: UrlApiKeyFormValue;
  llmPrompt: LlmPromptFormValue;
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

const DEFAULT_LLM_PROMPT_FORM: LlmPromptFormValue = {
  provider: LlmProvider["openai-compatible"],
  urlApiKey: { ...DEFAULT_URL_API_KEY_FORM },
  model: "",
  temperature: "0.1",
  timeoutSeconds: "240",
  systemPrompt: "",
};

const LLM_PROVIDER_OPTIONS: readonly SelectOption<LlmProvider>[] = [
  { label: "OpenAI-Compatible (Doubao / DeepSeek / Qwen)", value: LlmProvider["openai-compatible"] },
  { label: "OpenAI", value: LlmProvider.openai },
  { label: "Anthropic", value: LlmProvider.anthropic },
  { label: "Google Gemini", value: LlmProvider.gemini },
];

const FALLBACK_CONNECTORS: readonly { id: ConnectorId; name: string }[] = [
  { id: ConnectorId.autoontology, name: "AutoOntology" },
  { id: ConnectorId.dataarts, name: "DataArts" },
  { id: ConnectorId.semantica, name: "Semantica" },
  { id: ConnectorId["llm-prompt"], name: "LLM Prompt" },
];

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
    case ConnectorId["llm-prompt"]: {
      const model = platform.llmPromptConfig?.model ?? "";
      const baseUrl = platform.llmPromptConfig?.baseUrl ?? "";
      return model && baseUrl ? `${model} (${baseUrl})` : model || baseUrl;
    }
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
  const [cardTestMap, setCardTestMap] = useState<
    Record<string, PlatformConnectionResult>
  >({});
  const [testingPlatformId, setTestingPlatformId] = useState<string | null>(
    null,
  );
  const [draft, setDraft] = useState<PlatformDraft | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [probeResult, setProbeResult] =
    useState<PlatformConnectionResult | null>(null);
  const [probing, setProbing] = useState(false);
  const [saving, setSaving] = useState(false);

  const connectorNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of FALLBACK_CONNECTORS) {
      map.set(item.id, item.name);
    }
    for (const connector of connectors) {
      if (connector.id) {
        map.set(connector.id, connector.name ?? connector.id);
      }
    }
    return map;
  }, [connectors]);

  const connectorOptions = useMemo<readonly SelectOption<ConnectorSelection>[]>(
    () => {
      const source = connectors.length > 0 ? connectors : FALLBACK_CONNECTORS;
      return [
        { label: t("platforms.connectorNone"), muted: true, value: "" },
        ...source
          .filter((item): item is { id: ConnectorId; name?: string } =>
            Boolean(item.id),
          )
          .map((item) => ({
            label: item.name ?? item.id,
            value: item.id,
          })),
      ];
    },
    [connectors, t],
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
    setFormError(null);
    setProbeResult(null);
    setDraft({
      initialConnectorId: "",
      name: "",
      description: "",
      connectorId: "",
      autoOntology: { ...DEFAULT_URL_API_KEY_FORM },
      dataArts: { ...DEFAULT_DATAARTS_FORM },
      semantica: { ...DEFAULT_URL_API_KEY_FORM },
      llmPrompt: {
        ...DEFAULT_LLM_PROMPT_FORM,
        urlApiKey: { ...DEFAULT_URL_API_KEY_FORM },
      },
    });
  };

  const openEdit = (platform: Platform) => {
    const connectorId: ConnectorSelection = platform.connectorId ?? "";
    setFormError(null);
    setProbeResult(null);
    setDraft({
      id: platform.id,
      initialConnectorId: connectorId,
      name: platform.name ?? "",
      description: platform.description ?? "",
      connectorId,
      autoOntology: {
        baseUrl: platform.autoOntologyConfig?.baseUrl ?? "",
        apiKey: "",
        apiKeyConfigured: Boolean(
          platform.autoOntologyConfig?.apiKeyConfigured,
        ),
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
      llmPrompt: {
        provider:
          platform.llmPromptConfig?.provider ??
          LlmProvider["openai-compatible"],
        urlApiKey: {
          baseUrl: platform.llmPromptConfig?.baseUrl ?? "",
          apiKey: "",
          apiKeyConfigured: Boolean(
            platform.llmPromptConfig?.apiKeyConfigured,
          ),
          apiKeyMasked: platform.llmPromptConfig?.apiKeyMasked ?? "",
          clearApiKey: false,
        },
        model: platform.llmPromptConfig?.model ?? "",
        temperature: String(platform.llmPromptConfig?.temperature ?? 0.1),
        timeoutSeconds: String(platform.llmPromptConfig?.timeoutSeconds ?? 240),
        systemPrompt: platform.llmPromptConfig?.systemPrompt ?? "",
      },
    });
  };

  const closeModal = () => {
    if (!saving && !probing) {
      setDraft(null);
      setFormError(null);
      setProbeResult(null);
    }
  };

  const handleProbeDraft = async () => {
    if (!draft || draft.connectorId === "") {
      return;
    }
    setFormError(null);
    setProbeResult(null);
    setProbing(true);
    try {
      if (draft.connectorId === ConnectorId.autoontology) {
        const res = await probePlatformConnection({
          platformId: draft.id,
          connectorId: ConnectorId.autoontology,
          autoOntologyConfig: {
            baseUrl: draft.autoOntology.baseUrl.trim(),
            apiKey: draft.autoOntology.apiKey.trim() || undefined,
          },
        });
        setProbeResult(res);
      } else if (draft.connectorId === ConnectorId.dataarts) {
        const res = await probePlatformConnection({
          platformId: draft.id,
          connectorId: ConnectorId.dataarts,
          dataArtsConfig: {
            endpoint: draft.dataArts.endpoint.trim(),
            projectId: draft.dataArts.projectId.trim(),
            workspaceId: draft.dataArts.workspaceId.trim(),
          },
        });
        setProbeResult(res);
      } else if (draft.connectorId === ConnectorId.semantica) {
        const res = await probePlatformConnection({
          platformId: draft.id,
          connectorId: ConnectorId.semantica,
          semanticaConfig: {
            baseUrl: draft.semantica.baseUrl.trim(),
            apiKey: draft.semantica.apiKey.trim() || undefined,
          },
        });
        setProbeResult(res);
      } else if (draft.connectorId === ConnectorId["llm-prompt"]) {
        const res = await probePlatformConnection({
          platformId: draft.id,
          connectorId: ConnectorId["llm-prompt"],
          llmPromptConfig: {
            provider: draft.llmPrompt.provider,
            baseUrl: draft.llmPrompt.urlApiKey.baseUrl.trim(),
            model: draft.llmPrompt.model.trim(),
            apiKey: draft.llmPrompt.urlApiKey.apiKey.trim() || undefined,
          },
        });
        setProbeResult(res);
      }
    } catch (err) {
      setFormError(extractErrorMessage(err, t("platforms.testConnectionError")));
    } finally {
      setProbing(false);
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

    if (draft.connectorId === "") {
      setSaving(true);
      setFormError(null);
      try {
        if (draft.id) {
          await updatePlatform(draft.id, {
            name,
            description,
            ...(draft.initialConnectorId !== ""
              ? { clearConnector: true }
              : {}),
          });
        } else {
          await createPlatform({ name, description });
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
            connectorId: ConnectorId.autoontology,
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
            connectorId: ConnectorId.dataarts,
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

    if (draft.connectorId === ConnectorId.semantica) {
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
            connectorId: ConnectorId.semantica,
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
      return;
    }

    if (draft.connectorId === ConnectorId["llm-prompt"]) {
      const baseUrl = draft.llmPrompt.urlApiKey.baseUrl.trim();
      const apiKey = draft.llmPrompt.urlApiKey.apiKey.trim();
      const model = draft.llmPrompt.model.trim();
      const tempNum = Number(draft.llmPrompt.temperature.trim() || "0.1");
      const timeoutNum = Number(
        draft.llmPrompt.timeoutSeconds.trim() || "240",
      );

      if (!isValidHttpUrl(baseUrl)) {
        setFormError(t("platforms.baseUrlInvalid"));
        return;
      }
      if (!model) {
        setFormError(t("platforms.llmModelRequired"));
        return;
      }
      if (!Number.isFinite(tempNum) || tempNum < 0 || tempNum > 2) {
        setFormError(t("platforms.llmTemperatureInvalid"));
        return;
      }
      if (
        !Number.isInteger(timeoutNum) ||
        timeoutNum < 5 ||
        timeoutNum > 600
      ) {
        setFormError(t("platforms.timeoutSecondsInvalid"));
        return;
      }

      setSaving(true);
      setFormError(null);
      try {
        if (draft.id) {
          await updatePlatform(draft.id, {
            name,
            description,
            connectorId: ConnectorId["llm-prompt"],
            llmPromptConfig: {
              provider: draft.llmPrompt.provider,
              baseUrl,
              model,
              apiKey: draft.llmPrompt.urlApiKey.clearApiKey
                ? undefined
                : apiKey || undefined,
              clearApiKey: draft.llmPrompt.urlApiKey.clearApiKey || undefined,
              temperature: tempNum,
              timeoutSeconds: timeoutNum,
              systemPrompt: draft.llmPrompt.systemPrompt,
            },
          });
        } else {
          await createPlatform({
            name,
            description,
            connectorId: ConnectorId["llm-prompt"],
            llmPromptConfig: {
              provider: draft.llmPrompt.provider,
              baseUrl,
              model,
              apiKey: apiKey || undefined,
              temperature: tempNum,
              timeoutSeconds: timeoutNum,
              systemPrompt: draft.llmPrompt.systemPrompt || undefined,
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
  };

  const handleTestSaved = async (platform: Platform) => {
    if (!platform.id) {
      return;
    }
    setTestingPlatformId(platform.id);
    setError(null);
    try {
      const res = await testPlatformConnection(platform.id);
      setCardTestMap((prev) => ({ ...prev, [platform.id!]: res }));
    } catch (err) {
      setError(extractErrorMessage(err, t("platforms.testConnectionError")));
    } finally {
      setTestingPlatformId(null);
    }
  };

  const handleClone = async (platform: Platform) => {
    if (!platform.id) {
      return;
    }
    setError(null);
    try {
      await clonePlatform(platform.id, {});
      await loadData();
    } catch (err) {
      setError(extractErrorMessage(err, t("platforms.saveError")));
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
            const subtitle = [connectorTitle, primaryAddress]
              .filter(Boolean)
              .join(" · ");
            const testInfo = platform.id ? cardTestMap[platform.id] : undefined;

            return (
              <li className="platform-card" key={platform.id}>
                <div className="platform-card-header">
                  <div className="platform-card-identity">
                    <span className="platform-card-icon">
                      <Server aria-hidden="true" size={15} />
                    </span>
                    <div className="platform-card-titles">
                      <span
                        className="platform-card-name"
                        title={platform.name}
                      >
                        {platform.name}
                      </span>
                      {subtitle && (
                        <span
                          className="platform-card-subtitle"
                          title={subtitle}
                        >
                          {subtitle}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="platform-card-actions">
                    {platform.connectorId && (
                      <button
                        aria-label={t("platforms.testConnectionAction")}
                        className="platforms-icon-btn"
                        disabled={testingPlatformId === platform.id}
                        onClick={() => void handleTestSaved(platform)}
                        title={t("platforms.testConnectionAction")}
                        type="button"
                      >
                        <Activity aria-hidden="true" size={14} />
                      </button>
                    )}
                    <button
                      aria-label={t("platforms.cloneAction")}
                      className="platforms-icon-btn"
                      onClick={() => void handleClone(platform)}
                      title={t("platforms.cloneAction")}
                      type="button"
                    >
                      <Copy aria-hidden="true" size={14} />
                    </button>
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

                {testInfo && (
                  <div
                    className={
                      testInfo.ok
                        ? "platforms-probe-status"
                        : "platforms-probe-status is-error"
                    }
                  >
                    {testInfo.message}
                  </div>
                )}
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
                disabled={saving || probing}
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

              <div className="platforms-connector-group">
                <div className="platforms-field">
                  <label
                    className="platforms-label"
                    htmlFor="platform-connector-select"
                  >
                    {t("platforms.connectorLabel")}
                  </label>
                  <Select
                    disabled={saving}
                    id="platform-connector-select"
                    onChange={(nextConnectorId) => {
                      setFormError(null);
                      setProbeResult(null);
                      setDraft({ ...draft, connectorId: nextConnectorId });
                    }}
                    options={connectorOptions}
                    value={draft.connectorId}
                  />
                </div>

                {draft.connectorId !== "" && (
                  <div className="platforms-connector-params">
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

                        <div className="platforms-field-row">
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
                              placeholder={t(
                                "platforms.workspaceIdPlaceholder",
                              )}
                              required
                              value={draft.dataArts.workspaceId}
                            />
                          </label>
                        </div>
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

                    {draft.connectorId === ConnectorId["llm-prompt"] && (
                      <>
                        <div className="platforms-field">
                          <label
                            className="platforms-label"
                            htmlFor="platform-llm-provider-select"
                          >
                            {t("platforms.llmProviderLabel")}
                          </label>
                          <Select
                            disabled={saving}
                            id="platform-llm-provider-select"
                            onChange={(provider) =>
                              setDraft({
                                ...draft,
                                llmPrompt: { ...draft.llmPrompt, provider },
                              })
                            }
                            options={LLM_PROVIDER_OPTIONS}
                            value={draft.llmPrompt.provider}
                          />
                        </div>

                        <UrlApiKeyConfigFields
                          baseUrlPlaceholder="https://ark.cn-beijing.volces.com/api/v3"
                          disabled={saving}
                          idPrefix="llm-prompt"
                          onChange={(urlApiKey) =>
                            setDraft({
                              ...draft,
                              llmPrompt: { ...draft.llmPrompt, urlApiKey },
                            })
                          }
                          value={draft.llmPrompt.urlApiKey}
                        />

                        <label className="platforms-field">
                          <span className="platforms-label">
                            {t("platforms.llmModelLabel")}
                          </span>
                          <input
                            autoComplete="off"
                            className="platforms-input"
                            disabled={saving}
                            maxLength={128}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                llmPrompt: {
                                  ...draft.llmPrompt,
                                  model: event.target.value,
                                },
                              })
                            }
                            placeholder={t("platforms.llmModelPlaceholder")}
                            required
                            value={draft.llmPrompt.model}
                          />
                        </label>

                        <div className="platforms-field-row">
                          <label className="platforms-field">
                            <span className="platforms-label">
                              {t("platforms.llmTemperatureLabel")}
                            </span>
                            <input
                              className="platforms-input"
                              disabled={saving}
                              max={2}
                              min={0}
                              onChange={(event) =>
                                setDraft({
                                  ...draft,
                                  llmPrompt: {
                                    ...draft.llmPrompt,
                                    temperature: event.target.value,
                                  },
                                })
                              }
                              step="0.1"
                              type="number"
                              value={draft.llmPrompt.temperature}
                            />
                          </label>

                          <label className="platforms-field">
                            <span className="platforms-label">
                              {t("platforms.timeoutSecondsLabel")}
                            </span>
                            <input
                              className="platforms-input"
                              disabled={saving}
                              max={600}
                              min={5}
                              onChange={(event) =>
                                setDraft({
                                  ...draft,
                                  llmPrompt: {
                                    ...draft.llmPrompt,
                                    timeoutSeconds: event.target.value,
                                  },
                                })
                              }
                              step="1"
                              type="number"
                              value={draft.llmPrompt.timeoutSeconds}
                            />
                          </label>
                        </div>

                        <label className="platforms-field">
                          <span className="platforms-label">
                            {t("platforms.llmSystemPromptLabel")}
                          </span>
                          <textarea
                            className="platforms-textarea"
                            disabled={saving}
                            maxLength={16384}
                            onChange={(event) =>
                              setDraft({
                                ...draft,
                                llmPrompt: {
                                  ...draft.llmPrompt,
                                  systemPrompt: event.target.value,
                                },
                              })
                            }
                            placeholder={t(
                              "platforms.llmSystemPromptPlaceholder",
                            )}
                            rows={4}
                            value={draft.llmPrompt.systemPrompt}
                          />
                        </label>
                      </>
                    )}
                  </div>
                )}
              </div>

              {probeResult && (
                <div
                  className={
                    probeResult.ok
                      ? "platforms-probe-status"
                      : "platforms-probe-status is-error"
                  }
                >
                  {probeResult.message}
                </div>
              )}

              <div className="platforms-modal-actions">
                {draft.connectorId !== "" && (
                  <button
                    className="platforms-btn platforms-btn-secondary"
                    disabled={saving || probing}
                    onClick={() => void handleProbeDraft()}
                    type="button"
                  >
                    <Activity aria-hidden="true" size={14} />
                    <span>
                      {probing
                        ? t("platforms.testingConnection")
                        : t("platforms.testConnectionAction")}
                    </span>
                  </button>
                )}
                <button
                  className="platforms-btn platforms-btn-secondary"
                  disabled={saving || probing}
                  onClick={closeModal}
                  type="button"
                >
                  {t("platforms.cancel")}
                </button>
                <button
                  className="platforms-btn platforms-btn-primary"
                  disabled={saving || probing}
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
