export interface RadarBreakdownEntry {
  label?: string;
  key?: string;
  total?: number;
  afterAccuracy?: number;
}

export interface RadarColumnInput {
  reportId?: string;
  name?: string;
  summary?: {
    categoryBreakdown?: RadarBreakdownEntry[];
    difficultyBreakdown?: RadarBreakdownEntry[];
  };
}

export interface RadarSeries {
  reportId: string;
  name: string;
  color: string;
  values: number[];
}

export interface RadarChartData {
  axes: string[];
  series: RadarSeries[];
}

export const RADAR_PALETTE = [
  "#2563eb",
  "#16a34a",
  "#d97706",
  "#7c3aed",
  "#e11d48",
  "#0891b2",
] as const;

export function buildRadarDataset(
  columns: readonly RadarColumnInput[],
  dimension: "category" | "difficulty",
  maxAxes = 8,
): RadarChartData {
  const axisTotals = new Map<string, number>();

  for (const col of columns) {
    const breakdown =
      dimension === "category"
        ? col.summary?.categoryBreakdown
        : col.summary?.difficultyBreakdown;
    for (const item of breakdown ?? []) {
      const axisName = (item.label ?? item.key ?? "").trim();
      if (!axisName) continue;
      axisTotals.set(
        axisName,
        (axisTotals.get(axisName) ?? 0) + (item.total ?? 1),
      );
    }
  }

  const axes = [...axisTotals.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, maxAxes)
    .map(([axisName]) => axisName);

  const series: RadarSeries[] = columns.map((col, idx) => {
    const breakdown =
      dimension === "category"
        ? col.summary?.categoryBreakdown
        : col.summary?.difficultyBreakdown;
    const byAxis = new Map<string, number>();
    for (const item of breakdown ?? []) {
      const axisName = (item.label ?? item.key ?? "").trim();
      if (axisName) {
        byAxis.set(axisName, clamp01(item.afterAccuracy ?? 0));
      }
    }
    return {
      reportId: col.reportId || `report-${idx}`,
      name: col.name || `Report ${idx + 1}`,
      color: RADAR_PALETTE[idx % RADAR_PALETTE.length]!,
      values: axes.map((axis) => byAxis.get(axis) ?? 0),
    };
  });

  return { axes, series };
}

export function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export function computeRadarPoint(
  cx: number,
  cy: number,
  radius: number,
  axisIndex: number,
  axisCount: number,
  normalizedValue: number,
): { x: number; y: number } {
  const angle =
    -Math.PI / 2 + (2 * Math.PI * axisIndex) / Math.max(1, axisCount);
  const r = radius * clamp01(normalizedValue);
  return {
    x: Number((cx + r * Math.cos(angle)).toFixed(2)),
    y: Number((cy + r * Math.sin(angle)).toFixed(2)),
  };
}

export function computeRadarPolygonPoints(
  cx: number,
  cy: number,
  radius: number,
  values: readonly number[],
): string {
  const count = values.length;
  return values
    .map((val, idx) => {
      const pt = computeRadarPoint(cx, cy, radius, idx, count, val);
      return `${pt.x},${pt.y}`;
    })
    .join(" ");
}
