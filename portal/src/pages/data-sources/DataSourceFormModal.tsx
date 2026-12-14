import { useMemo, useState, type FormEvent } from "react";
import {
  createDataSource,
  testDataSourceConnection,
  updateDataSource,
} from "@ontology-evaluation/api/client";
import { DataSourceType, type DataSource } from "@ontology-evaluation/api/types";
import { CheckCircle2, Eye, EyeOff, PlugZap, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select, type SelectOption } from "@/components/select/Select";
import {
  defaultPortForType,
  defaultUsernamePlaceholder,
  extractDataSourceApiError,
  isValidHostInput,
  parsePortInput,
} from "./data-source-utils";

interface RelationalFormFields {
  host: string;
  port: string;
  database: string;
  username: string;
  password: string;
  passwordConfigured: boolean;
  passwordMasked: string;
  clearPassword: boolean;
}

interface DataSourceFormState {
  name: string;
  description: string;
  type: DataSourceType;
  postgresql: RelationalFormFields;
  mysql: RelationalFormFields;
}

export interface DataSourceFormModalProps {
  initial?: DataSource | null;
  onClose: () => void;
  onSaved: () => Promise<void> | void;
}

const EMPTY_RELATIONAL_FIELDS: RelationalFormFields = {
  host: "",
  port: "",
  database: "",
  username: "",
  password: "",
  passwordConfigured: false,
  passwordMasked: "",
  clearPassword: false,
};

function buildInitialState(initial?: DataSource | null): DataSourceFormState {
  if (!initial) {
    return {
      name: "",
      description: "",
      type: DataSourceType.postgresql,
      postgresql: { ...EMPTY_RELATIONAL_FIELDS },
      mysql: { ...EMPTY_RELATIONAL_FIELDS },
    };
  }

  return {
    name: initial.name ?? "",
    description: initial.description ?? "",
    type: initial.type ?? DataSourceType.postgresql,
    postgresql: initial.postgresqlConfig
      ? {
          host: initial.postgresqlConfig.host ?? "",
          port:
            initial.postgresqlConfig.port !== undefined
              ? String(initial.postgresqlConfig.port)
              : "",
          database: initial.postgresqlConfig.database ?? "",
          username: initial.postgresqlConfig.username ?? "",
          password: "",
          passwordConfigured: Boolean(
            initial.postgresqlConfig.passwordConfigured,
          ),
          passwordMasked: initial.postgresqlConfig.passwordMasked ?? "",
          clearPassword: false,
        }
      : { ...EMPTY_RELATIONAL_FIELDS },
    mysql: initial.mysqlConfig
      ? {
          host: initial.mysqlConfig.host ?? "",
          port:
            initial.mysqlConfig.port !== undefined
              ? String(initial.mysqlConfig.port)
              : "",
          database: initial.mysqlConfig.database ?? "",
          username: initial.mysqlConfig.username ?? "",
          password: "",
          passwordConfigured: Boolean(initial.mysqlConfig.passwordConfigured),
          passwordMasked: initial.mysqlConfig.passwordMasked ?? "",
          clearPassword: false,
        }
      : { ...EMPTY_RELATIONAL_FIELDS },
  };
}

