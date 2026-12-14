import { useState, type FormEvent } from "react";
import { ApiError, calibrateJudge } from "@ontology-evaluation/api/client";
import type {
  AnswerMatchStatus,
  CalibrateJudgeResult,
} from "@ontology-evaluation/api/types";
import { FlaskConical } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RUBRIC_PRESETS } from "@/lib/rubric-presets";

function statusToneClass(status?: AnswerMatchStatus | null): string {
  if (status === "correct") {
    return "judge-status-pill is-success";
  }
  if (status === "partial") {
    return "judge-status-pill is-warning";
  }
  return "judge-status-pill is-danger";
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

export function JudgeCalibrationSandbox({
  llmConfigured,
}: {
  llmConfigured: boolean;
}) {
  const { t } = useTranslation();
  const [question, setQuestion] = useState(
    "What is the total non-refunded revenue for VIP orders?",
  );
  const [answer, setAnswer] = useState("$128,500");
  const [beforeAnswer, setBeforeAnswer] = useState(
    "Around $140,000 including refunded orders.",
  );
  const [afterAnswer, setAfterAnswer] = useState(
    "Total net revenue across VIP orders excluding refunds is 128500 USD.",
  );
  const [rubric, setRubric] = useState(RUBRIC_PRESETS[0]?.rubric ?? "");
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<CalibrateJudgeResult | null>(null);

  const handleRun = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!question.trim() || !answer.trim() || !afterAnswer.trim()) {
      return;
    }
    setRunning(true);
    setError(null);
    try {
      const res = await calibrateJudge({
        question: question.trim(),
        answer: answer.trim(),
        beforeAnswer: beforeAnswer.trim(),
        afterAnswer: afterAnswer.trim(),
        gradingRubric: rubric.trim() || undefined,
      });
      setResult(res);
    } catch (err) {
      setError(extractError(err, t("settings.judge.calibrationFailed")));
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="judge-calibration-section">
      <div>
        <h2 className="llm-section-title">
          {t("settings.judge.calibrationTitle")}
        </h2>
        <p className="llm-panel-description">
          {t("settings.judge.calibrationSubtitle")}
        </p>
      </div>

      <form className="llm-form" onSubmit={(e) => void handleRun(e)}>
        <label className="llm-field">
          <span className="llm-label">
            {t("settings.judge.calibrationQuestion")}
          </span>
          <input
            className="llm-input"
            onChange={(e) => setQuestion(e.target.value)}
            required
            value={question}
          />
        </label>

        <div className="llm-grid-two">
          <label className="llm-field">
            <span className="llm-label">
              {t("settings.judge.calibrationAnswer")}
            </span>
            <input
              className="llm-input"
              onChange={(e) => setAnswer(e.target.value)}
              required
              value={answer}
            />
          </label>
          <label className="llm-field">
            <span className="llm-label">
              {t("settings.judge.calibrationBefore")}
            </span>
            <input
              className="llm-input"
              onChange={(e) => setBeforeAnswer(e.target.value)}
              value={beforeAnswer}
            />
          </label>
        </div>

        <label className="llm-field">
          <span className="llm-label">
            {t("settings.judge.calibrationAfter")}
          </span>
          <input
            className="llm-input"
            onChange={(e) => setAfterAnswer(e.target.value)}
            required
            value={afterAnswer}
          />
        </label>

        <div className="llm-field">
          <span className="llm-label">
            {t("settings.judge.calibrationRubric")}
          </span>
          <div className="judge-preset-row">
            {RUBRIC_PRESETS.map((preset) => (
              <button
                className="llm-btn llm-btn-secondary"
                key={preset.id}
                onClick={() => setRubric(preset.rubric)}
                type="button"
              >
                {t(preset.labelKey)}
              </button>
            ))}
          </div>
          <input
            className="llm-input"
            onChange={(e) => setRubric(e.target.value)}
            placeholder={t("settings.judge.calibrationRubricPlaceholder")}
            value={rubric}
          />
        </div>

        {error && (
          <div className="llm-feedback is-error" role="alert">
            <span>{error}</span>
          </div>
        )}

        <div className="llm-actions">
          <button
            className="llm-btn llm-btn-secondary"
            disabled={running}
            type="submit"
          >
            <FlaskConical aria-hidden="true" size={14} />
            <span>
              {running
                ? t("settings.judge.calibrating")
                : t("settings.judge.runCalibration")}
            </span>
          </button>
        </div>
      </form>

      {result && (
        <div className="judge-compare-grid">
          <div className="judge-result-card">
            <span className="llm-label">
              {t("settings.judge.textGraderCol")}
            </span>
            <div className="judge-result-row">
              <span>{t("settings.judge.beforeStage")}:</span>
              <span className={statusToneClass(result.textBeforeStatus)}>
                {t(`match.${result.textBeforeStatus ?? "wrong"}`)} (
                {result.textBeforeScore ?? 0})
              </span>
            </div>
            <div className="judge-result-row">
              <span>{t("settings.judge.afterStage")}:</span>
              <span className={statusToneClass(result.textAfterStatus)}>
                {t(`match.${result.textAfterStatus ?? "wrong"}`)} (
                {result.textAfterScore ?? 0})
              </span>
            </div>
          </div>

          <div className="judge-result-card">
            <div className="judge-result-row">
              <span className="llm-label">
                {t("settings.judge.llmJudgeCol")}
              </span>
              {result.agreementOnAfter !== null &&
                result.agreementOnAfter !== undefined && (
                  <span
                    className={
                      result.agreementOnAfter
                        ? "judge-status-pill is-success"
                        : "judge-status-pill is-warning"
                    }
                  >
                    {result.agreementOnAfter
                      ? t("settings.judge.agree")
                      : t("settings.judge.diverge")}
                  </span>
                )}
            </div>
            {!llmConfigured || !result.llmConfigured ? (
              <p className="judge-summary-detail">
                {t("settings.judge.calibrationNoLlm")}
              </p>
            ) : result.llmError ? (
              <p className="judge-summary-detail">{result.llmError}</p>
            ) : (
              <>
                <div className="judge-result-row">
                  <span>{t("settings.judge.beforeStage")}:</span>
                  <span className={statusToneClass(result.llmBeforeStatus)}>
                    {t(`match.${result.llmBeforeStatus ?? "wrong"}`)} (
                    {result.llmBeforeScore ?? 0})
                  </span>
                </div>
                <div className="judge-result-row">
                  <span>{t("settings.judge.afterStage")}:</span>
                  <span className={statusToneClass(result.llmAfterStatus)}>
                    {t(`match.${result.llmAfterStatus ?? "wrong"}`)} (
                    {result.llmAfterScore ?? 0})
                  </span>
                </div>
                {result.llmAfterReason && (
                  <p className="judge-summary-detail">
                    {result.llmAfterReason}
                  </p>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
