export interface LayoutNodeInput {
  id?: string;
  label?: string;
  kind?: string;
  parentId?: string | null;
}

export interface LayoutEdgeInput {
  source?: string;
  target?: string;
  kind?: string;
}

export interface PositionedNode<T extends LayoutNodeInput = LayoutNodeInput> {
  node: T;
  x: number;
  y: number;
  width: number;
  height: number;
}

export const NODE_WIDTH = 152;
export const NODE_HEIGHT = 44;

export function computeGraphLayout<T extends LayoutNodeInput>(
  nodes: readonly T[],
  edges: readonly LayoutEdgeInput[],
): { positioned: Map<string, PositionedNode<T>>; width: number; height: number } {
  const positioned = new Map<string, PositionedNode<T>>();
  if (nodes.length === 0) {
    return { positioned, width: 720, height: 380 };
  }

  const nodeMap = new Map<string, T>();
  for (const n of nodes) {
    if (n.id) nodeMap.set(n.id, n);
  }

  // Compute topological depth for classes/tables via subClassOf edges
  const parentMap = new Map<string, string>();
  for (const e of edges) {
    if (e.kind === "subClassOf" && e.source && e.target && nodeMap.has(e.target)) {
      parentMap.set(e.source, e.target);
    }
  }

  const depthMemo = new Map<string, number>();
  const getDepth = (id: string, seen: Set<string>): number => {
    const cached = depthMemo.get(id);
    if (cached !== undefined) return cached;
    if (seen.has(id)) return 0;
    const node = nodeMap.get(id);
    if (!node) return 0;
    if (node.kind === "instance") {
      return -1;
    }
    const parent = parentMap.get(id);
    if (!parent) {
      depthMemo.set(id, 0);
      return 0;
    }
    seen.add(id);
    const d = 1 + getDepth(parent, seen);
    depthMemo.set(id, d);
    return d;
  };

  let maxPrimaryDepth = 0;
  const rows = new Map<number, T[]>();
  const instances: T[] = [];

  for (const n of nodes) {
    if (!n.id) continue;
    if (n.kind === "instance") {
      instances.push(n);
      continue;
    }
    const d = getDepth(n.id, new Set());
    maxPrimaryDepth = Math.max(maxPrimaryDepth, d);
    const bucket = rows.get(d) ?? [];
    bucket.push(n);
    rows.set(d, bucket);
  }

  // Split wide primary rows cleanly so large graphs wrap into balanced rows
  const finalRows: T[][] = [];
  const maxPerRow = 5;
  for (let d = 0; d <= maxPrimaryDepth; d += 1) {
    const bucket = rows.get(d) ?? [];
    for (let i = 0; i < bucket.length; i += maxPerRow) {
      finalRows.push(bucket.slice(i, i + maxPerRow));
    }
  }
  if (instances.length > 0) {
    instances.sort((a, b) =>
      (a.parentId ?? "").localeCompare(b.parentId ?? ""),
    );
    for (let i = 0; i < instances.length; i += maxPerRow) {
      finalRows.push(instances.slice(i, i + maxPerRow));
    }
  }

  // Compute row width first so compact graphs leave generous room for edge labels
  const widestCount = Math.max(1, ...finalRows.map((r) => r.length));
  const hGap = widestCount <= 3 ? 96 : 76;
  const vGap = 104;
  const padX = 56;
  const padY = 56;

  const canvasWidth = Math.max(
    720,
    padX * 2 + widestCount * NODE_WIDTH + Math.max(0, widestCount - 1) * hGap,
  );
  const canvasHeight = Math.max(
    380,
    padY * 2 + finalRows.length * NODE_HEIGHT + Math.max(0, finalRows.length - 1) * vGap,
  );

  finalRows.forEach((row, rowIdx) => {
    const rowWidth =
      row.length * NODE_WIDTH + Math.max(0, row.length - 1) * hGap;
    const startX = (canvasWidth - rowWidth) / 2;
    const y = padY + rowIdx * (NODE_HEIGHT + vGap);
    row.forEach((node, colIdx) => {
      if (!node.id) return;
      positioned.set(node.id, {
        node,
        x: startX + colIdx * (NODE_WIDTH + hGap),
        y,
        width: NODE_WIDTH,
        height: NODE_HEIGHT,
      });
    });
  });

  return { positioned, width: canvasWidth, height: canvasHeight };
}

export function edgeColor(kind?: string): string {
  switch (kind) {
    case "subClassOf":
      return "#7c3aed";
    case "objectProperty":
      return "#2563eb";
    case "foreignKey":
      return "#0d9488";
    case "instanceOf":
      return "#64748b";
    default:
      return "#059669";
  }
}

export function nodeColors(kind?: string): {
  fill: string;
  stroke: string;
  badge: string;
} {
  if (kind === "table") {
    return {
      fill: "rgba(13, 148, 136, 0.14)",
      stroke: "#0d9488",
      badge: "TABLE",
    };
  }
  if (kind === "instance") {
    return {
      fill: "rgba(100, 116, 139, 0.12)",
      stroke: "#64748b",
      badge: "INST",
    };
  }
  return {
    fill: "rgba(37, 99, 235, 0.14)",
    stroke: "#2563eb",
    badge: "CLASS",
  };
}

export function truncateLabel(text: string, maxLen = 19): string {
  if (text.length <= maxLen) return text;
  return `${text.slice(0, maxLen - 1)}…`;
}
