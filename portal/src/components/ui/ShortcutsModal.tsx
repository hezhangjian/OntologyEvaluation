import { Keyboard } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Modal } from "@/components/ui/PageUi";

interface ShortcutItem {
  keys: string[];
  labelKey:
    | "shortcuts.help"
    | "shortcuts.goDatasets"
    | "shortcuts.goPlatforms"
    | "shortcuts.goConnectors"
    | "shortcuts.goTasks"
    | "shortcuts.goReports"
    | "shortcuts.goSettings"
    | "shortcuts.escape";
}

const SHORTCUTS: readonly ShortcutItem[] = [
  {
    keys: ["?"],
    labelKey: "shortcuts.help",
  },
  {
    keys: ["G", "T"],
    labelKey: "shortcuts.goTasks",
  },
  {
    keys: ["G", "R"],
    labelKey: "shortcuts.goReports",
  },
  {
    keys: ["G", "D"],
    labelKey: "shortcuts.goDatasets",
  },
  {
    keys: ["G", "P"],
    labelKey: "shortcuts.goPlatforms",
  },
  {
    keys: ["G", "C"],
    labelKey: "shortcuts.goConnectors",
  },
  {
    keys: ["G", "S"],
    labelKey: "shortcuts.goSettings",
  },
  {
    keys: ["Esc"],
    labelKey: "shortcuts.escape",
  },
];

export function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();

  return (
    <Modal onClose={onClose} open={open} title={t("shortcuts.title")}>
      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <div
          className="oe-inline-row oe-muted"
          style={{ fontSize: 12.5, marginBottom: 4, gap: 6 }}
        >
          <Keyboard size={14} />
          <span>{t("shortcuts.hint")}</span>
        </div>

        {SHORTCUTS.map((item) => (
          <div
            key={item.labelKey}
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              padding: "7px 10px",
              borderRadius: 8,
              border: "1px solid var(--border-subtle)",
              background: "var(--surface-sidebar)",
              fontSize: 13,
            }}
          >
            <span>{t(item.labelKey)}</span>
            <div className="oe-inline-row" style={{ gap: 4 }}>
              {item.keys.map((k, idx) => (
                <kbd
                  key={`${item.labelKey}-${idx}`}
                  style={{
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minWidth: 24,
                    padding: "2px 7px",
                    borderRadius: 6,
                    fontSize: 11.5,
                    fontFamily:
                      "ui-monospace, SFMono-Regular, Menlo, monospace",
                    fontWeight: 600,
                    background: "var(--surface-canvas)",
                    border: "1px solid var(--border-subtle)",
                  }}
                >
                  {k}
                </kbd>
              ))}
            </div>
          </div>
        ))}
      </div>
    </Modal>
  );
}
