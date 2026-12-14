import { useMemo } from "react";
import { HttpConnectorProtocol } from "@ontology-evaluation/api/types";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select, type SelectOption } from "@/components/select/Select";
import {
  UrlApiKeyConfigFields,
  type UrlApiKeyFormValue,
} from "./UrlApiKeyConfigFields";

export interface CustomHeaderEntry {
  key: string;
  value: string;
}

export interface HttpConnectorFormValue extends UrlApiKeyFormValue {
  protocol: HttpConnectorProtocol;
  timeoutSeconds: string;
  maxRetries: string;
  customHeaders: CustomHeaderEntry[];
}

interface HttpConnectorConfigFieldsProps {
  disabled?: boolean;
  onChange: (next: HttpConnectorFormValue) => void;
  value: HttpConnectorFormValue;
}

export function HttpConnectorConfigFields({
  disabled = false,
  onChange,
  value,
}: HttpConnectorConfigFieldsProps) {
  const { t } = useTranslation();

  const protocolOptions = useMemo<
    readonly SelectOption<HttpConnectorProtocol>[]
  >(
    () => [
      {
        label: t("platforms.httpProtocolSync"),
        value: HttpConnectorProtocol.sync,
      },
      {
        label: t("platforms.httpProtocolStaged"),
        value: HttpConnectorProtocol.staged,
      },
      {
        label: t("platforms.httpProtocolAsync"),
        value: HttpConnectorProtocol.async,
      },
    ],
    [t],
  );

  const applyMockPreset = (protocol: HttpConnectorProtocol, path: string) => {
    onChange({
      ...value,
      protocol,
      baseUrl: `http://127.0.0.1:15052${path}`,
    });
  };

  return (
    <>
      <div className="platforms-field">
        <div className="platforms-label-row">
          <label className="platforms-label" htmlFor="http-connector-protocol">
            {t("platforms.httpProtocolLabel")}
          </label>
          <div className="platforms-preset-links">
            <button
              className="platforms-inline-action"
              disabled={disabled}
              onClick={() =>
                applyMockPreset(HttpConnectorProtocol.sync, "/mock/http-sync")
              }
              type="button"
            >
              Mock Sync
            </button>
            <button
              className="platforms-inline-action"
              disabled={disabled}
              onClick={() =>
                applyMockPreset(
                  HttpConnectorProtocol.staged,
                  "/mock/http-staged",
                )
              }
              type="button"
            >
              Mock Staged
            </button>
            <button
              className="platforms-inline-action"
              disabled={disabled}
              onClick={() =>
                applyMockPreset(HttpConnectorProtocol.async, "/mock/http-async")
              }
              type="button"
            >
              Mock Async
            </button>
          </div>
        </div>
        <Select
          disabled={disabled}
          id="http-connector-protocol"
          onChange={(protocol) => onChange({ ...value, protocol })}
          options={protocolOptions}
          value={value.protocol}
        />
      </div>

      <UrlApiKeyConfigFields
        baseUrlPlaceholder="http://127.0.0.1:15052/mock/http-staged"
        disabled={disabled}
        idPrefix="http-connector"
        onChange={(urlKey) => onChange({ ...value, ...urlKey })}
        value={value}
      />

      <div className="platforms-field-row">
        <label className="platforms-field">
          <span className="platforms-label">
            {t("platforms.timeoutSecondsLabel")}
          </span>
          <input
            className="platforms-input"
            disabled={disabled}
            max={1800}
            min={5}
            onChange={(e) =>
              onChange({ ...value, timeoutSeconds: e.target.value })
            }
            type="number"
            value={value.timeoutSeconds}
          />
        </label>

        <label className="platforms-field">
          <span className="platforms-label">
            {t("platforms.maxRetriesLabel")}
          </span>
          <input
            className="platforms-input"
            disabled={disabled}
            max={5}
            min={0}
            onChange={(e) => onChange({ ...value, maxRetries: e.target.value })}
            type="number"
            value={value.maxRetries}
          />
        </label>
      </div>

      <div className="platforms-field">
        <div className="platforms-label-row">
          <span className="platforms-label">
            {t("platforms.customHeadersLabel")}
          </span>
          {value.customHeaders.length < 10 && (
            <button
              className="platforms-inline-action"
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...value,
                  customHeaders: [
                    ...value.customHeaders,
                    { key: "", value: "" },
                  ],
                })
              }
              type="button"
            >
              <Plus aria-hidden="true" size={12} />{" "}
              {t("platforms.addHeaderAction")}
            </button>
          )}
        </div>
        {value.customHeaders.map((entry, idx) => (
          <div className="platforms-header-row" key={idx}>
            <input
              aria-label="Header name"
              className="platforms-input"
              disabled={disabled}
              maxLength={64}
              onChange={(e) => {
                const next = [...value.customHeaders];
                next[idx] = { ...entry, key: e.target.value };
                onChange({ ...value, customHeaders: next });
              }}
              placeholder="X-Tenant-Id"
              value={entry.key}
            />
            <input
              aria-label="Header value"
              className="platforms-input"
              disabled={disabled}
              maxLength={256}
              onChange={(e) => {
                const next = [...value.customHeaders];
                next[idx] = { ...entry, value: e.target.value };
                onChange({ ...value, customHeaders: next });
              }}
              placeholder="tenant-01"
              value={entry.value}
            />
            <button
              aria-label={t("platforms.removeHeaderAction")}
              className="platforms-icon-btn is-danger"
              disabled={disabled}
              onClick={() =>
                onChange({
                  ...value,
                  customHeaders: value.customHeaders.filter(
                    (_, i) => i !== idx,
                  ),
                })
              }
              type="button"
            >
              <Trash2 aria-hidden="true" size={14} />
            </button>
          </div>
        ))}
      </div>
    </>
  );
}
