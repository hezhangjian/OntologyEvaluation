import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import {
  ApiError,
  getLlmSettings,
  listLlmModels,
  updateLlmSettings,
} from "@ontology-evaluation/api/client";
import {
  LlmProvider,
  type LlmModel,
  type LlmSettings,
} from "@ontology-evaluation/api/types";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  RotateCcw,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { Combobox, type ComboboxOption } from "@/components/combobox/Combobox";
import "./LlmSettingsPanel.css";

interface LlmFormState {
  apiKey: string;
  baseUrl: string;
  clearApiKey: boolean;
  model: string;
  provider: LlmProvider;
  temperature: string;
  timeoutSeconds: string;
}

const PROVIDER_ORDER: readonly LlmProvider[] = [
  LlmProvider["openai-compatible"],
  LlmProvider.openai,
  LlmProvider.anthropic,
  LlmProvider.gemini,
];

const PROVIDER_PLACEHOLDERS: Record<
  LlmProvider,
  { baseUrl: string; model: string }
> = {
  "openai-compatible": {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1",
  },
  openai: {
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1",
  },
  anthropic: {
    baseUrl: "https://api.anthropic.com",
    model: "claude-sonnet-4-5",
  },
  gemini: {
    baseUrl: "https://generativelanguage.googleapis.com",
    model: "gemini-2.5-pro",
  },
};

function toFormState(settings: LlmSettings): LlmFormState {
  return {
    provider: settings.provider ?? LlmProvider["openai-compatible"],
    baseUrl: settings.baseUrl ?? "",
    model: settings.model ?? "",
    apiKey: "",
    clearApiKey: false,
    temperature: String(settings.temperature ?? 0.2),
    timeoutSeconds: String(settings.timeoutSeconds ?? 120),
  };
}

function isValidHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function isLocalhostUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      parsed.hostname === "localhost" ||
      parsed.hostname === "127.0.0.1" ||
      parsed.hostname === "::1"
    );
  } catch {
    return false;
  }
}

function isSameHttpOrigin(urlA: string, urlB: string): boolean {
  try {
    const parsedA = new URL(urlA);
    const parsedB = new URL(urlB);
    return (
      (parsedA.protocol === "http:" || parsedA.protocol === "https:") &&
      parsedA.origin === parsedB.origin
    );
  } catch {
    return false;
  }
}

function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

type ModelsStatus =
  | { type: "idle" }
  | { count: number; type: "loaded" }
  | { type: "empty" }
  | { apiMessage?: string; type: "error" };

const AUTO_FETCH_DEBOUNCE_MS = 600;

function isFormDirty(form: LlmFormState, initial: LlmFormState): boolean {
  return (
    form.provider !== initial.provider ||
    form.baseUrl !== initial.baseUrl ||
    form.model !== initial.model ||
    form.apiKey !== initial.apiKey ||
    form.clearApiKey !== initial.clearApiKey ||
    form.temperature !== initial.temperature ||
    form.timeoutSeconds !== initial.timeoutSeconds
  );
}

