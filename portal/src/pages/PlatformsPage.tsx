import { useCallback, useEffect, useState, type FormEvent } from "react";
import {
  createPlatform,
  deletePlatform,
  listPlatforms,
  testPlatformConnection,
  updatePlatform,
} from "@ontology-evaluation/api/client";
import type {
  IntegrationMode,
  Platform,
  PlatformConnectionResult,
} from "@ontology-evaluation/api/types";
import {
  Activity,
  BookOpen,
  Code2,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { useTranslation } from "react-i18next";
import {
  Badge,
  ErrorAlert,
  IntegrationGuidePanel,
  Modal,
} from "@/components/ui/PageUi";
import { extractApiError, isHttpMode } from "@/lib/format";
import {
  ALL_INTEGRATION_MODES,
  getDefaultDemoBaseUrl,
} from "@/lib/integration-snippets";

export function PlatformsPage() {
  const { t } = useTranslation();

  const [items, setItems] = useState<Platform[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [showGuide, setShowGuide] = useState(true);

  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<Platform | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [mode, setMode] = useState<IntegrationMode>("http_sync");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [timeoutSeconds, setTimeoutSeconds] = useState("60");
  const [saving, setSaving] = useState(false);

  const [testingId, setTestingId] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<
    Record<string, PlatformConnectionResult>
  >({});
  const [codePlatform, setCodePlatform] = useState<Platform | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await listPlatforms({ limit: 200 });
      setItems(res.items ?? []);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreateModal = () => {
    setEditing(null);
    setName("");
    setDescription("");
    setMode("http_sync");
    setBaseUrl("");
    setApiKey("");
    setTimeoutSeconds("60");
    setModalOpen(true);
  };

  const openEditModal = (plat: Platform) => {
    setEditing(plat);
    setName(plat.name ?? "");
    setDescription(plat.description ?? "");
    setMode(plat.integrationMode ?? "http_sync");
    setBaseUrl(plat.baseUrl ?? "");
    setApiKey("");
    setTimeoutSeconds(String(plat.timeoutSeconds ?? 60));
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    setError(null);
    try {
      const parsedTimeout = Math.max(
        5,
        Math.min(1800, Number(timeoutSeconds) || 60),
      );
      if (editing?.id) {
        await updatePlatform(editing.id, {
          name: name.trim(),
          description: description.trim(),
          integrationMode: mode,
          baseUrl: isHttpMode(mode) ? baseUrl.trim() : "",
          ...(apiKey.trim() ? { apiKey: apiKey.trim() } : {}),
          timeoutSeconds: parsedTimeout,
        });
      } else {
        await createPlatform({
          name: name.trim(),
          description: description.trim() || undefined,
          integrationMode: mode,
          baseUrl: isHttpMode(mode) ? baseUrl.trim() : undefined,
          apiKey: apiKey.trim() || undefined,
          timeoutSeconds: parsedTimeout,
        });
      }
      setModalOpen(false);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async (plat: Platform) => {
    if (!plat.id) return;
    setTestingId(plat.id);
    try {
      const res = await testPlatformConnection(plat.id);
      setTestResults(prev => ({ ...prev, [plat.id!]: res }));
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setTestingId(null);
    }
  };

  const handleDelete = async (plat: Platform) => {
    if (!plat.id || !window.confirm(t("common.confirmDelete"))) return;
    try {
      await deletePlatform(plat.id);
      await load();
    } catch (err) {
      setError(extractApiError(err));
    }
  };

  return (
    <div className="oe-page">
      <div className="oe-page-header">
        <div>
          <h1 className="oe-page-title">{t("nav.platforms")}</h1>
          <p className="oe-page-subtitle">{t("platforms.subtitle")}</p>
        </div>
        <div className="oe-header-actions">
          <button
            className="oe-btn"
            onClick={() => setShowGuide(prev => !prev)}
            type="button"
          >
            <BookOpen size={14} />
            <span>
              {showGuide
                ? t("platforms.guideToggleShow")
                : t("platforms.guideToggleOpen")}
            </span>
          </button>
          <button
            className="oe-btn oe-btn-primary"
            onClick={openCreateModal}
            type="button"
          >
            <Plus size={15} />
            <span>{t("platforms.newBtn")}</span>
          </button>
        </div>
      </div>

      <ErrorAlert message={error} onDismiss={() => setError(null)} />

      <section className="oe-card">
        {loading ? (
          <div className="oe-muted">{t("common.loading")}</div>
        ) : items.length === 0 ? (
          <div className="oe-empty">{t("platforms.noPlatforms")}</div>
        ) : (
          <div className="oe-table-wrap">
            <table className="oe-table">
              <thead>
                <tr>
                  <th>{t("common.name")}</th>
                  <th>{t("platforms.modeLabel")}</th>
                  <th>{t("platforms.baseUrlLabel")}</th>
                  <th>{t("common.actions")}</th>
                </tr>
              </thead>
              <tbody>
                {items.map(plat => {
                  const probe = plat.id ? testResults[plat.id] : undefined;
                  const m = plat.integrationMode ?? "http_sync";
                  return (
                    <tr key={plat.id}>
                      <td>
                        <div style={{ fontWeight: 600 }}>{plat.name}</div>
                        {plat.description && (
                          <div className="oe-muted" style={{ fontSize: 12 }}>
                            {plat.description}
                          </div>
                        )}
                      </td>
                      <td>
                        <Badge tone="info">{t(`modes.${m}`)}</Badge>
                      </td>
                      <td>
                        {plat.baseUrl ? (
                          <span className="oe-mono">{plat.baseUrl}</span>
                        ) : (
                          <span className="oe-muted">—</span>
                        )}
                        {probe && (
                          <div style={{ marginTop: 4 }}>
                            <Badge tone={probe.ok ? "success" : "danger"}>
                              {probe.message}
                            </Badge>
                          </div>
                        )}
                      </td>
                      <td>
                        <div className="oe-inline-row">
                          {isHttpMode(m) && (
                            <button
                              className="oe-btn oe-btn-sm"
                              disabled={testingId === plat.id}
                              onClick={() => handleTest(plat)}
                              type="button"
                            >
                              <Activity size={12} />
                              <span>
                                {testingId === plat.id
                                  ? t("platforms.testing")
                                  : t("platforms.testBtn")}
                              </span>
                            </button>
                          )}
                          <button
                            className="oe-btn oe-btn-sm"
                            onClick={() => setCodePlatform(plat)}
                            type="button"
                          >
                            <Code2 size={12} />
                            <span>{t("platforms.codeBtn")}</span>
                          </button>
                          <button
                            className="oe-btn oe-btn-sm"
                            onClick={() => openEditModal(plat)}
                            type="button"
                          >
                            <Pencil size={12} />
                          </button>
                          <button
                            className="oe-btn oe-btn-sm oe-btn-danger"
                            onClick={() => handleDelete(plat)}
                            type="button"
                          >
                            <Trash2 size={12} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {showGuide && (
        <section className="oe-card">
          <div className="oe-card-header">
            <div>
              <h2 className="oe-card-title">{t("overview.integrationQuickRef")}</h2>
              <p className="oe-card-hint">{t("platforms.subtitle")}</p>
            </div>
          </div>
          <IntegrationGuidePanel />
        </section>
      )}

      {/* Create / Edit Platform Modal */}
      <Modal
        onClose={() => setModalOpen(false)}
        open={modalOpen}
        title={
          editing ? t("platforms.modalEditTitle") : t("platforms.modalCreateTitle")
        }
      >
        <form className="oe-form-grid" onSubmit={handleSave}>
          <div className="oe-field">
            <label className="oe-label" htmlFor="plat-name">
              {t("common.name")}
            </label>
            <input
              autoFocus
              className="oe-input"
              id="plat-name"
              maxLength={32}
              onChange={e => setName(e.target.value)}
              placeholder="e.g. DataArts-Ontology"
              required
              value={name}
            />
          </div>

          <div className="oe-field">
            <label className="oe-label" htmlFor="plat-mode">
              {t("platforms.modeLabel")}
            </label>
            <select
              className="oe-select"
              id="plat-mode"
              onChange={e => setMode(e.target.value as IntegrationMode)}
              value={mode}
            >
              {ALL_INTEGRATION_MODES.map(m => (
                <option key={m} value={m}>
                  {t(`modes.${m}`)}
                </option>
              ))}
            </select>
            <span className="oe-muted" style={{ fontSize: 12 }}>
              {t(`modeHints.${mode}`)}
            </span>
          </div>

          {isHttpMode(mode) && (
            <>
              <div className="oe-field">
                <div
                  className="oe-inline-row"
                  style={{ justifyContent: "space-between" }}
                >
                  <label className="oe-label" htmlFor="plat-url">
                    {t("platforms.baseUrlLabel")}
                  </label>
                  <button
                    className="oe-link-text"
                    onClick={() => setBaseUrl(getDefaultDemoBaseUrl(mode))}
                    type="button"
                  >
                    {t("platforms.fillDemoUrl")}
                  </button>
                </div>
                <input
                  className="oe-input oe-mono"
                  id="plat-url"
                  onChange={e => setBaseUrl(e.target.value)}
                  placeholder={t("platforms.baseUrlPlaceholder")}
                  required
                  value={baseUrl}
                />
              </div>

              <div className="oe-field">
                <label className="oe-label" htmlFor="plat-key">
                  {t("platforms.apiKeyLabel")}
                </label>
                <input
                  className="oe-input"
                  id="plat-key"
                  onChange={e => setApiKey(e.target.value)}
                  placeholder={
                    editing?.hasApiKey
                      ? t("platforms.apiKeyKeepPlaceholder")
                      : t("platforms.apiKeyPlaceholder")
                  }
                  type="password"
                  value={apiKey}
                />
              </div>

              <div className="oe-field">
                <label className="oe-label" htmlFor="plat-timeout">
                  {t("platforms.timeoutLabel")}
                </label>
                <input
                  className="oe-input"
                  id="plat-timeout"
                  max={1800}
                  min={5}
                  onChange={e => setTimeoutSeconds(e.target.value)}
                  type="number"
                  value={timeoutSeconds}
                />
              </div>
            </>
          )}

          <div className="oe-field">
            <label className="oe-label" htmlFor="plat-desc">
              {t("common.description")} ({t("common.optional")})
            </label>
            <textarea
              className="oe-textarea"
              id="plat-desc"
              maxLength={1024}
              onChange={e => setDescription(e.target.value)}
              value={description}
            />
          </div>

          <div className="oe-modal-foot">
            <button
              className="oe-btn"
              onClick={() => setModalOpen(false)}
              type="button"
            >
              {t("common.cancel")}
            </button>
            <button
              className="oe-btn oe-btn-primary"
              disabled={
                saving || !name.trim() || (isHttpMode(mode) && !baseUrl.trim())
              }
              type="submit"
            >
              {t("common.save")}
            </button>
          </div>
        </form>
      </Modal>

      {/* Platform-Specific Integration Code Modal */}
      <Modal
        onClose={() => setCodePlatform(null)}
        open={Boolean(codePlatform)}
        title={`${codePlatform?.name ?? ""} — ${t(`modes.${codePlatform?.integrationMode ?? "http_sync"}`)}`}
        wide
      >
        {codePlatform && (
          <IntegrationGuidePanel
            baseUrl={codePlatform.baseUrl || undefined}
            lockedMode={codePlatform.integrationMode ?? "http_sync"}
          />
        )}
      </Modal>
    </div>
  );
}
