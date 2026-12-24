import { useTranslation } from "react-i18next";
import { Modal } from "./PageUi";

export function ConfirmDialog({
  open,
  title,
  message,
  confirmLabel,
  danger = true,
  busy = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  danger?: boolean;
  busy?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Modal onClose={busy ? () => {} : onCancel} open={open} title={title}>
      <p style={{ margin: "0 0 16px", fontSize: 13.5, lineHeight: 1.55 }}>
        {message}
      </p>
      <div className="oe-modal-foot">
        <button
          className="oe-btn"
          disabled={busy}
          onClick={onCancel}
          type="button"
        >
          {t("common.cancel")}
        </button>
        <button
          className={
            danger ? "oe-btn oe-btn-danger-solid" : "oe-btn oe-btn-primary"
          }
          disabled={busy}
          onClick={() => void onConfirm()}
          type="button"
        >
          {confirmLabel ?? t("common.delete")}
        </button>
      </div>
    </Modal>
  );
}
