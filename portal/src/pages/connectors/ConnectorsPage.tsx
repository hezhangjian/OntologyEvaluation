import { useCallback, useEffect, useState } from "react";
import { ApiError, listConnectors } from "@ontology-evaluation/api/client";
import type { Connector } from "@ontology-evaluation/api/types";
import { Plug } from "lucide-react";
import { useTranslation } from "react-i18next";
import "./ConnectorsPage.css";

function extractErrorMessage(error: unknown, fallback: string): string {
  if (
    error instanceof ApiError &&
    error.data &&
    typeof error.data === "object" &&
    "message" in error.data &&
    typeof error.data.message === "string"
  ) {
    return error.data.message;
  }
  return fallback;
}

export function ConnectorsPage() {
  const { t } = useTranslation();
  const [items, setItems] = useState<Connector[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadConnectors = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const page = await listConnectors();
      const nextItems = page.items ?? [];
      setItems(nextItems);
      setTotal(page.total ?? nextItems.length);
    } catch (err) {
      setError(extractErrorMessage(err, t("connectors.loadError")));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void loadConnectors();
  }, [loadConnectors]);

  return (
    <div className="connectors-page">
      <div className="connectors-toolbar">
        <span className="connectors-count">
          {!loading ? t("connectors.count", { count: total }) : ""}
        </span>
      </div>

      {error && (
        <div className="connectors-error" role="alert">
          <span>{error}</span>
          <button
            className="connectors-btn connectors-btn-secondary"
            onClick={() => void loadConnectors()}
            type="button"
          >
            {t("connectors.retry")}
          </button>
        </div>
      )}

      {loading ? (
        <div className="connectors-state">{t("connectors.loading")}</div>
      ) : items.length === 0 ? (
        <div className="connectors-empty">
          <span>{t("connectors.empty")}</span>
        </div>
      ) : (
        <ul className="connectors-grid">
          {items.map((connector) => (
            <li className="connector-card" key={connector.id}>
              <div className="connector-card-header">
                <div className="connector-card-identity">
                  <span className="connector-card-icon">
                    <Plug aria-hidden="true" size={15} />
                  </span>
                  <span className="connector-card-name" title={connector.name}>
                    {connector.name}
                  </span>
                </div>
                {connector.id && (
                  <code className="connector-card-id">{connector.id}</code>
                )}
              </div>

              <p
                className={
                  connector.description
                    ? "connector-card-desc"
                    : "connector-card-desc is-empty"
                }
              >
                {connector.description || t("connectors.noDescription")}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
