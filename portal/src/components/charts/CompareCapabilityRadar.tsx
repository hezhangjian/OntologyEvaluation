import { useMemo, useState } from "react";
import type { ComparedReportColumn } from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { localizeDimensionLabel } from "@/lib/category-i18n";
import {
  buildRadarDataset,
  computeRadarPoint,
  computeRadarPolygonPoints,
} from "@/lib/radar-chart";

const RINGS = [0.25, 0.5, 0.75, 1.0];

function truncateAxisLabel(label: string, maxLen = 18): string {
  const clean = label.replace(/_/g, " ");
  return clean.length > maxLen ? `${clean.slice(0, maxLen - 1)}…` : clean;
}

export function CompareCapabilityRadar({
  columns,
}: {
  columns: readonly ComparedReportColumn[];
}) {
  const { t, i18n } = useTranslation();
  const catData = useMemo(
    () => buildRadarDataset(columns, "category"),
    [columns],
  );
  const diffData = useMemo(
    () => buildRadarDataset(columns, "difficulty"),
    [columns],
  );

  const hasCat = catData.axes.length >= 3;
  const hasDiff = diffData.axes.length >= 3;

  const [dimension, setDimension] = useState<"category" | "difficulty">(
    hasCat ? "category" : "difficulty",
  );
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  if (!hasCat && !hasDiff) return null;

  const activeDimension =
    dimension === "category" && hasCat
      ? "category"
      : dimension === "difficulty" && hasDiff
        ? "difficulty"
        : hasCat
          ? "category"
          : "difficulty";

  const data = activeDimension === "category" ? catData : diffData;
  const cx = 230;
  const cy = 140;
  const radius = 86;
  const axisCount = data.axes.length;

  return (
    <section className="oe-card">
      <div
        className="oe-card-header"
        style={{ marginBottom: 10, flexWrap: "wrap", gap: 8 }}
      >
        <div>
          <h2 className="oe-card-title">{t("reports.radarTitle")}</h2>
          <p className="oe-card-hint">{t("reports.radarHint")}</p>
        </div>

        {hasCat && hasDiff && (
          <div className="oe-tabs" style={{ marginBottom: 0 }}>
            <button
              className={
                activeDimension === "category" ? "oe-tab is-active" : "oe-tab"
              }
              onClick={() => setDimension("category")}
              type="button"
            >
              {t("reports.radarByCategory")}
            </button>
            <button
              className={
                activeDimension === "difficulty" ? "oe-tab is-active" : "oe-tab"
              }
              onClick={() => setDimension("difficulty")}
              type="button"
            >
              {t("reports.radarByDifficulty")}
            </button>
          </div>
        )}
      </div>

      <div
        style={{
          display: "grid",
          gridTemplateColumns: "minmax(300px, 460px) 1fr",
          gap: 18,
          alignItems: "center",
        }}
      >
        <svg
          aria-label={t("reports.radarTitle")}
          role="img"
          style={{ width: "100%", height: "auto", maxHeight: 280 }}
          viewBox="0 0 460 280"
        >
          {RINGS.map((ring) => (
            <polygon
              fill="none"
              key={ring}
              points={computeRadarPolygonPoints(
                cx,
                cy,
                radius,
                Array.from({ length: axisCount }, () => ring),
              )}
              stroke="var(--border-subtle)"
              strokeDasharray={ring < 1 ? "3 3" : undefined}
              strokeWidth={1}
            />
          ))}

          {[0.5, 1.0].map((ring) => (
            <text
              fill="var(--text-muted)"
              fontSize="9.5"
              key={`tick-${ring}`}
              textAnchor="start"
              x={cx + 4}
              y={cy - radius * ring + 3}
            >
              {Math.round(ring * 100)}%
            </text>
          ))}

          {data.axes.map((axis, idx) => {
            const outer = computeRadarPoint(cx, cy, radius, idx, axisCount, 1);
            const labelPt = computeRadarPoint(
              cx,
              cy,
              radius + 16,
              idx,
              axisCount,
              1,
            );
            const anchor =
              Math.abs(labelPt.x - cx) < 10
                ? "middle"
                : labelPt.x > cx
                  ? "start"
                  : "end";
            return (
              <g key={axis}>
                <line
                  stroke="var(--border-subtle)"
                  strokeWidth={1}
                  x1={cx}
                  x2={outer.x}
                  y1={cy}
                  y2={outer.y}
                />
                <text
                  fill="var(--text-primary)"
                  fontSize="11"
                  fontWeight={500}
                  textAnchor={anchor}
                  x={labelPt.x}
                  y={labelPt.y + 3}
                >
                  {truncateAxisLabel(
                    localizeDimensionLabel(axis, i18n.language),
                  )}
                </text>
              </g>
            );
          })}

          {data.series.map((series) => {
            const isDimmed = hoveredId !== null && hoveredId !== series.reportId;
            return (
              <g
                key={series.reportId}
                style={{
                  opacity: isDimmed ? 0.2 : 1,
                  transition: "opacity 160ms ease",
                }}
              >
                <polygon
                  fill={series.color}
                  fillOpacity={0.16}
                  points={computeRadarPolygonPoints(
                    cx,
                    cy,
                    radius,
                    series.values,
                  )}
                  stroke={series.color}
                  strokeWidth={2}
                />
                {series.values.map((val, idx) => {
                  const pt = computeRadarPoint(
                    cx,
                    cy,
                    radius,
                    idx,
                    axisCount,
                    val,
                  );
                  return (
                    <circle
                      cx={pt.x}
                      cy={pt.y}
                      fill={series.color}
                      key={`${series.reportId}-${idx}`}
                      r={3.2}
                      stroke="var(--surface-canvas)"
                      strokeWidth={1.2}
                    >
                      <title>
                        {`${series.name} · ${localizeDimensionLabel(data.axes[idx], i18n.language)}: ${(val * 100).toFixed(1)}%`}
                      </title>
                    </circle>
                  );
                })}
              </g>
            );
          })}
        </svg>

        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {data.series.map((series) => {
            const avg =
              series.values.length > 0
                ? series.values.reduce((a, b) => a + b, 0) /
                  series.values.length
                : 0;
            const active = hoveredId === series.reportId;
            return (
              <div
                key={series.reportId}
                onMouseEnter={() => setHoveredId(series.reportId)}
                onMouseLeave={() => setHoveredId(null)}
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  padding: "7px 11px",
                  borderRadius: 8,
                  border: active
                    ? `1.5px solid ${series.color}`
                    : "1px solid var(--border-subtle)",
                  background: "var(--surface-sidebar)",
                  cursor: "default",
                  fontSize: 12.5,
                }}
              >
                <div className="oe-inline-row" style={{ gap: 8 }}>
                  <span
                    style={{
                      width: 10,
                      height: 10,
                      borderRadius: "50%",
                      background: series.color,
                      flexShrink: 0,
                    }}
                  />
                  <span style={{ fontWeight: 600 }}>{series.name}</span>
                </div>
                <span className="oe-mono oe-muted" style={{ fontSize: 12 }}>
                  {t("reports.avgScoreLabel")} {(avg * 100).toFixed(1)}%
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
