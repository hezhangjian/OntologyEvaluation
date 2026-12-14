import { useState } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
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
            <span>{t("platforms.apiKeyLabel")}</span>
            <span className="platforms-optional-tag">
              ({t("platforms.optionalTag")})
            </span>
          </label>

          {value.apiKeyConfigured && (
            <div className="platforms-secret-meta">
              {!value.clearApiKey && (
                <span className="platforms-secret-badge">
                  <KeyRound aria-hidden="true" size={11} />
                  <span>
                    {t("platforms.apiKeyConfigured")}
                    {value.apiKeyMasked ? ` · ${value.apiKeyMasked}` : ""}
                  </span>
                </span>
              )}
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
            </div>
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
            placeholder={
              value.apiKeyConfigured && !value.clearApiKey
                ? t("platforms.apiKeyKeepPlaceholder")
                : t("platforms.apiKeyPlaceholder")
            }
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

        {value.clearApiKey && (
          <p className="platforms-field-hint">
            {t("platforms.apiKeyClearedHint")}
          </p>
        )}
      </div>
    </>
  );
}
