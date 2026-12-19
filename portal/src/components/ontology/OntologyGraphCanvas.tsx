import type { RefObject } from "react";
import type {
  OntologyGraphEdge,
  OntologyGraphNode,
} from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import {
  type PositionedNode,
  edgeColor,
  nodeColors,
  truncateLabel,
} from "@/lib/ontology-graph-layout";

interface OntologyGraphCanvasProps {
  svgRef: RefObject<SVGSVGElement | null>;
  layout: {
    positioned: Map<string, PositionedNode<OntologyGraphNode>>;
    width: number;
    height: number;
  };
  zoom: number;
  visibleNodes: OntologyGraphNode[];
  visibleEdges: OntologyGraphEdge[];
  selectedNodeId: string | null;
  neighborSet: Set<string> | null;
  focusNeighborhood: boolean;
  searchMatches: Set<string> | null;
  showEdgeLabels: boolean;
  onSelectNode: (nodeId: string | null) => void;
}

const ARROW_MARKER_COLORS = [
  ["subClassOf", "#7c3aed"],
  ["objectProperty", "#2563eb"],
  ["foreignKey", "#0d9488"],
  ["instanceOf", "#64748b"],
  ["relation", "#059669"],
] as const;

export function OntologyGraphCanvas({
  svgRef,
  layout,
  zoom,
  visibleNodes,
  visibleEdges,
  selectedNodeId,
  neighborSet,
  focusNeighborhood,
  searchMatches,
  showEdgeLabels,
  onSelectNode,
}: OntologyGraphCanvasProps) {
  const { t } = useTranslation();

  return (
    <div className="og-canvas-wrap">
      {visibleNodes.length === 0 ? (
        <div className="oe-empty">
          {t(
            "ontology.noNodes",
            "No ontology classes or schema tables detected.",
          )}
        </div>
      ) : (
        <svg
          ref={svgRef}
          xmlns="http://www.w3.org/2000/svg"
          className="og-svg"
          width={layout.width * zoom}
          height={layout.height * zoom}
          viewBox={`0 0 ${layout.width} ${layout.height}`}
          onClick={() => onSelectNode(null)}
        >
          <defs>
            {ARROW_MARKER_COLORS.map(([kind, color]) => (
              <marker
                key={kind}
                id={`og-arrow-${kind}`}
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill={color} />
              </marker>
            ))}
          </defs>

          {visibleEdges.map((edge, idx) => {
            const src = edge.source
              ? layout.positioned.get(edge.source)
              : undefined;
            const dst = edge.target
              ? layout.positioned.get(edge.target)
              : undefined;
            if (!src || !dst) return null;

            const x1 = src.x + src.width / 2;
            const y1 = src.y + src.height / 2;
            const x2 = dst.x + dst.width / 2;
            const y2 = dst.y + dst.height / 2;

            const dx = x2 - x1;
            const dy = y2 - y1;
            const dist = Math.hypot(dx, dy) || 1;
            const endOffset = 28;
            const ex = x2 - (dx / dist) * endOffset;
            const ey = y2 - (dy / dist) * endOffset;
            const sx = x1 + (dx / dist) * 24;
            const sy = y1 + (dy / dist) * 24;

            // Curve slightly so bidirectional or parallel edges remain readable
            const curveOffset = Math.abs(dy) < 10 ? -64 : 18;
            const cx = (sx + ex) / 2 - (dy / dist) * curveOffset;
            const cy = (sy + ey) / 2 + (dx / dist) * curveOffset;

            const isDimmed =
              selectedNodeId !== null &&
              edge.source !== selectedNodeId &&
              edge.target !== selectedNodeId;
            const color = edgeColor(edge.kind);
            const dashed =
              edge.kind === "subClassOf" || edge.kind === "instanceOf";

            return (
              <g
                key={`${edge.source}-${edge.target}-${edge.label}-${idx}`}
                className={`og-edge ${isDimmed ? "dimmed" : ""}`}
              >
                <path
                  d={`M ${sx} ${sy} Q ${cx} ${cy} ${ex} ${ey}`}
                  fill="none"
                  stroke={color}
                  strokeWidth={1.6}
                  strokeDasharray={dashed ? "5 4" : undefined}
                  markerEnd={`url(#og-arrow-${edge.kind ?? "relation"})`}
                />
                {showEdgeLabels && edge.label && (() => {
                  const lx = (sx + 2 * cx + ex) / 4;
                  const ly =
                    (sy + 2 * cy + ey) / 4 -
                    (Math.abs(dy) < 10 ? 8 : 4);
                  const shortLbl = truncateLabel(edge.label, 14);
                  const pillW = Math.max(38, shortLbl.length * 6.4 + 10);
                  return (
                    <g>
                      <rect
                        x={lx - pillW / 2}
                        y={ly - 10}
                        width={pillW}
                        height={14}
                        rx={4}
                        fill="var(--surface-canvas, #ffffff)"
                        fillOpacity={0.86}
                      />
                      <text
                        x={lx}
                        y={ly}
                        textAnchor="middle"
                        fontSize={10}
                        fill="var(--text-muted, #64748b)"
                      >
                        {shortLbl}
                      </text>
                    </g>
                  );
                })()}
              </g>
            );
          })}

          {visibleNodes.map((node) => {
            if (!node.id) return null;
            const pos = layout.positioned.get(node.id);
            if (!pos) return null;
            const palette = nodeColors(node.kind);
            const isSelected = selectedNodeId === node.id;
            const isDimmedBySelection =
              !focusNeighborhood &&
              neighborSet !== null &&
              !neighborSet.has(node.id);
            const isDimmedBySearch =
              searchMatches !== null && !searchMatches.has(node.id);
            const isDimmed = isDimmedBySelection || isDimmedBySearch;

            return (
              <g
                key={node.id}
                className={`og-node ${isDimmed ? "dimmed" : ""}`}
                transform={`translate(${pos.x}, ${pos.y})`}
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectNode(selectedNodeId === node.id ? null : (node.id ?? null));
                }}
              >
                <rect
                  width={pos.width}
                  height={pos.height}
                  rx={node.kind === "instance" ? 20 : 10}
                  fill={palette.fill}
                  stroke={palette.stroke}
                  strokeWidth={isSelected ? 2.6 : 1.4}
                />
                <text
                  x={pos.width / 2}
                  y={19}
                  textAnchor="middle"
                  fontSize={12}
                  fontWeight={600}
                  fill="var(--text-primary, #111827)"
                >
                  {truncateLabel(node.label || node.id, 18)}
                </text>
                <text
                  x={pos.width / 2}
                  y={34}
                  textAnchor="middle"
                  fontSize={9.5}
                  fill="var(--text-muted, #64748b)"
                >
                  {palette.badge}
                  {(node.propertyCount ?? 0) > 0
                    ? ` · ${node.propertyCount}p`
                    : ""}
                  {(node.instanceCount ?? 0) > 0
                    ? ` · ${node.instanceCount}i`
                    : ""}
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}
