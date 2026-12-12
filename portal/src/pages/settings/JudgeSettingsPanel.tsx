import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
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
import { Badge, matchBadgeTone } from "@/components/ui/PageUi";
import { extractApiError } from "@/lib/format";
import "./LlmSettingsPanel.css";
import "./JudgeSettingsPanel.css";

interface JudgeSettingsPanelProps {
  onConfigureLlm?: () => void;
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
      setLoadError(extractApiError(err, t("settings.llm.loadError")));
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
        message: extractApiError(err, t("settings.judge.saveError")),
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
        message: extractApiError(err, t("settings.judge.testFailed")),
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
          <Badge tone={savedJudge.enabled && llmConfigured ? "success" : "neutral"}>
            {savedJudge.enabled && llmConfigured
              ? t("settings.judge.statusEnabled")
              : t("settings.judge.statusDisabled")}
          </Badge>
        </div>
        <p className="llm-panel-description">{t("settings.judge.subtitle")}</p>
      </header>

      <form className="llm-form" onSubmit={(e) => void handleSave(e)}>
        <div className="judge-summary-card">
          <div className="judge-summary-meta">
            <div className="judge-summary-title">
              <span>{t("settings.judge.llmSourceLabel")}</span>
              {llmConfigured ? (
                <>
                  <Badge tone="info">
                    {t(`settings.llm.providers.${providerKey}`)}
                  </Badge>
                  {llmSettings.apiKeyConfigured && (
                    <span className="llm-key-badge">
                      <KeyRound aria-hidden="true" size={12} />
                      <span>
                        {llmSettings.apiKeyMasked ||
                          t("settings.llm.apiKeyConfigured")}
                      </span>
                    </span>
                  )}
                </>
              ) : (
                <Badge tone="warning">
                  {t("settings.judge.llmUnconfiguredBadge")}
                </Badge>
              )}
            </div>
            <div className="judge-summary-detail">
              {llmConfigured
                ? `${llmSettings.model} · ${llmSettings.baseUrl}`
                : t("settings.judge.llmUnconfiguredHint")}
            </div>
          </div>

          {onConfigureLlm && (
            <button
              className="llm-btn llm-btn-secondary"
              onClick={onConfigureLlm}
              type="button"
            >
              <span>{t("settings.judge.configureLlmBtn")}</span>
              <ArrowUpRight aria-hidden="true" size={14} />
            </button>
          )}
        </div>

        <label
          className={
            !llmConfigured && !enabled
              ? "judge-toggle-card is-disabled"
              : "judge-toggle-card"
          }
        >
          <div className="judge-toggle-copy">
            <span className="llm-label">{t("settings.judge.enableLabel")}</span>
            <p className="llm-field-hint">{t("settings.judge.enableHint")}</p>
          </div>
          <input
            checked={enabled}
            className="judge-toggle-input"
            disabled={!llmConfigured && !enabled}
            onChange={(e) => {
              setFeedback(null);
              setEnabled(e.target.checked);
            }}
            type="checkbox"
          />
        </label>

        {testResult && (
          <div className="judge-test-card">
            <div className="judge-test-header">
              {testResult.ok ? (
                <CheckCircle2 color="#16a34a" size={15} />
              ) : (
                <XCircle color="#dc2626" size={15} />
              )}
              <span>
                {testResult.ok
                  ? t("settings.judge.testSuccess")
                  : t("settings.judge.testFailed")}
              </span>
              {testResult.latencyMs !== undefined && (
                <Badge tone="neutral">{testResult.latencyMs} ms</Badge>
              )}
              {testResult.model && (
                <Badge tone="info">{testResult.model}</Badge>
              )}
              {testResult.sampleStatus && (
                <Badge tone={matchBadgeTone(testResult.sampleStatus)}>
                  {t(`match.${testResult.sampleStatus}`)} (
                  {testResult.sampleScore})
                </Badge>
              )}
            </div>
            <div className="llm-field-hint">
              {testResult.sampleReason || testResult.message}
            </div>
          </div>
        )}

        <footer className="llm-form-footer">
          <div className="llm-form-status" role="status">
            {feedback && (
              <span
                className={
                  feedback.type === "success"
                    ? "llm-feedback is-success"
                    : "llm-feedback is-error"
                }
              >
                {feedback.type === "success" ? (
                  <CheckCircle2 aria-hidden="true" size={15} />
                ) : (
                  <AlertCircle aria-hidden="true" size={15} />
                )}
                <span>{feedback.message}</span>
              </span>
            )}
          </div>

          <div className="llm-form-actions">
            <button
              className="llm-btn llm-btn-secondary"
              disabled={!llmConfigured || testing || saving}
              onClick={() => void handleTest()}
              type="button"
            >
              <FlaskConical aria-hidden="true" size={14} />
              <span>
                {testing
                  ? t("settings.judge.testing")
                  : t("settings.judge.testBtn")}
              </span>
            </button>
            <button
              className="llm-btn llm-btn-primary"
              disabled={!isDirty || saving}
              type="submit"
            >
              {saving ? t("settings.judge.saving") : t("settings.llm.save")}
            </button>
          </div>
        </footer>
      </form>
    </section>
  );
}
