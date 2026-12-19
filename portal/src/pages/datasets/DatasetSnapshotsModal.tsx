import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createDatasetSnapshot,
  deleteDatasetSnapshot,
  listDatasetSnapshots,
  restoreDatasetSnapshot,
} from "@ontology-evaluation/api/client";
import type { Dataset, DatasetSnapshot } from "@ontology-evaluation/api/types";
import { Camera, RotateCcw, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Badge, ErrorAlert, Modal } from "@/components/ui/PageUi";
import { useToast } from "@/context/ToastContext";
import { extractApiError, formatDateTime } from "@/lib/format";

interface DatasetSnapshotsModalProps {
  open: boolean;
  datasetId: string;
  onClose: () => void;
  onRestored: (dataset: Dataset) => void;
}

export function DatasetSnapshotsModal({
  open,
  datasetId,
  onClose,
  onRestored,
}: DatasetSnapshotsModalProps) {
  const { t } = useTranslation();
  const { pushToast } = useToast();
  const [snapshots, setSnapshots] = useState<DatasetSnapshot[]>([]);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const [label, setLabel] = useState("");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!datasetId) return;
    setLoading(true);
    setError(null);
    try {
      const res = await listDatasetSnapshots(datasetId);
      setSnapshots(res.items ?? []);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [datasetId]);

  useEffect(() => {
    if (open) {
      void load();
    }
  }, [load, open]);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    if (!datasetId || !label.trim() || saving) return;
    setSaving(true);
    setError(null);
    try {
      await createDatasetSnapshot(datasetId, {
        label: label.trim(),
        notes: notes.trim() || undefined,
      });
      setLabel("");
      setNotes("");
      pushToast(t("datasets.snapshotSavedToast"), "success");
      await load();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleRestore = async (snap: DatasetSnapshot) => {
    if (!datasetId || !snap.id || restoringId) return;
    setRestoringId(snap.id);
    setError(null);
    try {
      const restored = await restoreDatasetSnapshot(datasetId, snap.id);
      pushToast(
        t("datasets.snapshotRestoredToast", { label: snap.label ?? "" }),
        "success",
      );
      onRestored(restored);
      onClose();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setRestoringId(null);
    }
  };

  const handleDelete = async (snap: DatasetSnapshot) => {
    if (!datasetId || !snap.id) return;
    setError(null);
    try {
      await deleteDatasetSnapshot(datasetId, snap.id);
      pushToast(t("common.deleted"), "success");
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <Modal
      onClose={onClose}
      open={open}
      title={t("datasets.snapshotsTitle")}
      wide
    >
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <ErrorAlert message={error} onDismiss={() => setError(null)} />

        <form
          onSubmit={(e) => void handleCreate(e)}
          style={{
            display: "flex",
            flexDirection: "column",
            gap: 10,
            padding: 12,
            borderRadius: 10,
            border: "1px solid var(--border-subtle)",
            background: "var(--surface-sidebar)",
          }}
        >
          <div className="oe-inline-row" style={{ gap: 8, flexWrap: "wrap" }}>
            <input
              aria-label={t("datasets.snapshotLabelInput")}
              className="oe-input"
              maxLength={64}
              onChange={(e) => setLabel(e.target.value)}
              placeholder={t("datasets.snapshotLabelPlaceholder")}
              required
              style={{ flex: 1, minWidth: 180 }}
              value={label}
            />
            <input
              aria-label={t("datasets.snapshotNotesInput")}
              className="oe-input"
              maxLength={512}
              onChange={(e) => setNotes(e.target.value)}
              placeholder={t("datasets.snapshotNotesPlaceholder")}
              style={{ flex: 2, minWidth: 220 }}
              value={notes}
            />
            <button
              className="oe-btn oe-btn-primary"
              disabled={saving || !label.trim()}
              type="submit"
            >
              <Camera size={14} />
              <span>
                {saving ? t("common.loading") : t("datasets.saveSnapshotBtn")}
              </span>
            </button>
          </div>
        </form>

        {loading && snapshots.length === 0 ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : snapshots.length === 0 ? (
          <div className="oe-empty">{t("datasets.noSnapshots")}</div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {snapshots.map((snap) => (
              <div
                key={snap.id}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "10px 12px",
                  borderRadius: 10,
                  border: "1px solid var(--border-subtle)",
                  background: "var(--surface-canvas)",
                }}
              >
                <div style={{ minWidth: 0 }}>
                  <div
                    className="oe-inline-row"
                    style={{ gap: 6, flexWrap: "wrap" }}
                  >
                    <strong>{snap.label}</strong>
                    <Badge tone="info">
                      {t("datasets.qaPairs.count", {
                        count: snap.qaPairCount ?? 0,
                      })}
                    </Badge>
                    <Badge>
                      {t("datasets.documents.count", {
                        count: snap.documentCount ?? 0,
                      })}
                    </Badge>
                    <span className="oe-muted" style={{ fontSize: 11.5 }}>
                      {formatDateTime(snap.createdAt)}
                    </span>
                  </div>
                  {snap.notes && (
                    <div
                      className="oe-muted"
                      style={{ fontSize: 12, marginTop: 4 }}
                    >
                      {snap.notes}
                    </div>
                  )}
                  {(snap.documentManifest ?? []).length > 0 && (
                    <div
                      className="oe-mono oe-muted"
                      style={{ fontSize: 11, marginTop: 4 }}
                    >
                      {(snap.documentManifest ?? []).join(", ")}
                    </div>
                  )}
                </div>

                <div
                  className="oe-inline-row"
                  style={{ gap: 6, flexShrink: 0 }}
                >
                  <button
                    className="oe-btn oe-btn-sm"
                    disabled={restoringId !== null}
                    onClick={() => void handleRestore(snap)}
                    type="button"
                  >
                    <RotateCcw size={12} />
                    <span>
                      {restoringId === snap.id
                        ? t("common.loading")
                        : t("datasets.restoreSnapshotBtn")}
                    </span>
                  </button>
                  <button
                    aria-label={t("common.delete")}
                    className="oe-btn oe-btn-sm oe-btn-danger"
                    onClick={() => void handleDelete(snap)}
                    type="button"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
