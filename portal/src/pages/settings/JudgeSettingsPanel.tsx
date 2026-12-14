import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  ApiError,
  getJudgeSettings,
  getLlmSettings,
  testJudgeSettings,
  updateJudgeSettings,
} from "@ontology-evaluation/api/client";
import type {
  JudgeSettings,
  JudgeTestResult,
  LlmSettings,
} from "@ontology-evaluation/api/types";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  FlaskConical,
  KeyRound,
  XCircle,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import { JudgeCalibrationSandbox } from "./JudgeCalibrationSandbox";
import "./LlmSettingsPanel.css";
import "./JudgeSettingsPanel.css";

interface JudgeSettingsPanelProps {
  onConfigureLlm?: () => void;
}

function extractError(error: unknown, fallback: string): string {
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

export function JudgeSettingsPanel({
  onConfigureLlm,
}: JudgeSettingsPanelProps) {
  const { t } = useTranslation();

  const [savedJudge, setSavedJudge] = useState<JudgeSettings | null>(null);
  const [llmSettings, setLlmSettings] = useState<LlmSettings | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<JudgeTestResult | null>(null);
  const [feedback, setFeedback] = useState<{
    message: string;
    type: "error" | "success";
  } | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    setFeedback(null);
    try {
      const [judgeData, llmData] = await Promise.all([
        getJudgeSettings(),
        getLlmSettings(),
      ]);
      setSavedJudge(judgeData);
      setLlmSettings(llmData);
      setEnabled(Boolean(judgeData.enabled));
    } catch (err) {
      setLoadError(extractError(err, t("settings.llm.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  if (loading) {
    return (
      <section className="llm-panel">
        <div className="llm-panel-state">{t("settings.llm.loading")}</div>
      </section>
    );
  }

  if (loadError || !savedJudge || !llmSettings) {
    return (
      <section className="llm-panel">
        <div className="llm-panel-error-state" role="alert">
          <AlertCircle aria-hidden="true" size={16} />
          <span>{loadError ?? t("settings.llm.loadError")}</span>
          <button
            className="llm-btn llm-btn-secondary"
            onClick={() => void loadAll()}
            type="button"
          >
            {t("settings.llm.retry")}
          </button>
        </div>
      </section>
    );
  }

  const llmConfigured = Boolean(
    llmSettings.baseUrl?.trim() && llmSettings.model?.trim(),
  );
  const isDirty = enabled !== Boolean(savedJudge.enabled);

  const handleSave = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setFeedback(null);
    setSaving(true);
    try {
      const updated = await updateJudgeSettings({ enabled });
      setSavedJudge(updated);
      setEnabled(Boolean(updated.enabled));
      setFeedback({
        message: t("settings.judge.saveSuccess"),
        type: "success",
      });
    } catch (err) {
      setFeedback({
        message: extractError(err, t("settings.judge.saveError")),
        type: "error",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setFeedback(null);
    setTestResult(null);
    setTesting(true);
    try {
      const res = await testJudgeSettings();
      setTestResult(res);
    } catch (err) {
      setFeedback({
        message: extractError(err, t("settings.judge.testFailed")),
        type: "error",
      });
    } finally {
      setTesting(false);
    }
  };

  const providerKey = llmSettings.provider ?? "openai-compatible";

  return (
    <section className="llm-panel">
      <header className="llm-panel-header">
        <div className="llm-label-row">
          <h1 className="llm-panel-title">{t("settings.judge.title")}</h1>
          <span
            className={
              savedJudge.enabled && llmConfigured
                ? "judge-status-pill is-success"
                : "judge-status-pill"
            }
          >
            {savedJudge.enabled && llmConfigured
              ? t("settings.judge.statusEnabled")
              : t("settings.judge.statusDisabled")}
          </span>
        </div>
        <p className="llm-panel-description">{t("settings.judge.subtitle")}</p>
      </header>

      <form className="llm-form" onSubmit={(e) => void handleSave(e)}>
        <div className="judge-summary-card">
          <div className="judge-summary-meta">
            <div className="judge-summary-title">
              <span>{t("settings.judge.reusedLlmTitle")}</span>
              <span
                className={
                  llmConfigured
                    ? "judge-status-pill is-success"
                    : "judge-status-pill is-warning"
                }
              >
                {llmConfigured
                  ? t("settings.judge.llmReady")
                  : t("settings.judge.llmMissing")}
              </span>
              {llmSettings.apiKeyConfigured && (
                <span className="llm-key-badge">
                  <KeyRound aria-hidden="true" size={12} />
                  <span>{llmSettings.apiKeyMasked}</span>
                </span>
              )}
            </div>
            <div className="judge-summary-detail">
              {llmConfigured
                ? `${t(`settings.llm.providers.${providerKey}`)} · ${llmSettings.model} · ${llmSettings.baseUrl}`
                : t("settings.judge.llmMissingHint")}
            </div>
          </div>
          {onConfigureLlm && (
            <button
              className="llm-btn llm-btn-secondary"
              onClick={onConfigureLlm}
              type="button"
            >
              <span>{t("settings.judge.goToLlm")}</span>
              <ArrowUpRight aria-hidden="true" size={14} />
            </button>
          )}
        </div>

        <label
          className={
            llmConfigured
              ? "judge-toggle-card"
              : "judge-toggle-card is-disabled"
          }
        >
          <div className="judge-toggle-copy">
            <span className="llm-label">
              {t("settings.judge.enableLabel")}
            </span>
            <span className="judge-summary-detail">
              {t("settings.judge.enableDescription")}
            </span>
          </div>
          <input
            checked={enabled}
            className="judge-toggle-input"
            disabled={!llmConfigured}
            onChange={(e) => setEnabled(e.target.checked)}
            type="checkbox"
          />
        </label>

        {feedback && (
          <div className={`llm-feedback is-${feedback.type}`} role="status">
            {feedback.type === "success" ? (
              <CheckCircle2 aria-hidden="true" size={15} />
            ) : (
              <AlertCircle aria-hidden="true" size={15} />
            )}
            <span>{feedback.message}</span>
          </div>
        )}

        <div className="llm-actions">
          <button
            className="llm-btn llm-btn-secondary"
            disabled={!llmConfigured || testing}
            onClick={() => void handleTest()}
            type="button"
          >
            <FlaskConical aria-hidden="true" size={14} />
            <span>
              {testing
                ? t("settings.judge.testing")
                : t("settings.judge.testAction")}
            </span>
          </button>
          <button
            className="llm-btn llm-btn-primary"
            disabled={!isDirty || saving}
            type="submit"
          >
            {saving ? t("settings.llm.saving") : t("settings.llm.save")}
          </button>
        </div>

        {testResult && (
          <div className="judge-test-card">
            <div className="judge-test-header">
              {testResult.ok ? (
                <CheckCircle2 aria-hidden="true" size={15} />
              ) : (
                <XCircle aria-hidden="true" size={15} />
              )}
              <span>{testResult.message}</span>
              {typeof testResult.latencyMs === "number" && (
                <span className="judge-status-pill">
                  {testResult.latencyMs} ms
                </span>
              )}
            </div>
            {testResult.sampleReason && (
              <div className="judge-summary-detail">
                {testResult.sampleStatus} ({testResult.sampleScore}) —{" "}
                {testResult.sampleReason}
              </div>
            )}
          </div>
        )}
      </form>

      <JudgeCalibrationSandbox llmConfigured={llmConfigured} />
    </section>
  );
}
