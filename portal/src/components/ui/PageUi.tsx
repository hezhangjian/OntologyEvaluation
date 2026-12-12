import { useState, type ReactNode } from "react";
import type {
  AnswerChangeKind,
  AnswerMatchStatus,
  EvaluationStatus,
  IntegrationMode,
} from "@ontology-evaluation/api/types";
import { Check, Copy, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  ALL_INTEGRATION_MODES,
  buildIntegrationDoc,
} from "@/lib/integration-snippets";
import "./PageUi.css";

export type BadgeTone = "neutral" | "success" | "warning" | "danger" | "info";

export function Badge({
  children,
  tone = "neutral",
}: {
  children: ReactNode;
  tone?: BadgeTone;
}) {
  const cls =
    tone === "neutral" ? "oe-badge" : `oe-badge oe-badge-${tone}`;
  return <span className={cls}>{children}</span>;
}

export function statusBadgeTone(status?: EvaluationStatus): BadgeTone {
  if (status === "completed") return "success";
  if (status === "running") return "info";
  if (status === "failed") return "danger";
  return "warning";
}

export function matchBadgeTone(status?: AnswerMatchStatus): BadgeTone {
  if (status === "correct") return "success";
  if (status === "partial") return "warning";
  return "danger";
}

export function changeBadgeTone(change?: AnswerChangeKind): BadgeTone {
  if (change === "improved") return "success";
  if (change === "regressed") return "danger";
  return "neutral";
}

export function ErrorAlert({
  message,
  onDismiss,
}: {
  message: string | null;
  onDismiss?: () => void;
}) {
  if (!message) return null;
  return (
    <div className="oe-alert" role="alert">
      <span>{message}</span>
      {onDismiss && (
        <button className="oe-btn oe-btn-sm" onClick={onDismiss} type="button">
          <X size={13} />
        </button>
      )}
    </div>
  );
}

export function CodeBlock({
  title,
  code,
}: {
  title: string;
  code: string;
}) {
  const { t } = useTranslation();
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="oe-code-box">
      <div className="oe-code-head">
        <span>{title}</span>
        <button className="oe-btn oe-btn-sm" onClick={handleCopy} type="button">
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? t("common.copied") : t("common.copy")}</span>
        </button>
      </div>
      <pre className="oe-code-pre">{code}</pre>
    </div>
  );
}

export function Modal({
  open,
  title,
  wide = false,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  wide?: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="oe-modal-backdrop" onClick={onClose} role="presentation">
      <div
        aria-modal="true"
        className={wide ? "oe-modal oe-modal-wide" : "oe-modal"}
        onClick={e => e.stopPropagation()}
        role="dialog"
      >
        <div className="oe-modal-head">
          <h3 className="oe-modal-title">{title}</h3>
          <button className="oe-btn oe-btn-sm" onClick={onClose} type="button">
            <X size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function IntegrationGuidePanel({
  initialMode = "mcp",
  lockedMode,
  baseUrl,
  evaluationId,
}: {
  initialMode?: IntegrationMode;
  lockedMode?: IntegrationMode;
  baseUrl?: string;
  evaluationId?: string;
}) {
  const { t } = useTranslation();
  const [selectedMode, setSelectedMode] = useState<IntegrationMode>(
    lockedMode ?? initialMode,
  );
  const activeMode = lockedMode ?? selectedMode;
  const doc = buildIntegrationDoc(activeMode, { baseUrl, evaluationId });

  return (
    <div className="oe-form-grid">
      {!lockedMode && (
        <div className="oe-tabs">
          {ALL_INTEGRATION_MODES.map(m => (
            <button
              className={m === activeMode ? "oe-tab is-active" : "oe-tab"}
              key={m}
              onClick={() => setSelectedMode(m)}
              type="button"
            >
              {t(`modes.${m}`)}
            </button>
          ))}
        </div>
      )}

      <div className="oe-muted" style={{ fontSize: 13 }}>
        {t(`modeHints.${activeMode}`)}
      </div>

      <CodeBlock code={doc.endpointsSummary} title="Endpoints / Flow" />
      <CodeBlock code={doc.contractSnippet} title="JSON Payload / CLI Example" />
      <CodeBlock code={doc.pythonSnippet} title="Reference Python Snippet" />
    </div>
  );
}
