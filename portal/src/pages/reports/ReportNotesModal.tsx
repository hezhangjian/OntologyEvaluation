import { useEffect, useState, type FormEvent } from "react";
import type { Report, UpdateReportReq } from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/ui/PageUi";

export function ReportNotesModal({
  report,
  open,
  saving = false,
  onClose,
  onSave,
}: {
  report: Report | null;
  open: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave: (payload: UpdateReportReq) => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [tagsText, setTagsText] = useState("");
  const [notes, setNotes] = useState("");

  useEffect(() => {
    if (!open || !report) return;
    setName(report.name ?? "");
    setTagsText((report.tags ?? []).join(", "));
    setNotes(report.notes ?? "");
  }, [open, report]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const tags = tagsText
      .split(/[,;，；]/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
    await onSave({
      name: name.trim(),
      tags,
      notes: notes.trim(),
    });
  };

  return (
    <Modal
      onClose={onClose}
      open={open}
      title={t("reports.editMetaTitle")}
    >
      <form className="oe-form-grid" onSubmit={handleSubmit}>
        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-meta-name">
            {t("common.name")}
          </label>
          <input
            autoFocus
            className="oe-input"
            id="rpt-meta-name"
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
            required
            value={name}
          />
        </div>
        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-meta-tags">
            {t("datasets.tagsLabel")} ({t("common.optional")})
          </label>
          <input
            className="oe-input"
            id="rpt-meta-tags"
            onChange={(e) => setTagsText(e.target.value)}
            placeholder="release-v2, baseline, verified"
            value={tagsText}
          />
        </div>
        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-meta-notes">
            {t("reports.notesLabel")} ({t("common.optional")})
          </label>
          <textarea
            className="oe-textarea"
            id="rpt-meta-notes"
            maxLength={4000}
            onChange={(e) => setNotes(e.target.value)}
            placeholder={t("reports.notesPlaceholder")}
            style={{ minHeight: 110 }}
            value={notes}
          />
        </div>
        <div className="oe-modal-foot">
          <button className="oe-btn" onClick={onClose} type="button">
            {t("common.cancel")}
          </button>
          <button
            className="oe-btn oe-btn-primary"
            disabled={saving || !name.trim()}
            type="submit"
          >
            {t("common.save")}
          </button>
        </div>
      </form>
    </Modal>
  );
}
