import type { ComparedReportColumn } from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { formatPct, formatSignedPct } from "@/lib/format";

export function CompareGroupedBarChart({
  columns,
}: {
  columns: readonly ComparedReportColumn[];
}) {
  const { t } = useTranslation();
  if (columns.length < 2) return null;

  const width = 680;
  const height = 190;
  const padL = 36;
  const padR = 16;
  const padT = 22;
  const padB = 38;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;
  const groupW = plotW / columns.length;
  const barW = Math.max(14, Math.min(28, groupW * 0.3));

  return (
    <section className="oe-card">
      <div className="oe-card-header" style={{ marginBottom: 8 }}>
        <div>
          <h2 className="oe-card-title">{t("reports.compareChartTitle")}</h2>
        </div>
        <div className="oe-inline-row" style={{ fontSize: 12, gap: 10 }}>
          <span className="oe-muted">■ {t("evaluations.beforeCol")}</span>
          <span style={{ color: "var(--color-accent)", fontWeight: 600 }}>
            ■ {t("evaluations.afterCol")}
          </span>
          <span style={{ color: "var(--color-success-bar)", fontWeight: 600 }}>
            ■ {t("reports.bestBadge")}
          </span>
        </div>
      </div>

      <svg
        aria-label={t("reports.compareChartTitle")}
        role="img"
        style={{ width: "100%", height: 195, display: "block" }}
        viewBox={`0 0 ${width} ${height}`}
      >
        {[0, 0.25, 0.5, 0.75, 1].map((tick) => {
          const y = padT + plotH * (1 - tick);
          return (
            <g key={tick}>
              <line
                stroke="var(--border-subtle)"
                strokeDasharray="3 3"
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
              />
              <text
                fill="var(--text-muted)"
                fontSize="10"
                textAnchor="end"
                x={padL - 5}
                y={y + 3}
              >
                {Math.round(tick * 100)}%
              </text>
            </g>
          );
        })}

        {columns.map((col, idx) => {
          const cx = padL + groupW * (idx + 0.5);
          const bAcc = Math.max(
            0,
            Math.min(1, col.summary?.beforeAccuracy ?? 0),
          );
          const aAcc = Math.max(
            0,
            Math.min(1, col.summary?.afterAccuracy ?? 0),
          );
          const delta = col.summary?.accuracyDelta ?? 0;
          const bH = Math.max(2, bAcc * plotH);
          const aH = Math.max(2, aAcc * plotH);
          const maxChars = columns.length <= 3 ? 28 : 16;
          const rawName = col.name ?? "";
          const shortName =
            rawName.length > maxChars
              ? `${rawName.slice(0, maxChars - 1)}…`
              : rawName;
          return (
            <g key={col.reportId ?? idx}>
              <title>
                {`${col.name} (${col.platformName}): Before ${formatPct(bAcc)} → After ${formatPct(aAcc)} (${formatSignedPct(delta)})`}
              </title>
              <rect
                fill="var(--text-muted)"
                height={bH}
                opacity="0.45"
                rx="3"
                width={barW}
                x={cx - barW - 3}
                y={padT + plotH - bH}
              />
              <rect
                fill={
                  col.isBestAfterAccuracy
                    ? "var(--color-success-bar)"
                    : "var(--color-accent)"
                }
                height={aH}
                rx="3"
                width={barW}
                x={cx + 3}
                y={padT + plotH - aH}
              />
              <text
                fill="var(--text-primary)"
                fontSize="10"
                fontWeight="600"
                textAnchor="middle"
                x={cx + 3 + barW / 2}
                y={padT + plotH - aH - 5}
              >
                {formatPct(aAcc)}
              </text>
              <text
                fill="var(--text-primary)"
                fontSize="10"
                fontWeight={col.isBaseline ? "600" : "400"}
                textAnchor="middle"
                x={cx}
                y={height - 18}
              >
                {shortName}
              </text>
              <text
                fill={
                  delta > 0
                    ? "var(--color-success)"
                    : delta < 0
                      ? "var(--color-danger)"
                      : "var(--text-muted)"
                }
                fontSize="9.5"
                textAnchor="middle"
                x={cx}
                y={height - 5}
              >
                Δ {formatSignedPct(delta)}
              </text>
            </g>
          );
        })}
      </svg>
    </section>
  );
}