function extractApiErrorMessage(error: unknown, fallback: string): string {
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

export function LlmSettingsPanel() {
  const { t } = useTranslation();
  const [savedSettings, setSavedSettings] = useState<LlmSettings | null>(null);
  const [form, setForm] = useState<LlmFormState | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showApiKey, setShowApiKey] = useState(false);
  const [availableModels, setAvailableModels] = useState<LlmModel[]>([]);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [modelsStatus, setModelsStatus] = useState<ModelsStatus>({
    type: "idle",
  });
  const fetchControllerRef = useRef<AbortController | null>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    type: "error" | "success";
  } | null>(null);

  const loadSettings = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setFeedback(null);

    try {
      const data = await getLlmSettings();
      setSavedSettings(data);
      setForm(toFormState(data));
    } catch (error) {
      setLoadError(
        extractApiErrorMessage(error, t("settings.llm.loadError")),
      );
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const fetchAvailableModels = useCallback(
    async (params: {
      apiKey: string;
      baseUrl: string;
      provider: LlmProvider;
      useStoredApiKey: boolean;
    }) => {
      fetchControllerRef.current?.abort();
      const controller = new AbortController();
      fetchControllerRef.current = controller;

      setModelsLoading(true);
      setModelsStatus({ type: "idle" });

      try {
        const result = await listLlmModels(
          {
            provider: params.provider,
            baseUrl: params.baseUrl,
            apiKey: params.apiKey || undefined,
            useStoredApiKey: params.useStoredApiKey,
          },
          { signal: controller.signal },
        );

        if (controller.signal.aborted) {
          return;
        }

        const items = result.items ?? [];
        setAvailableModels(items);
        setModelsStatus(
          items.length > 0
            ? { type: "loaded", count: items.length }
            : { type: "empty" },
        );
      } catch (error) {
        if (controller.signal.aborted || isAbortError(error)) {
          return;
        }
        const apiMessage = extractApiErrorMessage(error, "");
        setAvailableModels([]);
        setModelsStatus({
          type: "error",
          apiMessage: apiMessage || undefined,
        });
      } finally {
        if (!controller.signal.aborted) {
          setModelsLoading(false);
        }
      }
    },
    [],
  );

  const formProvider = form?.provider;
  const formBaseUrl = form?.baseUrl ?? "";
  const formApiKey = form?.apiKey ?? "";
  const formClearApiKey = form?.clearApiKey ?? false;
  const hasSavedApiKey = Boolean(savedSettings?.apiKeyConfigured);
  const savedBaseUrl = savedSettings?.baseUrl ?? "";

  useEffect(() => {
    if (!formProvider) {
      return;
    }

    const trimmedBaseUrl = formBaseUrl.trim();
    const trimmedApiKey = formApiKey.trim();
    const canReuseSavedKey =
      hasSavedApiKey &&
      !formClearApiKey &&
      isSameHttpOrigin(trimmedBaseUrl, savedBaseUrl);
    const hasCredential = trimmedApiKey.length > 0 || canReuseSavedKey;
    const allowKeylessAutoFetch =
      formProvider === LlmProvider["openai-compatible"] &&
      isLocalhostUrl(trimmedBaseUrl);

    if (
      !trimmedBaseUrl ||
      !isValidHttpUrl(trimmedBaseUrl) ||
      (!hasCredential && !allowKeylessAutoFetch)
    ) {
      fetchControllerRef.current?.abort();
      setModelsLoading(false);
      setAvailableModels([]);
      setModelsStatus({ type: "idle" });
      return;
    }

    const timer = window.setTimeout(() => {
      void fetchAvailableModels({
        provider: formProvider,
        baseUrl: trimmedBaseUrl,
        apiKey: formClearApiKey ? "" : trimmedApiKey,
        useStoredApiKey: canReuseSavedKey,
      });
    }, AUTO_FETCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [
    fetchAvailableModels,
    formApiKey,
    formBaseUrl,
    formClearApiKey,
    formProvider,
    hasSavedApiKey,
    savedBaseUrl,
  ]);

  useEffect(() => {
    return () => {
      fetchControllerRef.current?.abort();
    };
  }, []);

  const modelOptions = useMemo<ComboboxOption[]>(
    () =>
      availableModels
        .filter((item): item is LlmModel & { id: string } => Boolean(item.id))
        .map((item) => ({
          value: item.id,
          description: item.displayName,
        })),
    [availableModels],
  );

  if (loading) {
    return (
      <section className="llm-panel">
        <div className="llm-panel-state">{t("settings.llm.loading")}</div>
      </section>
    );
  }

  if (loadError || !form || !savedSettings) {
    return (
      <section className="llm-panel">
        <div className="llm-panel-error-state" role="alert">
          <AlertCircle aria-hidden="true" size={16} />
          <span>{loadError ?? t("settings.llm.loadError")}</span>
          <button
            className="llm-btn llm-btn-secondary"
            onClick={() => void loadSettings()}
            type="button"
          >
            {t("settings.llm.retry")}
          </button>
        </div>
      </section>
    );
  }

  const initialForm = toFormState(savedSettings);
  const dirty = isFormDirty(form, initialForm);
  const placeholders = PROVIDER_PLACEHOLDERS[form.provider];

  const updateField = <K extends keyof LlmFormState>(
    key: K,
    value: LlmFormState[K],
  ) => {
    setFeedback(null);
    setForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  };

  const handleReset = () => {
    setForm(toFormState(savedSettings));
    setShowApiKey(false);
    setFeedback(null);
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);

    const baseUrl = form.baseUrl.trim();
    const model = form.model.trim();
    const apiKey = form.apiKey.trim();

    if (!baseUrl || !isValidHttpUrl(baseUrl)) {
      setFeedback({
        message: t("settings.llm.baseUrlRequired"),
        type: "error",
      });
      return;
    }

    if (!model) {
      setFeedback({
        message: t("settings.llm.modelRequired"),
        type: "error",
      });
      return;
    }

    const temperature = Number(form.temperature);
    if (!Number.isFinite(temperature) || temperature < 0 || temperature > 2) {
      setFeedback({
        message: t("settings.llm.temperatureInvalid"),
        type: "error",
      });
      return;
    }

    const timeoutSeconds = Number(form.timeoutSeconds);
    if (
      !Number.isInteger(timeoutSeconds) ||
      timeoutSeconds < 1 ||
      timeoutSeconds > 600
    ) {
      setFeedback({
        message: t("settings.llm.timeoutInvalid"),
        type: "error",
      });
      return;
    }

    setSaving(true);
    try {
      const updated = await updateLlmSettings({
        provider: form.provider,
        baseUrl,
        model,
        apiKey: form.clearApiKey ? undefined : apiKey || undefined,
        clearApiKey: form.clearApiKey || undefined,
        temperature,
        timeoutSeconds,
      });

      setSavedSettings(updated);
      setForm(toFormState(updated));
      setShowApiKey(false);
      setFeedback({
        message: t("settings.llm.saveSuccess"),
        type: "success",
      });
    } catch (error) {
      setFeedback({
        message: extractApiErrorMessage(error, t("settings.llm.saveError")),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="llm-panel">
      <header className="llm-panel-header">
        <h1 className="llm-panel-title">{t("settings.llm.title")}</h1>
        <p className="llm-panel-description">
          {t("settings.llm.description")}
        </p>
      </header>

      <form className="llm-form" noValidate onSubmit={(e) => void handleSubmit(e)}>
        <div className="llm-form-grid">
          <div className="llm-field">
            <label className="llm-label" htmlFor="llm-provider">
              {t("settings.llm.providerLabel")}
            </label>
            <select
              className="llm-input"
              id="llm-provider"
              onChange={(event) =>
                updateField("provider", event.target.value as LlmProvider)
              }
              value={form.provider}
            >
              {PROVIDER_ORDER.map((provider) => (
                <option key={provider} value={provider}>
                  {t(`settings.llm.providers.${provider}`)}
                </option>
              ))}
            </select>
          </div>

          <div className="llm-field">
            <label className="llm-label" htmlFor="llm-base-url">
              {t("settings.llm.baseUrlLabel")}
            </label>
            <input
              autoComplete="off"
              className="llm-input"
              id="llm-base-url"
              maxLength={512}
              onChange={(event) => updateField("baseUrl", event.target.value)}
              placeholder={placeholders.baseUrl}
              required
              type="url"
              value={form.baseUrl}
            />
          </div>
        </div>

        <div className="llm-field">
          <div className="llm-label-row">
            <label className="llm-label" htmlFor="llm-api-key">
              {t("settings.llm.apiKeyLabel")}
            </label>
            {savedSettings.apiKeyConfigured && (
              <div className="llm-key-meta">
                {!form.clearApiKey && (
                  <span className="llm-key-badge">
                    <KeyRound aria-hidden="true" size={12} />
                    <span>
                      {t("settings.llm.apiKeyConfigured")}
                      {savedSettings.apiKeyMasked
                        ? ` · ${savedSettings.apiKeyMasked}`
                        : ""}
                    </span>
                  </span>
                )}
                <button
                  className="llm-inline-action"
                  onClick={() => {
                    const nextClear = !form.clearApiKey;
                    setFeedback(null);
                    setForm((prev) =>
                      prev
                        ? {
                            ...prev,
                            clearApiKey: nextClear,
                            apiKey: nextClear ? "" : prev.apiKey,
                          }
                        : prev,
                    );
                  }}
                  type="button"
                >
                  {form.clearApiKey
                    ? t("settings.llm.undoClearApiKey")
                    : t("settings.llm.clearApiKey")}
                </button>
              </div>
            )}
          </div>

          <div className="llm-secret-wrapper">
            <input
              autoComplete="new-password"
              className="llm-input llm-secret-input"
              disabled={form.clearApiKey}
              id="llm-api-key"
              maxLength={512}
              onChange={(event) => updateField("apiKey", event.target.value)}
              placeholder={
                savedSettings.apiKeyConfigured && !form.clearApiKey
                  ? t("settings.llm.apiKeyKeepPlaceholder")
                  : t("settings.llm.apiKeyPlaceholder")
              }
              type={showApiKey ? "text" : "password"}
              value={form.apiKey}
            />
            <button
              aria-label={
                showApiKey
                  ? t("settings.llm.hideApiKey")
                  : t("settings.llm.showApiKey")
              }
              className="llm-secret-toggle"
              disabled={form.clearApiKey}
              onClick={() => setShowApiKey((prev) => !prev)}
              title={
                showApiKey
                  ? t("settings.llm.hideApiKey")
                  : t("settings.llm.showApiKey")
              }
              type="button"
            >
              {showApiKey ? (
                <EyeOff aria-hidden="true" size={15} />
              ) : (
                <Eye aria-hidden="true" size={15} />
              )}
            </button>
          </div>
          {form.clearApiKey && (
            <p className="llm-field-hint">
              {t("settings.llm.apiKeyClearedHint")}
            </p>
          )}
        </div>

        <div className="llm-field">
          <div className="llm-label-row">
            <label className="llm-label" htmlFor="llm-model">
              {t("settings.llm.modelLabel")}
            </label>
            <button
              className="llm-fetch-models-btn"
              disabled={
                modelsLoading || !isValidHttpUrl(form.baseUrl.trim())
              }
              onClick={() => {
                const trimmedBaseUrl = form.baseUrl.trim();
                if (!isValidHttpUrl(trimmedBaseUrl)) {
                  return;
                }
                const canReuseSavedKey =
                  Boolean(savedSettings.apiKeyConfigured) &&
                  !form.clearApiKey &&
                  isSameHttpOrigin(trimmedBaseUrl, savedSettings.baseUrl ?? "");
                void fetchAvailableModels({
                  provider: form.provider,
                  baseUrl: trimmedBaseUrl,
                  apiKey: form.clearApiKey ? "" : form.apiKey.trim(),
                  useStoredApiKey: canReuseSavedKey,
                });
              }}
              type="button"
            >
              <RefreshCw
                aria-hidden="true"
                className={modelsLoading ? "llm-spin" : undefined}
                size={12}
              />
              <span>
                {modelsLoading
                  ? t("settings.llm.fetchingModels")
                  : t("settings.llm.fetchModels")}
              </span>
            </button>
          </div>
          <Combobox
            id="llm-model"
            maxLength={128}
            noMatchLabel={t("settings.llm.modelsNoMatch")}
            onChange={(value) => updateField("model", value)}
            options={modelOptions}
            placeholder={placeholders.model}
            required
            toggleLabel={t("settings.llm.toggleModelsDropdown")}
            value={form.model}
          />
          {modelsStatus.type === "loaded" && (
            <p className="llm-field-hint">
              {t("settings.llm.modelsLoaded", { count: modelsStatus.count })}
            </p>
          )}
          {modelsStatus.type === "empty" && (
            <p className="llm-field-hint">{t("settings.llm.modelsEmpty")}</p>
          )}
          {modelsStatus.type === "error" && (
            <p className="llm-field-hint is-error" role="status">
              {modelsStatus.apiMessage ?? t("settings.llm.modelsFetchError")}
            </p>
          )}
        </div>

        <div className="llm-section-divider" />

        <div className="llm-params-section">
          <h2 className="llm-section-heading">
            {t("settings.llm.parametersTitle")}
          </h2>

          <div className="llm-params-grid">
            <div className="llm-field">
              <label className="llm-label" htmlFor="llm-temperature">
                {t("settings.llm.temperatureLabel")}
              </label>
              <input
                className="llm-input"
                id="llm-temperature"
                max={2}
                min={0}
                onChange={(event) =>
                  updateField("temperature", event.target.value)
                }
                step={0.1}
                type="number"
                value={form.temperature}
              />
            </div>

            <div className="llm-field">
              <label className="llm-label" htmlFor="llm-timeout">
                {t("settings.llm.timeoutLabel")}
              </label>
              <input
                className="llm-input"
                id="llm-timeout"
                max={600}
                min={1}
                onChange={(event) =>
                  updateField("timeoutSeconds", event.target.value)
                }
                step={1}
                type="number"
                value={form.timeoutSeconds}
              />
            </div>
          </div>
        </div>

        <footer className="llm-form-footer">
          <div className="llm-form-status">
            {feedback && (
              <div
                className={
                  feedback.type === "error"
                    ? "llm-feedback is-error"
                    : "llm-feedback is-success"
                }
                role={feedback.type === "error" ? "alert" : "status"}
              >
                {feedback.type === "error" ? (
                  <AlertCircle aria-hidden="true" size={15} />
                ) : (
                  <CheckCircle2 aria-hidden="true" size={15} />
                )}
                <span>{feedback.message}</span>
              </div>
            )}
          </div>

          <div className="llm-form-actions">
            <button
              className="llm-btn llm-btn-secondary"
              disabled={!dirty || saving}
              onClick={handleReset}
              type="button"
            >
              <RotateCcw aria-hidden="true" size={14} />
              <span>{t("settings.llm.reset")}</span>
            </button>
            <button
              className="llm-btn llm-btn-primary"
              disabled={!dirty || saving}
              type="submit"
            >
              {saving ? t("settings.llm.saving") : t("settings.llm.save")}
            </button>
          </div>
        </footer>
      </form>
    </section>
  );
}
