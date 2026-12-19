import {
  useRef,
  useState,
  type ChangeEvent,
  type DragEvent,
  type FormEvent,
} from "react";
import { importReports } from "@ontology-evaluation/api/client";
import type { Dataset, Report } from "@ontology-evaluation/api/types";
import { Upload } from "lucide-react";
import { useTranslation } from "react-i18next";
import { ErrorAlert, Modal } from "@/components/ui/PageUi";
import { extractApiError, formatBytes } from "@/lib/format";

interface DetectedFileInfo {
  kind: "bundle" | "raw";
  count: number;
  suggestedName?: string;
  suggestedPlatform?: string;
}

async function inspectReportFile(file: File): Promise<DetectedFileInfo | null> {
  try {
    const text = (await file.text()).replace(/^\uFEFF/, "").trim();
    if (!text) return null;

    if (
      file.name.toLowerCase().endsWith(".html") ||
      text.startsWith("<!DOCTYPE html") ||
      text.startsWith("<html")
    ) {
      const m = text.match(
        /<script[^>]*id=["']oeval-report-json["'][^>]*>([\s\S]*?)<\/script>/i,
      );
      if (m?.[1]) {
        const parsed = JSON.parse(m[1]) as {
          report?: { name?: string; platformName?: string };
          name?: string;
          platformName?: string;
        };
        const rpt = parsed.report ?? parsed;
        return {
          kind: "bundle",
          count: 1,
          suggestedName: rpt.name,
          suggestedPlatform: rpt.platformName,
        };
      }
      return null;
    }

    if (text.startsWith("{") || text.startsWith("[")) {
      const parsed = JSON.parse(text) as unknown;
      if (Array.isArray(parsed)) {
        return { kind: "raw", count: parsed.length };
      }
      if (parsed && typeof parsed === "object") {
        const obj = parsed as Record<string, unknown>;
        if (Array.isArray(obj.reports)) {
          return { kind: "bundle", count: obj.reports.length };
        }
        const target =
          obj.report && typeof obj.report === "object"
            ? (obj.report as Record<string, unknown>)
            : obj;
        if (Array.isArray(target.items)) {
          const first = target.items[0] as Record<string, unknown> | undefined;
          const isGraded = Boolean(
            first &&
              typeof first.beforeStatus === "string" &&
              typeof first.afterStatus === "string",
          );
          return {
            kind: isGraded ? "bundle" : "raw",
            count: isGraded ? 1 : target.items.length,
            suggestedName:
              typeof target.name === "string" ? target.name : undefined,
            suggestedPlatform:
              typeof target.platformName === "string"
                ? target.platformName
                : undefined,
          };
        }
      }
    }

    const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
    if (lines.length >= 2) {
      return { kind: "raw", count: lines.length - 1 };
    }
  } catch {
    return null;
  }
  return null;
}

export function ImportReportModal({
  open,
  datasets,
  onClose,
  onImported,
}: {
  open: boolean;
  datasets: readonly Dataset[];
  onClose: () => void;
  onImported: (imported: Report[]) => void;
}) {
  const { t } = useTranslation();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [dragging, setDragging] = useState(false);
  const [detected, setDetected] = useState<DetectedFileInfo | null>(null);
  const [name, setName] = useState("");
  const [platformName, setPlatformName] = useState("");
  const [datasetId, setDatasetId] = useState("");
  const [regrade, setRegrade] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const reset = () => {
    setFile(null);
    setDetected(null);
    setName("");
    setPlatformName("");
    setDatasetId("");
    setRegrade(false);
    setError(null);
  };

  const handleClose = () => {
    if (importing) return;
    reset();
    onClose();
  };

  const handleSelectFile = async (picked: File | null) => {
    setFile(picked);
    setError(null);
    if (!picked) {
      setDetected(null);
      return;
    }
    const info = await inspectReportFile(picked);
    setDetected(info);
    if (info?.suggestedName && !name) {
      setName(info.suggestedName.slice(0, 32));
    }
    if (info?.suggestedPlatform && !platformName) {
      setPlatformName(info.suggestedPlatform.slice(0, 32));
    }
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const picked = e.target.files?.[0] ?? null;
    await handleSelectFile(picked);
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    const picked = e.dataTransfer.files?.[0] ?? null;
    if (picked) {
      void handleSelectFile(picked);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!file) return;
    setImporting(true);
    setError(null);
    try {
      const res = await importReports({
        file,
        ...(name.trim() ? { name: name.trim().slice(0, 32) } : {}),
        ...(platformName.trim()
          ? { platformName: platformName.trim().slice(0, 32) }
          : {}),
        ...(datasetId ? { datasetId } : {}),
        regrade: regrade ? "true" : "false",
      });
      const list = res.reports ?? [];
      reset();
      onImported(list);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setImporting(false);
    }
  };

  return (
    <Modal
      onClose={handleClose}
      open={open}
      title={t("reports.importModalTitle")}
    >
      <form className="oe-form-grid" onSubmit={handleSubmit}>
        <p className="oe-muted" style={{ fontSize: 12.5, margin: 0 }}>
          {t("reports.importModalHint")}
        </p>

        <ErrorAlert message={error} onDismiss={() => setError(null)} />

        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-import-file">
            {t("reports.importDropLabel")}
          </label>
          <input
            accept=".json,.jsonl,.csv,.html,application/json,text/csv,text/html"
            hidden
            id="rpt-import-file"
            onChange={(e) => void handleFileChange(e)}
            ref={fileInputRef}
            type="file"
          />
          <div
            onClick={() => fileInputRef.current?.click()}
            onDragLeave={() => setDragging(false)}
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDrop={handleDrop}
            onKeyDown={(e) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault();
                fileInputRef.current?.click();
              }
            }}
            role="button"
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
              border: `1.5px dashed ${dragging ? "var(--color-accent)" : "var(--control-hover-border)"}`,
              borderRadius: 10,
              padding: "16px 14px",
              textAlign: "center",
              cursor: "pointer",
              background: dragging
                ? "var(--color-accent-soft)"
                : "var(--surface-sidebar)",
              transition: "border-color 0.15s ease, background 0.15s ease",
            }}
            tabIndex={0}
          >
            <Upload
              aria-hidden="true"
              size={18}
              style={{ color: "var(--color-accent)" }}
            />
            <div style={{ fontSize: 13, fontWeight: 500 }}>
              {file
                ? `${file.name} (${formatBytes(file.size)})`
                : t("reports.importDropLabel")}
            </div>
            <div className="oe-muted" style={{ fontSize: 11.5 }}>
              .oeval.html · .json · .jsonl · .csv
            </div>
          </div>
        </div>

        {detected && (
          <div className="rpt-import-preview">
            {detected.kind === "bundle"
              ? t("reports.importDetectedBundle", { count: detected.count })
              : t("reports.importDetectedRaw", { count: detected.count })}
          </div>
        )}

        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-import-name">
            {t("reports.importNameLabel")}
          </label>
          <input
            className="oe-input"
            id="rpt-import-name"
            maxLength={32}
            onChange={(e) => setName(e.target.value)}
            placeholder="e.g. DataArts-Ontology-v2"
            value={name}
          />
        </div>

        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-import-plat">
            {t("reports.importPlatformLabel")}
          </label>
          <input
            className="oe-input"
            id="rpt-import-plat"
            maxLength={32}
            onChange={(e) => setPlatformName(e.target.value)}
            placeholder="e.g. DataArts Ontology"
            value={platformName}
          />
        </div>

        <div className="oe-field">
          <label className="oe-label" htmlFor="rpt-import-ds">
            {t("reports.importDatasetBindLabel")}
          </label>
          <select
            className="oe-select"
            id="rpt-import-ds"
            onChange={(e) => setDatasetId(e.target.value)}
            value={datasetId}
          >
            <option value="">{t("reports.importDatasetNone")}</option>
            {datasets.map((ds) => (
              <option key={ds.id} value={ds.id}>
                {ds.name} (
                {t("evaluations.casesUnit", { count: ds.qaPairCount ?? 0 })})
              </option>
            ))}
          </select>
        </div>

        {detected?.kind === "bundle" && (
          <label className="oe-inline-row" style={{ fontSize: 12.5 }}>
            <input
              checked={regrade}
              onChange={(e) => setRegrade(e.target.checked)}
              type="checkbox"
            />
            <span>{t("reports.importRegradeLabel")}</span>
          </label>
        )}

        <div className="oe-modal-foot">
          <button className="oe-btn" onClick={handleClose} type="button">
            {t("common.cancel")}
          </button>
          <button
            className="oe-btn oe-btn-primary"
            disabled={importing || !file}
            type="submit"
          >
            <Upload size={14} />
            <span>
              {importing
                ? t("reports.importing")
                : t("reports.importSubmitBtn")}
            </span>
          </button>
        </div>
      </form>
    </Modal>
  );
}
