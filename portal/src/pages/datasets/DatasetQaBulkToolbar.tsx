import { useState } from "react";
import type {
  BatchUpdateDatasetQaPairsReq,
  QaPairDifficulty,
} from "@ontology-evaluation/api/types";
import { Check, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { RUBRIC_PRESETS } from "@/lib/rubric-presets";

interface DatasetQaBulkToolbarProps {
  selectedCount: number;
  onBatchUpdate: (
    payload: Omit<BatchUpdateDatasetQaPairsReq, "qaPairIds">,
  ) => Promise<boolean>;
  onBatchDelete: () => void;
}

export function DatasetQaBulkToolbar({
  selectedCount,
  onBatchUpdate,
  onBatchDelete,
}: DatasetQaBulkToolbarProps) {
  const { t } = useTranslation();
  const [bulkCategory, setBulkCategory] = useState("");
  const [bulkDifficulty, setBulkDifficulty] = useState("");
  const [bulkRubricId, setBulkRubricId] = useState("");
  const [applyingBulk, setApplyingBulk] = useState(false);

  if (selectedCount <= 0) return null;

  const handleApply = async () => {
    const payload: Omit<BatchUpdateDatasetQaPairsReq, "qaPairIds"> = {};
    if (bulkCategory.trim()) payload.category = bulkCategory.trim();
    if (
      bulkDifficulty === "easy" ||
      bulkDifficulty === "medium" ||
      bulkDifficulty === "hard"
    ) {
      payload.difficulty = bulkDifficulty as QaPairDifficulty;
    }
    if (bulkRubricId) {
      const preset = RUBRIC_PRESETS.find((p) => p.id === bulkRubricId);
      if (preset) payload.gradingRubric = preset.rubric;
    }
    if (Object.keys(payload).length === 0) return;
    setApplyingBulk(true);
    try {
      const ok = await onBatchUpdate(payload);
      if (ok) {
        setBulkCategory("");
        setBulkDifficulty("");
        setBulkRubricId("");
      }
    } finally {
      setApplyingBulk(false);
    }
  };

  return (
    <div
      className="oe-inline-row"
      style={{
        flexWrap: "wrap",
        gap: 6,
        padding: "8px 10px",
        borderRadius: 8,
        border: "1px solid var(--border-subtle)",
        background: "var(--surface-sidebar)",
        width: "100%",
      }}
    >
      <span style={{ fontSize: 12, fontWeight: 600 }}>
        {t("datasets.bulkSelectedLabel", { count: selectedCount })}
      </span>
      <input
        aria-label={t("datasets.bulkCategoryPlaceholder")}
        className="oe-input"
        onChange={(e) => setBulkCategory(e.target.value)}
        placeholder={t("datasets.bulkCategoryPlaceholder")}
        style={{ width: 140, height: 28, fontSize: 12 }}
        value={bulkCategory}
      />
      <select
        aria-label={t("datasets.difficultyLabel")}
        className="oe-select"
        onChange={(e) => setBulkDifficulty(e.target.value)}
        style={{ width: "auto", height: 28, fontSize: 12 }}
        value={bulkDifficulty}
      >
        <option value="">{t("datasets.difficultyLabel")}...</option>
        <option value="easy">{t("datasets.difficultyEasy")}</option>
        <option value="medium">{t("datasets.difficultyMedium")}</option>
        <option value="hard">{t("datasets.difficultyHard")}</option>
      </select>
      <select
        aria-label={t("datasets.bulkRubricPlaceholder")}
        className="oe-select"
        onChange={(e) => setBulkRubricId(e.target.value)}
        style={{ width: "auto", height: 28, fontSize: 12 }}
        value={bulkRubricId}
      >
        <option value="">{t("datasets.bulkRubricPlaceholder")}</option>
        {RUBRIC_PRESETS.map((preset) => (
          <option key={preset.id} value={preset.id}>
            {t(preset.labelKey)}
          </option>
        ))}
      </select>
      <button
        className="oe-btn oe-btn-sm oe-btn-primary"
        disabled={
          applyingBulk ||
          (!bulkCategory.trim() && !bulkDifficulty && !bulkRubricId)
        }
        onClick={() => void handleApply()}
        type="button"
      >
        <Check size={12} />
        <span>{t("datasets.applyBulkBtn")}</span>
      </button>
      <button
        className="oe-btn oe-btn-sm oe-btn-danger"
        onClick={onBatchDelete}
        style={{ marginLeft: "auto" }}
        type="button"
      >
        <Trash2 aria-hidden="true" size={12} />
        <span>
          {t("common.delete")} ({selectedCount})
        </span>
      </button>
    </div>
  );
}