export function DataSourceFormModal({
  initial = null,
  onClose,
  onSaved,
}: DataSourceFormModalProps) {
  const { t } = useTranslation();
  const [form, setForm] = useState<DataSourceFormState>(() =>
    buildInitialState(initial),
  );
  const [revealed, setRevealed] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [testPassed, setTestPassed] = useState(false);

  const busy = saving || testing;
  const activeKey = form.type === DataSourceType.mysql ? "mysql" : "postgresql";
  const activeFields = form[activeKey];

  const typeOptions = useMemo<readonly SelectOption<DataSourceType>[]>(
    () => [
      {
        label: t("dataSources.types.postgresql"),
        value: DataSourceType.postgresql,
      },
      {
        label: t("dataSources.types.mysql"),
        value: DataSourceType.mysql,
      },
    ],
    [t],
  );

  const updateActiveFields = (patch: Partial<RelationalFormFields>) => {
    setFormError(null);
    setTestPassed(false);
    setForm((prev) => ({
      ...prev,
      [activeKey]: {
        ...prev[activeKey],
        ...patch,
      },
    }));
  };

  const validateConnectionInputs = (): {
    host: string;
    port: number;
    database: string;
    username: string;
    password: string;
  } | null => {
    const host = activeFields.host.trim();
    if (!host) {
      setFormError(t("dataSources.hostRequired"));
      return null;
    }
    if (!isValidHostInput(host)) {
      setFormError(t("dataSources.hostInvalid"));
      return null;
    }

    const port = parsePortInput(
      activeFields.port,
      defaultPortForType(form.type),
    );
    if (port === null) {
      setFormError(t("dataSources.portInvalid"));
      return null;
    }

    const database = activeFields.database.trim();
    if (!database) {
      setFormError(t("dataSources.databaseRequired"));
      return null;
    }

    const username = activeFields.username.trim();
    if (!username) {
      setFormError(t("dataSources.usernameRequired"));
      return null;
    }

    return {
      host,
      port,
      database,
      username,
      password: activeFields.password.trim(),
    };
  };

  const handleTestConnection = async () => {
    if (busy) {
      return;
    }

    const validated = validateConnectionInputs();
    if (!validated) {
      return;
    }

    const initialConfig =
      initial?.type === DataSourceType.mysql
        ? initial.mysqlConfig
        : initial?.postgresqlConfig;
    const initialPort =
      initialConfig?.port ??
      (initial?.type ? defaultPortForType(initial.type) : undefined);
    const sameStoredEndpoint =
      Boolean(initial?.id) &&
      initial?.type === form.type &&
      (initialConfig?.host ?? "").toLowerCase() ===
        validated.host.toLowerCase() &&
      initialPort === validated.port;

    const wantsStoredPassword =
      activeFields.passwordConfigured &&
      !activeFields.clearPassword &&
      validated.password.length === 0;

    if (wantsStoredPassword && !sameStoredEndpoint) {
      setTestPassed(false);
      setFormError(t("dataSources.passwordRequiredAfterEndpointChange"));
      return;
    }

    setTesting(true);
    setFormError(null);
    setTestPassed(false);

    const configPayload = {
      host: validated.host,
      port: validated.port,
      database: validated.database,
      username: validated.username,
      ...(validated.password ? { password: validated.password } : {}),
    };

    try {
      await testDataSourceConnection({
        type: form.type,
        ...(initial?.id && wantsStoredPassword && sameStoredEndpoint
          ? { dataSourceId: initial.id, useStoredPassword: true }
          : { useStoredPassword: false }),
        ...(form.type === DataSourceType.postgresql
          ? { postgresqlConfig: configPayload }
          : { mysqlConfig: configPayload }),
      });
      setTestPassed(true);
    } catch (err) {
      setFormError(extractDataSourceApiError(err, t("dataSources.testError")));
    } finally {
      setTesting(false);
    }
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (busy) {
      return;
    }

    const name = form.name.trim();
    if (!name) {
      setFormError(t("dataSources.nameRequired"));
      return;
    }

    const validated = validateConnectionInputs();
    if (!validated) {
      return;
    }

    const description = form.description.trim();

    setSaving(true);
    setFormError(null);
    try {
      if (initial?.id) {
        const updateConfig = {
          host: validated.host,
          port: validated.port,
          database: validated.database,
          username: validated.username,
          password: activeFields.clearPassword
            ? undefined
            : validated.password || undefined,
          clearPassword: activeFields.clearPassword || undefined,
        };
        await updateDataSource(initial.id, {
          name,
          description,
          type: form.type,
          ...(form.type === DataSourceType.postgresql
            ? { postgresqlConfig: updateConfig }
            : { mysqlConfig: updateConfig }),
        });
      } else {
        const createConfig = {
          host: validated.host,
          port: validated.port,
          database: validated.database,
          username: validated.username,
          ...(validated.password ? { password: validated.password } : {}),
        };
        await createDataSource({
          name,
          description,
          type: form.type,
          ...(form.type === DataSourceType.postgresql
            ? { postgresqlConfig: createConfig }
            : { mysqlConfig: createConfig }),
        });
      }
      await onSaved();
    } catch (err) {
      setFormError(extractDataSourceApiError(err, t("dataSources.saveError")));
    } finally {
      setSaving(false);
    }
  };

  const passwordPlaceholder = activeFields.clearPassword
    ? t("dataSources.passwordClearedPlaceholder")
    : activeFields.passwordConfigured
      ? activeFields.passwordMasked
        ? t("dataSources.passwordKeepMaskedPlaceholder", {
            masked: activeFields.passwordMasked,
          })
        : t("dataSources.passwordKeepPlaceholder")
      : t("dataSources.passwordPlaceholder");

  return (
    <div
      className="data-sources-modal-backdrop"
      onClick={() => {
        if (!busy) {
          onClose();
        }
      }}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="data-sources-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="data-sources-modal-header">
          <h2 className="data-sources-modal-title">
            {initial?.id
              ? t("dataSources.editTitle")
              : t("dataSources.createTitle")}
          </h2>
          <button
            aria-label={t("dataSources.cancel")}
            className="data-sources-icon-btn"
            disabled={busy}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        <form className="data-sources-form" noValidate onSubmit={handleSubmit}>
          {formError && (
            <div className="data-sources-error" role="alert">
              <span>{formError}</span>
            </div>
          )}

          {testPassed && !formError && (
            <div className="data-sources-success" role="status">
              <CheckCircle2 aria-hidden="true" size={15} />
              <span>{t("dataSources.testSuccess")}</span>
            </div>
          )}

          <label className="data-sources-field">
            <span className="data-sources-label">
              {t("dataSources.nameLabel")}
            </span>
            <input
              autoFocus
              className="data-sources-input"
              disabled={busy}
              maxLength={32}
              onChange={(event) => {
                setFormError(null);
                setForm((prev) => ({ ...prev, name: event.target.value }));
              }}
              placeholder={t("dataSources.namePlaceholder")}
              required
              value={form.name}
            />
          </label>

          <label className="data-sources-field">
            <span className="data-sources-label">
              {t("dataSources.descriptionLabel")}
            </span>
            <textarea
              className="data-sources-textarea"
              disabled={busy}
              maxLength={1024}
              onChange={(event) => {
                setFormError(null);
                setForm((prev) => ({
                  ...prev,
                  description: event.target.value,
                }));
              }}
              placeholder={t("dataSources.descriptionPlaceholder")}
              value={form.description}
            />
          </label>

          <div className="data-sources-type-group">
            <div className="data-sources-field">
              <label
                className="data-sources-label"
                htmlFor="data-source-type-select"
              >
                {t("dataSources.typeLabel")}
              </label>
              <Select
                disabled={busy}
                id="data-source-type-select"
                onChange={(nextType) => {
                  setFormError(null);
                  setTestPassed(false);
                  setForm((prev) => ({ ...prev, type: nextType }));
                }}
                options={typeOptions}
                value={form.type}
              />
            </div>

            <div className="data-sources-params">
              <div className="data-sources-field-row data-sources-host-port-row">
                <label className="data-sources-field">
                  <span className="data-sources-label">
                    {t("dataSources.hostLabel")}
                  </span>
                  <input
                    autoComplete="off"
                    className="data-sources-input"
                    disabled={busy}
                    maxLength={255}
                    onChange={(event) =>
                      updateActiveFields({ host: event.target.value })
                    }
                    placeholder={t("dataSources.hostPlaceholder")}
                    required
                    value={activeFields.host}
                  />
                </label>

                <label className="data-sources-field">
                  <span className="data-sources-label">
                    {t("dataSources.portLabel")}
                  </span>
                  <input
                    autoComplete="off"
                    className="data-sources-input"
                    disabled={busy}
                    inputMode="numeric"
                    maxLength={5}
                    onChange={(event) =>
                      updateActiveFields({ port: event.target.value })
                    }
                    placeholder={String(defaultPortForType(form.type))}
                    value={activeFields.port}
                  />
                </label>
              </div>

              <div className="data-sources-field-row">
                <label className="data-sources-field">
                  <span className="data-sources-label">
                    {t("dataSources.databaseLabel")}
                  </span>
                  <input
                    autoComplete="off"
                    className="data-sources-input"
                    disabled={busy}
                    maxLength={128}
                    onChange={(event) =>
                      updateActiveFields({ database: event.target.value })
                    }
                    placeholder={t("dataSources.databasePlaceholder")}
                    required
                    value={activeFields.database}
                  />
                </label>

                <label className="data-sources-field">
                  <span className="data-sources-label">
                    {t("dataSources.usernameLabel")}
                  </span>
                  <input
                    autoComplete="off"
                    className="data-sources-input"
                    disabled={busy}
                    maxLength={128}
                    onChange={(event) =>
                      updateActiveFields({ username: event.target.value })
                    }
                    placeholder={defaultUsernamePlaceholder(form.type)}
                    required
                    value={activeFields.username}
                  />
                </label>
              </div>

              <div className="data-sources-field">
                <div className="data-sources-label-row">
                  <label
                    className="data-sources-label"
                    htmlFor="data-source-password"
                  >
                    {t("dataSources.passwordLabel")}
                  </label>

                  {activeFields.passwordConfigured && (
                    <button
                      className="data-sources-inline-action"
                      disabled={busy}
                      onClick={() => {
                        const nextClear = !activeFields.clearPassword;
                        updateActiveFields({
                          clearPassword: nextClear,
                          password: nextClear ? "" : activeFields.password,
                        });
                      }}
                      type="button"
                    >
                      {activeFields.clearPassword
                        ? t("dataSources.passwordUndoClear")
                        : t("dataSources.passwordClear")}
                    </button>
                  )}
                </div>

                <div className="data-sources-secret-wrapper">
                  <input
                    autoComplete="new-password"
                    className="data-sources-input data-sources-secret-input"
                    disabled={busy || activeFields.clearPassword}
                    id="data-source-password"
                    maxLength={512}
                    onChange={(event) =>
                      updateActiveFields({ password: event.target.value })
                    }
                    placeholder={passwordPlaceholder}
                    type={revealed ? "text" : "password"}
                    value={activeFields.password}
                  />
                  <button
                    aria-label={
                      revealed
                        ? t("dataSources.hidePassword")
                        : t("dataSources.showPassword")
                    }
                    className="data-sources-secret-toggle"
                    disabled={busy || activeFields.clearPassword}
                    onClick={() => setRevealed((prev) => !prev)}
                    title={
                      revealed
                        ? t("dataSources.hidePassword")
                        : t("dataSources.showPassword")
                    }
                    type="button"
                  >
                    {revealed ? (
                      <EyeOff aria-hidden="true" size={15} />
                    ) : (
                      <Eye aria-hidden="true" size={15} />
                    )}
                  </button>
                </div>
              </div>
            </div>
          </div>

          <div className="data-sources-modal-actions">
            <button
              className="data-sources-btn data-sources-btn-secondary"
              disabled={busy}
              onClick={() => void handleTestConnection()}
              type="button"
            >
              <PlugZap aria-hidden="true" size={14} />
              <span>
                {testing
                  ? t("dataSources.testing")
                  : t("dataSources.testAction")}
              </span>
            </button>

            <div className="data-sources-modal-actions-right">
              <button
                className="data-sources-btn data-sources-btn-secondary"
                disabled={busy}
                onClick={onClose}
                type="button"
              >
                {t("dataSources.cancel")}
              </button>
              <button
                className="data-sources-btn data-sources-btn-primary"
                disabled={busy}
                type="submit"
              >
                {saving ? t("dataSources.saving") : t("dataSources.save")}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
