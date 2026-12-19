import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import type { AnswerMatchStatus } from "@ontology-evaluation/api/types";
import { Check, Copy, X } from "lucide-react";
import { useTranslation } from "react-i18next";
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

export function statusBadgeTone(status?: string): BadgeTone {
  if (status === "completed") return "success";
  if (status === "running") return "info";
  if (status === "failed") return "danger";
  if (status === "ready" || status === "cancelled") return "neutral";
  return "warning";
}

export function matchBadgeTone(status?: AnswerMatchStatus): BadgeTone {
  if (status === "correct") return "success";
  if (status === "partial") return "warning";
  return "danger";
}

export function changeBadgeTone(change?: string): BadgeTone {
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
  const { t } = useTranslation();
  if (!message) return null;
  return (
    <div className="oe-alert" role="alert">
      <span>{message}</span>
      {onDismiss && (
        <button
          aria-label={t("common.close")}
          className="oe-btn oe-btn-sm"
          onClick={onDismiss}
          type="button"
        >
          <X aria-hidden="true" size={13} />
        </button>
      )}
    </div>
  );
}

async function copyTextSafely(text: string): Promise<boolean> {
  if (navigator.clipboard && window.isSecureContext) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to textarea fallback
    }
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    el.remove();
    return ok;
  } catch {
    return false;
  }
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
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    const ok = await copyTextSafely(code);
    if (!ok) return;
    setCopied(true);
    if (timerRef.current !== null) {
      window.clearTimeout(timerRef.current);
    }
    timerRef.current = window.setTimeout(() => setCopied(false), 1500);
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
  const { t } = useTranslation();
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (!open) return;
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    dialogRef.current?.focus();

    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener("keydown", handleKeyDown);
      previousFocusRef.current?.focus();
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="oe-modal-backdrop" onClick={onClose} role="presentation">
      <div
        aria-labelledby={titleId}
        aria-modal="true"
        className={wide ? "oe-modal oe-modal-wide" : "oe-modal"}
        onClick={(e) => e.stopPropagation()}
        ref={dialogRef}
        role="dialog"
        tabIndex={-1}
      >
        <div className="oe-modal-head">
          <h3 className="oe-modal-title" id={titleId}>
            {title}
          </h3>
          <button
            aria-label={t("common.close")}
            className="oe-btn oe-btn-sm"
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={14} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}
