import type {
  OntologyGraphEdge,
  OntologyGraphNode,
} from "@ontology-evaluation/api/types";
import { useTranslation } from "react-i18next";
import { Badge } from "@/components/ui/PageUi";

interface OntologyNodeInspectorProps {
  selectedNode: OntologyGraphNode | null;
  outgoing: readonly OntologyGraphEdge[];
  incoming: readonly OntologyGraphEdge[];
  onSelectNode: (nodeId: string | null) => void;
}

export function OntologyNodeInspector({
  selectedNode,
  outgoing,
  incoming,
  onSelectNode,
}: OntologyNodeInspectorProps) {
  const { t } = useTranslation();

  return (
    <div className="og-inspector">
      <h4 className="og-inspector-title">
        {t("ontology.nodeDetails", "Entity Inspector")}
      </h4>
      {selectedNode ? (
        <>
          <div className="oe-inline-row">
            <Badge
              tone={
                selectedNode.kind === "class"
                  ? "info"
                  : selectedNode.kind === "table"
                    ? "success"
                    : "neutral"
              }
            >
              {selectedNode.kind}
            </Badge>
            <span className="oe-mono" style={{ fontSize: 11.5 }}>
              {selectedNode.id}
            </span>
          </div>
          <strong style={{ fontSize: 14 }}>
            {selectedNode.label || selectedNode.id}
          </strong>
          {selectedNode.description && (
            <p className="og-inspector-empty" style={{ margin: 0 }}>
              {selectedNode.description}
            </p>
          )}
          <div className="oe-muted" style={{ fontSize: 12 }}>
            {t("ontology.properties", "Properties")}:{" "}
            {selectedNode.propertyCount ?? 0} ·{" "}
            {t("ontology.instances", "Instances")}:{" "}
            {selectedNode.instanceCount ?? 0}
          </div>

          {outgoing.length > 0 && (
            <div>
              <div className="og-kpi-label" style={{ marginBottom: 4 }}>
                {t("ontology.outgoing", "Outgoing Relations")}
              </div>
              <ul className="og-rel-list">
                {outgoing.map((e, idx) => (
                  <li key={`out-${idx}`} className="og-rel-item">
                    <span>{e.label}</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(e.target ?? null)}
                    >
                      → {e.target}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {incoming.length > 0 && (
            <div>
              <div className="og-kpi-label" style={{ marginBottom: 4 }}>
                {t("ontology.incoming", "Incoming Relations")}
              </div>
              <ul className="og-rel-list">
                {incoming.map((e, idx) => (
                  <li key={`in-${idx}`} className="og-rel-item">
                    <span>{e.label}</span>
                    <button
                      type="button"
                      onClick={() => onSelectNode(e.source ?? null)}
                    >
                      ← {e.source}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      ) : (
        <p className="og-inspector-empty">
          {t(
            "ontology.clickNodeHint",
            "Click any class, table, or instance node on the graph to highlight its neighborhood and inspect properties and relations.",
          )}
        </p>
      )}
    </div>
  );
}
