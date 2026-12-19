import { useEffect, useState, type FormEvent } from "react";
import type {
  AnswerMatchStatus,
  ReportItemComparison,
  UpdateReportItemReviewReq,
} from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/ui/PageUi";

function defaultScore(status: AnswerMatchStatus): number {
  if (status === "correct") return 1;
  if (status === "partial") return 0.5;
  return 0;
}

export function ReportReviewModal({
  item,
  saving = false,
  onClose,
  onSave,
}: {
  item: ReportItemComparison | null;
  saving?: boolean;
  onClose: () => void;
  onSave: (payload: UpdateReportItemReviewReq) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [beforeStatus, setBeforeStatus] = useState<AnswerMatchStatus>("wrong");
  const [beforeScore, setBeforeScore] = useState("0");
  const [afterStatus, setAfterStatus] = useState<AnswerMatchStatus>("wrong");
  const [afterScore, setAfterScore] = useState("0");
  const [reviewNote, setReviewNote] = useState("");

  useEffect(() => {
    if (!item) return;
    const bSt = item.beforeStatus ?? "wrong";
    const aSt = item.afterStatus ?? "wrong";
    setBeforeStatus(bSt);
    setBeforeScore(String(item.beforeScore ?? defaultScore(bSt)));
    setAfterStatus(aSt);
    setAfterScore(String(item.afterScore ?? defaultScore(aSt)));
    setReviewNote(item.reviewNote ?? "");
  }, [item]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const bScoreNum = Number(beforeScore);
    const aScoreNum = Number(afterScore);
    await onSave({
      beforeStatus,
      beforeScore: Number.isFinite(bScoreNum)
        ? Math.max(0, Math.min(1, bScoreNum))
        : defaultScore(beforeStatus),
      afterStatus,
      afterScore: Number.isFinite(aScoreNum)
        ? Math.max(0, Math.min(1, aScoreNum))
        : defaultScore(afterStatus),
      reviewNote: reviewNote.trim(),
      humanReviewed: true,
    });
  };

  return (
    <Modal
      onClose={onClose}
      open={Boolean(item)}
      title={t("reports.reviewModalTitle")}
      wide
    >
      {item && (
        <form className="oe-form-grid" onSubmit={handleSubmit}>
          <div
            style={{
              padding: "10px 12px",
              borderRadius: 8,
              background: "var(--surface-control-track)",
              fontSize: 13,
            }}
          >
            <div style={{ fontWeight: 600, marginBottom: 4 }}>
              #{item.index} {item.question}
            </div>
            <div className="oe-muted">
              {t("datasets.qaPairs.colAnswer")}:{" "}
              <strong style={{ color: "var(--text-primary)" }}>
                {item.answer || "—"}
              </strong>
            </div>
          </div>

          <div
            className="oe-grid-3"
            style={{ gridTemplateColumns: "1fr 1fr" }}
          >
            <div className="oe-card" style={{ padding: 14 }}>
              <div className="oe-label" style={{ marginBottom: 6 }}>
                {t("reports.colBefore")}
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  whiteSpace: "pre-wrap",
                  marginBottom: 10,
                  maxHeight: 120,
                  overflowY: "auto",
                }}
              >
                {item.beforeAnswer || <span className="oe-muted">—</span>}
              </div>
              <div className="oe-inline-row">
                <select
                  aria-label={t("reports.colBefore")}
                  className="oe-select"
                  onChange={(e) => {
                    const next = e.target.value as AnswerMatchStatus;
                    setBeforeStatus(next);
                    setBeforeScore(String(defaultScore(next)));
                  }}
                  style={{ flex: 1 }}
                  value={beforeStatus}
                >
                  <option value="correct">{t("match.correct")}</option>
                  <option value="partial">{t("match.partial")}</option>
                  <option value="wrong">{t("match.wrong")}</option>
                </select>
                <input
                  aria-label={t("reports.colBefore")}
                  className="oe-input oe-mono"
                  max={1}
                  min={0}
                  onChange={(e) => setBeforeScore(e.target.value)}
                  step={0.05}
                  style={{ width: 88 }}
                  type="number"
                  value={beforeScore}
                />
              </div>
            </div>

            <div className="oe-card" style={{ padding: 14 }}>
              <div className="oe-label" style={{ marginBottom: 6 }}>
                {t("reports.colAfter")}
              </div>
              <div
                style={{
                  fontSize: 12.5,
                  whiteSpace: "pre-wrap",
                  marginBottom: 10,
                  maxHeight: 120,
                  overflowY: "auto",
                }}
              >
                {item.afterAnswer || <span className="oe-muted">—</span>}
              </div>
              <div className="oe-inline-row">
                <select
                  aria-label={t("reports.colAfter")}
                  className="oe-select"
                  onChange={(e) => {
                    const next = e.target.value as AnswerMatchStatus;
                    setAfterStatus(next);
                    setAfterScore(String(defaultScore(next)));
                  }}
                  style={{ flex: 1 }}
                  value={afterStatus}
                >
                  <option value="correct">{t("match.correct")}</option>
                  <option value="partial">{t("match.partial")}</option>
                  <option value="wrong">{t("match.wrong")}</option>
                </select>
                <input
                  aria-label={t("reports.colAfter")}
                  className="oe-input oe-mono"
                  max={1}
                  min={0}
                  onChange={(e) => setAfterScore(e.target.value)}
                  step={0.05}
                  style={{ width: 88 }}
                  type="number"
                  value={afterScore}
                />
              </div>
            </div>
          </div>

          <div className="oe-field">
            <label className="oe-label" htmlFor="rpt-review-note">
              {t("reports.reviewNoteLabel")} ({t("common.optional")})
            </label>
            <textarea
              className="oe-textarea"
              id="rpt-review-note"
              maxLength={2000}
              onChange={(e) => setReviewNote(e.target.value)}
              placeholder={t("reports.reviewNotePlaceholder")}
              value={reviewNote}
            />
          </div>

          <div className="oe-modal-foot">
            <button className="oe-btn" onClick={onClose} type="button">
              {t("common.cancel")}
            </button>
            <button
              className="oe-btn oe-btn-primary"
              disabled={saving}
              type="submit"
            >
              {t("reports.saveReviewBtn")}
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
