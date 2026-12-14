import { useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import { useTranslation } from "react-i18next";

export interface UrlApiKeyFormValue {
  baseUrl: string;
  apiKey: string;
  apiKeyConfigured: boolean;
  apiKeyMasked: string;
  clearApiKey: boolean;
}

export interface UrlApiKeyConfigFieldsProps {
  baseUrlPlaceholder: string;
  disabled: boolean;
  idPrefix: string;
  onChange: (next: UrlApiKeyFormValue) => void;
  value: UrlApiKeyFormValue;
}

export function UrlApiKeyConfigFields({
  baseUrlPlaceholder,
  disabled,
  idPrefix,
  onChange,
  value,
}: UrlApiKeyConfigFieldsProps) {
  const { t } = useTranslation();
  const [revealed, setRevealed] = useState(false);

  const apiKeyPlaceholder = value.clearApiKey
    ? t("platforms.apiKeyClearedPlaceholder")
    : value.apiKeyConfigured
      ? value.apiKeyMasked
        ? t("platforms.apiKeyKeepMaskedPlaceholder", {
            masked: value.apiKeyMasked,
          })
        : t("platforms.apiKeyKeepPlaceholder")
      : t("platforms.apiKeyPlaceholder");

  return (
    <>
      <label className="platforms-field">
        <span className="platforms-label">{t("platforms.baseUrlLabel")}</span>
        <input
          autoComplete="off"
          className="platforms-input"
          disabled={disabled}
          maxLength={512}
          onChange={(event) =>
            onChange({ ...value, baseUrl: event.target.value })
          }
          placeholder={baseUrlPlaceholder}
          required
          type="url"
          value={value.baseUrl}
        />
      </label>

      <div className="platforms-field">
        <div className="platforms-label-row">
          <label className="platforms-label" htmlFor={`${idPrefix}-api-key`}>
            {t("platforms.apiKeyLabel")}
          </label>

          {value.apiKeyConfigured && (
            <button
              className="platforms-inline-action"
              disabled={disabled}
              onClick={() => {
                const nextClear = !value.clearApiKey;
                onChange({
                  ...value,
                  clearApiKey: nextClear,
                  apiKey: nextClear ? "" : value.apiKey,
                });
              }}
              type="button"
            >
              {value.clearApiKey
                ? t("platforms.apiKeyUndoClear")
                : t("platforms.apiKeyClear")}
            </button>
          )}
        </div>

        <div className="platforms-secret-wrapper">
          <input
            autoComplete="new-password"
            className="platforms-input platforms-secret-input"
            disabled={disabled || value.clearApiKey}
            id={`${idPrefix}-api-key`}
            maxLength={512}
            onChange={(event) =>
              onChange({ ...value, apiKey: event.target.value })
            }
            placeholder={apiKeyPlaceholder}
            type={revealed ? "text" : "password"}
            value={value.apiKey}
          />
          <button
            aria-label={
              revealed ? t("platforms.hideApiKey") : t("platforms.showApiKey")
            }
            className="platforms-secret-toggle"
            disabled={disabled || value.clearApiKey}
            onClick={() => setRevealed((prev) => !prev)}
            title={
              revealed ? t("platforms.hideApiKey") : t("platforms.showApiKey")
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
    </>
  );
}
