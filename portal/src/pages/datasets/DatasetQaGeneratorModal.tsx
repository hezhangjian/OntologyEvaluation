import { useEffect, useState } from "react";
import {
  createDatasetQaPair,
  generateDatasetQaPairs,
} from "@ontology-evaluation/api/client";
import type { GeneratedQaPairCandidate } from "@ontology-evaluation/api/types";
import { Sparkles } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { extractApiError } from "@/lib/format";

interface DatasetQaGeneratorModalProps {
  open: boolean;
  onClose: () => void;
  datasetId: string;
  onAdded: (addedCount: number) => void;
}

export function DatasetQaGeneratorModal({
  open,
  onClose,
  datasetId,
  onAdded,
}: DatasetQaGeneratorModalProps) {
  const { t } = useTranslation();
  const [maxCount, setMaxCount] = useState(10);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<GeneratedQaPairCandidate[]>([]);
  const [selectedIdx, setSelectedIdx] = useState<number[]>([]);

  const runPreview = async (count = maxCount) => {
    setLoading(true);
    setError(null);
    try {
      const res = await generateDatasetQaPairs(datasetId, {
        maxCount: count,
        dryRun: true,
      });
      const list = res.candidates ?? [];
      setCandidates(list);
      setSelectedIdx(list.map((_, i) => i));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!open || !datasetId) return;
    void runPreview(maxCount);
  }, [open, datasetId]);

  const toggleIndex = (idx: number) => {
    setSelectedIdx((prev) =>
      prev.includes(idx) ? prev.filter((x) => x !== idx) : [...prev, idx],
    );
  };

  const handleSaveSelected = async () => {
    if (selectedIdx.length === 0 || saving) return;
    setSaving(true);
    setError(null);
    let added = 0;
    try {
      for (const idx of selectedIdx) {
        const cand = candidates[idx];
        if (!cand?.question || !cand?.answer) continue;
        await createDatasetQaPair(datasetId, {
          question: cand.question,
          answer: cand.answer,
          category: cand.category || undefined,
          difficulty: cand.difficulty ?? undefined,
          tags: cand.tags,
          gradingRubric: cand.gradingRubric || undefined,
        });
        added += 1;
      }
      onAdded(added);
      onClose();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      onClose={onClose}
      open={open}
      title={t("datasets.genModalTitle")}
      wide
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <ErrorAlert message={error} onDismiss={() => setError(null)} />

        <div
          className="oe-inline-row"
          style={{ justifyContent: "space-between" }}
        >
          <span className="oe-muted" style={{ fontSize: 12.5 }}>
            {t("datasets.genModalHint")}
          </span>
          <div className="oe-inline-row">
            <select
              aria-label={t("datasets.genMaxCountAria")}
              className="oe-select"
              onChange={(e) => {
                const v = Number(e.target.value) || 10;
                setMaxCount(v);
                void runPreview(v);
              }}
              style={{ width: "auto", height: 32 }}
              value={maxCount}
            >
              <option value={5}>{t("datasets.qaPairs.count", { count: 5 })}</option>
              <option value={10}>{t("datasets.qaPairs.count", { count: 10 })}</option>
              <option value={20}>{t("datasets.qaPairs.count", { count: 20 })}</option>
            </select>
            <button
              className="oe-btn oe-btn-sm"
              disabled={loading}
              onClick={() => void runPreview(maxCount)}
              type="button"
            >
              <Sparkles size={13} />
              <span>{t("datasets.genRefreshBtn")}</span>
            </button>
          </div>
        </div>

        {loading ? (
          <div className="oe-empty">{t("common.loading")}</div>
        ) : candidates.length === 0 ? (
          <div className="oe-empty">{t("datasets.genEmpty")}</div>
        ) : (
          <div
            className="oe-table-wrap"
            style={{ maxHeight: "46vh", overflowY: "auto" }}
          >
            <table className="oe-table">
              <thead>
                <tr>
                  <th style={{ width: 32 }}>
                    <input
                      aria-label={t("datasets.genSelectAllAria")}
                      checked={selectedIdx.length === candidates.length}
                      onChange={(e) =>
                        setSelectedIdx(
                          e.target.checked
                            ? candidates.map((_, i) => i)
                            : [],
                        )
                      }
                      type="checkbox"
                    />
                  </th>
                  <th>{t("datasets.qaPairs.colQuestion")}</th>
                  <th>{t("datasets.qaPairs.colAnswer")}</th>
                  <th>{t("datasets.metaCol")}</th>
                </tr>
              </thead>
              <tbody>
                {candidates.map((cand, idx) => (
                  <tr key={idx}>
                    <td>
                      <input
                        checked={selectedIdx.includes(idx)}
                        onChange={() => toggleIndex(idx)}
                        type="checkbox"
                      />
                    </td>
                    <td>
                      <div>{cand.question}</div>
                      {cand.sourceDocument && (
                        <div
                          className="oe-muted oe-mono"
                          style={{ fontSize: 11 }}
                        >
                          {cand.sourceDocument}
                        </div>
                      )}
                    </td>
                    <td>
                      <strong>{cand.answer}</strong>
                    </td>
                    <td>
                      <div className="oe-inline-row" style={{ gap: 4 }}>
                        {cand.category && <Badge>{cand.category}</Badge>}
                        {cand.difficulty && (
                          <Badge
                            tone={
                              cand.difficulty === "hard"
                                ? "danger"
                                : cand.difficulty === "medium"
                                  ? "warning"
                                  : "success"
                            }
                          >
                            {cand.difficulty}
                          </Badge>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="oe-modal-foot">
          <button className="oe-btn" onClick={onClose} type="button">
            {t("common.cancel")}
          </button>
          <button
            className="oe-btn oe-btn-primary"
            disabled={saving || selectedIdx.length === 0}
            onClick={() => void handleSaveSelected()}
            type="button"
          >
            <Sparkles size={14} />
            <span>
              {t("datasets.genAddSelectedBtn", { count: selectedIdx.length })}
            </span>
          </button>
        </div>
      </div>
    </Modal>
  );
}
