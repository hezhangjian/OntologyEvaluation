import { useEffect, useMemo, useState, type FormEvent } from "react";
import { previewSchedule } from "@ontology-evaluation/api/client";
import type {
  Dataset,
  Platform,
  Schedule,
  ScheduleMisfirePolicy,
  ScheduleOverlapPolicy,
  ScheduleType,
} from "@ontology-evaluation/api/types";
import { ChevronDown, ChevronRight, Clock, X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { Select, type SelectOption } from "@/components/select/Select";
import { buildDefaultTaskName } from "@/pages/tasks/task-utils";
import {
  buildDefaultOnceLocalValue,
  detectLocalTimezone,
  extractScheduleApiError,
  formatTimestampInTimezone,
  fromDateTimeLocalValue,
  getTimezoneChoices,
  intervalToSeconds,
  parseScheduleToVisual,
  toDateTimeLocalValue,
  visualToSchedulePayload,
  type IntervalUnit,
  type ScheduleVisualMode,
} from "./schedule-utils";

export interface ScheduleFormSubmitValues {
  name: string;
  description: string;
  datasetId: string;
  platformIds: string[];
  scheduleType: ScheduleType;
  scheduledAt?: string;
  intervalSeconds?: number;
  cronExpr?: string;
  timezone: string;
  overlapPolicy: ScheduleOverlapPolicy;
  misfirePolicy: ScheduleMisfirePolicy;
  enabled: boolean;
  expiresAt?: string;
  clearExpiresAt?: boolean;
}

interface ScheduleFormModalProps {
  open: boolean;
  editingSchedule?: Schedule | null;
  datasets: readonly Dataset[];
  platforms: readonly Platform[];
  onClose: () => void;
  onSubmit: (values: ScheduleFormSubmitValues) => Promise<void>;
}

const MODES: readonly ScheduleVisualMode[] = [
  "daily",
  "weekly",
  "interval",
  "once",
  "cron",
];

const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

const INTERVAL_PRESETS = [
  { key: "every15m", value: 15, unit: "minutes" },
  { key: "every30m", value: 30, unit: "minutes" },
  { key: "every1h", value: 1, unit: "hours" },
  { key: "every6h", value: 6, unit: "hours" },
  { key: "every12h", value: 12, unit: "hours" },
  { key: "every24h", value: 24, unit: "hours" },
] as const;

export function ScheduleFormModal({
  open,
  editingSchedule,
  datasets,
  platforms,
  onClose,
  onSubmit,
}: ScheduleFormModalProps) {
  const { t, i18n } = useTranslation();
  const isEdit = Boolean(editingSchedule?.id);

  const runnablePlatforms = useMemo(
    () => platforms.filter((p) => Boolean(p.id && p.connectorId)),
    [platforms],
  );

  const [datasetId, setDatasetId] = useState("");
  const [selectedPlatformIds, setSelectedPlatformIds] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [description, setDescription] = useState("");

  const [mode, setMode] = useState<ScheduleVisualMode>("daily");
  const [timeOfDay, setTimeOfDay] = useState("02:00");
  const [weekdays, setWeekdays] = useState<number[]>([1, 3, 5]);
  const [intervalValue, setIntervalValue] = useState(6);
  const [intervalUnit, setIntervalUnit] = useState<IntervalUnit>("hours");
  const [onceLocal, setOnceLocal] = useState("");
  const [cronExpr, setCronExpr] = useState("0 2 * * *");
  const [timezone, setTimezone] = useState(detectLocalTimezone());

  const [overlapPolicy, setOverlapPolicy] =
    useState<ScheduleOverlapPolicy>("skip");
  const [misfirePolicy, setMisfirePolicy] =
    useState<ScheduleMisfirePolicy>("skip");
  const [enabled, setEnabled] = useState(true);
  const [expiresAtLocal, setExpiresAtLocal] = useState("");
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const [previewTimes, setPreviewTimes] = useState<string[]>([]);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setAdvancedOpen(false);

    if (editingSchedule) {
      const visual = parseScheduleToVisual(editingSchedule);
      setDatasetId(editingSchedule.datasetId ?? "");
      setSelectedPlatformIds(
        editingSchedule.platformId ? [editingSchedule.platformId] : [],
      );
      setName(editingSchedule.name ?? "");
      setNameTouched(true);
      setDescription(editingSchedule.description ?? "");
      setMode(visual.mode);
      setTimeOfDay(visual.timeOfDay);
      setWeekdays(visual.weekdays);
      setIntervalValue(visual.intervalValue);
      setIntervalUnit(visual.intervalUnit);
      setOnceLocal(visual.onceLocal);
      setCronExpr(visual.cronExpr);
      setTimezone(visual.timezone);
      setOverlapPolicy(editingSchedule.overlapPolicy ?? "skip");
      setMisfirePolicy(editingSchedule.misfirePolicy ?? "skip");
      setEnabled(editingSchedule.enabled ?? true);
      setExpiresAtLocal(toDateTimeLocalValue(editingSchedule.expiresAt));
      return;
    }

    const firstDataset = datasets[0];
    const firstPlatform = runnablePlatforms[0];
    setDatasetId(firstDataset?.id ?? "");
    setSelectedPlatformIds(firstPlatform?.id ? [firstPlatform.id] : []);
    setName(
      buildDefaultTaskName(
        firstDataset?.name ?? "",
        firstPlatform?.name ?? "",
      ),
    );
    setNameTouched(false);
    setDescription("");
    setMode("daily");
    setTimeOfDay("02:00");
    setWeekdays([1, 3, 5]);
    setIntervalValue(6);
    setIntervalUnit("hours");
    setOnceLocal(buildDefaultOnceLocalValue());
    setCronExpr("0 2 * * *");
    setTimezone(detectLocalTimezone());
    setOverlapPolicy("skip");
    setMisfirePolicy("skip");
    setEnabled(true);
    setExpiresAtLocal("");
  }, [datasets, editingSchedule, open, runnablePlatforms]);

  useEffect(() => {
    if (!open || isEdit || nameTouched) return;
    const ds = datasets.find((d) => d.id === datasetId);
    if (selectedPlatformIds.length === 1) {
      const plat = platforms.find((p) => p.id === selectedPlatformIds[0]);
      setName(buildDefaultTaskName(ds?.name ?? "", plat?.name ?? ""));
    } else if (selectedPlatformIds.length > 1) {
      setName((ds?.name ?? "").trim().slice(0, 20));
    }
  }, [
    datasetId,
    datasets,
    isEdit,
    nameTouched,
    open,
    platforms,
    selectedPlatformIds,
  ]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !submitting) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onClose, open, submitting]);

  const rulePayload = useMemo(
    () =>
      visualToSchedulePayload({
        mode,
        timeOfDay,
        weekdays,
        intervalValue,
        intervalUnit,
        onceLocal,
        cronExpr,
        timezone,
      }),
    [
      cronExpr,
      intervalUnit,
      intervalValue,
      mode,
      onceLocal,
      timeOfDay,
      timezone,
      weekdays,
    ],
  );

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const expiresIso = fromDateTimeLocalValue(expiresAtLocal) ?? undefined;

    if (
      (rulePayload.scheduleType === "once" && !rulePayload.scheduledAt) ||
      (rulePayload.scheduleType === "cron" && !rulePayload.cronExpr) ||
      (rulePayload.scheduleType === "interval" &&
        (!rulePayload.intervalSeconds ||
          rulePayload.intervalSeconds < 300 ||
          rulePayload.intervalSeconds > 2_592_000))
    ) {
      setPreviewTimes([]);
      setPreviewError(null);
      setPreviewLoading(false);
      return;
    }

    setPreviewLoading(true);
    setPreviewError(null);

    const timer = window.setTimeout(() => {
      void previewSchedule({
        ...rulePayload,
        expiresAt: expiresIso,
        count: 5,
      })
        .then((res) => {
          if (cancelled) return;
          setPreviewTimes(res.nextRunTimes ?? []);
          setPreviewError(null);
        })
        .catch((err) => {
          if (cancelled) return;
          setPreviewTimes([]);
          setPreviewError(
            extractScheduleApiError(err, t("schedules.previewError")),
          );
        })
        .finally(() => {
          if (!cancelled) {
            setPreviewLoading(false);
          }
        });
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [expiresAtLocal, open, rulePayload, t]);

  const datasetOptions = useMemo<readonly SelectOption[]>(
    () => [
      { label: t("schedules.datasetPlaceholder"), muted: true, value: "" },
      ...datasets
        .filter((d): d is Dataset & { id: string } => Boolean(d.id))
        .map((d) => ({
          label: d.name ?? d.id,
          value: d.id,
        })),
    ],
    [datasets, t],
  );

  const editPlatformOptions = useMemo<readonly SelectOption[]>(
    () => [
      { label: t("schedules.platformPlaceholder"), muted: true, value: "" },
      ...runnablePlatforms.map((p) => ({
        label: p.connectorId
          ? `${p.name ?? p.id} (${p.connectorId})`
          : (p.name ?? p.id!),
        value: p.id!,
      })),
    ],
    [runnablePlatforms, t],
  );

  const timezoneOptions = useMemo<readonly SelectOption[]>(
    () =>
      getTimezoneChoices(timezone).map((tz) => ({
        label: tz,
        value: tz,
      })),
    [timezone],
  );

  const intervalUnitOptions = useMemo<readonly SelectOption<IntervalUnit>[]>(
    () => [
      { label: t("schedules.intervalUnitMinutes"), value: "minutes" },
      { label: t("schedules.intervalUnitHours"), value: "hours" },
      { label: t("schedules.intervalUnitDays"), value: "days" },
    ],
    [t],
  );

  const overlapOptions = useMemo<
    readonly SelectOption<ScheduleOverlapPolicy>[]
  >(
    () => [
      { label: t("schedules.overlapPolicies.skip"), value: "skip" },
      {
        label: t("schedules.overlapPolicies.cancel_previous"),
        value: "cancel_previous",
      },
      { label: t("schedules.overlapPolicies.allow"), value: "allow" },
    ],
    [t],
  );

  const misfireOptions = useMemo<
    readonly SelectOption<ScheduleMisfirePolicy>[]
  >(
    () => [
      { label: t("schedules.misfirePolicies.skip"), value: "skip" },
      { label: t("schedules.misfirePolicies.run_once"), value: "run_once" },
    ],
    [t],
  );

  if (!open) {
    return null;
  }

  const isMultiPlatform = !isEdit && selectedPlatformIds.length > 1;

  const togglePlatform = (platformId: string) => {
    setSelectedPlatformIds((prev) =>
      prev.includes(platformId)
        ? prev.filter((id) => id !== platformId)
        : [...prev, platformId],
    );
  };

  const toggleWeekday = (day: number) => {
    setWeekdays((prev) =>
      prev.includes(day) ? prev.filter((d) => d !== day) : [...prev, day],
    );
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const trimmedName = name.trim();
    if (!trimmedName) {
      setError(t("schedules.nameRequired"));
      return;
    }
    if (!datasetId) {
      setError(t("schedules.datasetRequired"));
      return;
    }
    if (selectedPlatformIds.length === 0) {
      setError(t("schedules.platformRequired"));
      return;
    }
    if (mode === "weekly" && weekdays.length === 0) {
      setError(t("schedules.weekdaysRequired"));
      return;
    }
    if (mode === "cron" && !cronExpr.trim()) {
      setError(t("schedules.cronExprRequired"));
      return;
    }
    if (mode === "once") {
      const scheduledIso = fromDateTimeLocalValue(onceLocal);
      if (!scheduledIso) {
        setError(t("schedules.onceTimeRequired"));
        return;
      }
      if (enabled && Date.parse(scheduledIso) <= Date.now()) {
        setError(t("schedules.onceTimeRequired"));
        return;
      }
    }
    if (mode === "interval") {
      const seconds = intervalToSeconds(intervalValue, intervalUnit);
      if (!Number.isFinite(seconds) || seconds < 300 || seconds > 2_592_000) {
        setError(t("schedules.intervalValueInvalid"));
        return;
      }
    }

    const expiresAtIso = fromDateTimeLocalValue(expiresAtLocal) ?? undefined;
    const clearExpiresAt =
      isEdit && Boolean(editingSchedule?.expiresAt) && !expiresAtIso;

    setSubmitting(true);
    setError(null);
    try {
      await onSubmit({
        name: trimmedName,
        description: description.trim(),
        datasetId,
        platformIds: selectedPlatformIds,
        ...rulePayload,
        overlapPolicy,
        misfirePolicy,
        enabled,
        expiresAt: expiresAtIso,
        clearExpiresAt,
      });
    } catch (err) {
      setError(extractScheduleApiError(err, t("schedules.saveError")));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      className="tasks-modal-backdrop"
      onClick={() => {
        if (!submitting) onClose();
      }}
      role="presentation"
    >
      <div
        aria-modal="true"
        className="tasks-modal schedules-modal"
        onClick={(event) => event.stopPropagation()}
        role="dialog"
      >
        <div className="tasks-modal-header">
          <h2 className="tasks-modal-title">
            {isEdit ? t("schedules.editTitle") : t("schedules.createTitle")}
          </h2>
          <button
            aria-label={t("schedules.cancel")}
            className="tasks-icon-btn"
            disabled={submitting}
            onClick={onClose}
            type="button"
          >
            <X aria-hidden="true" size={16} />
          </button>
        </div>

        <form className="tasks-form" noValidate onSubmit={handleSubmit}>
          {error && (
            <div className="tasks-error" role="alert">
              <span>{error}</span>
            </div>
          )}

          <div className="tasks-field">
            <label className="tasks-label" htmlFor="schedule-dataset-select">
              {t("schedules.datasetLabel")}
            </label>
            {datasets.length === 0 ? (
              <span className="tasks-field-hint">
                {t("schedules.noDatasetsHint")}
              </span>
            ) : (
              <Select
                disabled={submitting}
                id="schedule-dataset-select"
                onChange={setDatasetId}
                options={datasetOptions}
                value={datasetId}
              />
            )}
          </div>

          <div className="tasks-field">
            <div className="tasks-label-row">
              <label
                className="tasks-label"
                htmlFor={isEdit ? "schedule-platform-select" : undefined}
              >
                {isEdit
                  ? t("schedules.platformLabel")
                  : t("schedules.platformsLabel")}
              </label>
              {!isEdit && selectedPlatformIds.length > 0 && (
                <span className="tasks-field-hint">
                  {t("schedules.platformsSelected", {
                    count: selectedPlatformIds.length,
                  })}
                </span>
              )}
            </div>

            {runnablePlatforms.length === 0 ? (
              <span className="tasks-field-hint">
                {t("schedules.noPlatformsHint")}
              </span>
            ) : isEdit ? (
              <Select
                disabled={submitting}
                id="schedule-platform-select"
                onChange={(nextId) =>
                  setSelectedPlatformIds(nextId ? [nextId] : [])
                }
                options={editPlatformOptions}
                value={selectedPlatformIds[0] ?? ""}
              />
            ) : (
              <div className="tasks-platform-list">
                {runnablePlatforms.map((platform) => {
                  const checked = selectedPlatformIds.includes(platform.id!);
                  return (
                    <label
                      className="tasks-platform-option"
                      key={platform.id}
                    >
                      <span className="tasks-platform-option-left">
                        <input
                          checked={checked}
                          disabled={submitting}
                          onChange={() => togglePlatform(platform.id!)}
                          type="checkbox"
                        />
                        <span>{platform.name}</span>
                      </span>
                      <span className="tasks-connector-tag">
                        {platform.connectorId}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
            <span className="tasks-field-hint">
              {t("schedules.noConnectorRequiredHint")}
            </span>
          </div>

          <label className="tasks-field">
            <span className="tasks-label">
              {isMultiPlatform
                ? t("schedules.namePrefixLabel")
                : t("schedules.nameLabel")}
            </span>
            <input
              autoFocus
              className="tasks-input"
              disabled={submitting}
              maxLength={32}
              onChange={(event) => {
                setName(event.target.value);
                setNameTouched(true);
              }}
              placeholder={
                isMultiPlatform
                  ? t("schedules.namePrefixPlaceholder")
                  : t("schedules.namePlaceholder")
              }
              required
              value={name}
            />
            {isMultiPlatform && (
              <span className="tasks-field-hint">
                {t("schedules.namePrefixHint")}
              </span>
            )}
          </label>

          <div className="tasks-field">
            <span className="tasks-label">{t("schedules.ruleLabel")}</span>
            <div className="schedules-mode-tabs" role="tablist">
              {MODES.map((item) => (
                <button
                  aria-selected={mode === item}
                  className={
                    mode === item
                      ? "schedules-mode-tab is-active"
                      : "schedules-mode-tab"
                  }
                  disabled={submitting}
                  key={item}
                  onClick={() => setMode(item)}
                  role="tab"
                  type="button"
                >
                  {t(`schedules.modes.${item}`)}
                </button>
              ))}
            </div>
          </div>

          {(mode === "daily" || mode === "weekly") && (
            <>
              {mode === "weekly" && (
                <div className="tasks-field">
                  <span className="tasks-label">
                    {t("schedules.weekdaysLabel")}
                  </span>
                  <div className="schedules-weekdays">
                    {WEEKDAY_ORDER.map((day) => {
                      const selected = weekdays.includes(day);
                      return (
                        <button
                          className={
                            selected
                              ? "schedules-weekday-btn is-selected"
                              : "schedules-weekday-btn"
                          }
                          disabled={submitting}
                          key={day}
                          onClick={() => toggleWeekday(day)}
                          type="button"
                        >
                          {t(`schedules.weekdays.${day}`)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="schedules-rule-row">
                <label className="tasks-field">
                  <span className="tasks-label">
                    {t("schedules.timeOfDayLabel")}
                  </span>
                  <input
                    className="tasks-input"
                    disabled={submitting}
                    onChange={(event) => setTimeOfDay(event.target.value)}
                    type="time"
                    value={timeOfDay}
                  />
                </label>

                <div className="tasks-field">
                  <label className="tasks-label" htmlFor="schedule-tz-select">
                    {t("schedules.timezoneLabel")}
                  </label>
                  <Select
                    disabled={submitting}
                    id="schedule-tz-select"
                    onChange={setTimezone}
                    options={timezoneOptions}
                    value={timezone}
                  />
                </div>
              </div>
            </>
          )}

          {mode === "interval" && (
            <div className="tasks-field">
              <span className="tasks-label">
                {t("schedules.intervalLabel")}
              </span>
              <div className="schedules-interval-presets">
                {INTERVAL_PRESETS.map((preset) => {
                  const active =
                    intervalValue === preset.value &&
                    intervalUnit === preset.unit;
                  return (
                    <button
                      className={
                        active
                          ? "schedules-preset-chip is-active"
                          : "schedules-preset-chip"
                      }
                      disabled={submitting}
                      key={preset.key}
                      onClick={() => {
                        setIntervalValue(preset.value);
                        setIntervalUnit(preset.unit);
                      }}
                      type="button"
                    >
                      {t(`schedules.intervalPresets.${preset.key}`)}
                    </button>
                  );
                })}
              </div>
              <div className="schedules-rule-row">
                <input
                  className="tasks-input"
                  disabled={submitting}
                  min={1}
                  onChange={(event) =>
                    setIntervalValue(
                      Math.max(1, Number.parseInt(event.target.value, 10) || 1),
                    )
                  }
                  type="number"
                  value={intervalValue}
                />
                <Select
                  disabled={submitting}
                  id="schedule-interval-unit"
                  onChange={setIntervalUnit}
                  options={intervalUnitOptions}
                  value={intervalUnit}
                />
              </div>
              <span className="tasks-field-hint">
                {t("schedules.intervalCustomHint")}
              </span>
            </div>
          )}

          {mode === "once" && (
            <label className="tasks-field">
              <span className="tasks-label">
                {t("schedules.onceTimeLabel")}
              </span>
              <input
                className="tasks-input"
                disabled={submitting}
                onChange={(event) => setOnceLocal(event.target.value)}
                type="datetime-local"
                value={onceLocal}
              />
            </label>
          )}

          {mode === "cron" && (
            <div className="schedules-rule-row">
              <label className="tasks-field">
                <span className="tasks-label">
                  {t("schedules.cronExprLabel")}
                </span>
                <input
                  className="tasks-input"
                  disabled={submitting}
                  maxLength={64}
                  onChange={(event) => setCronExpr(event.target.value)}
                  placeholder={t("schedules.cronExprPlaceholder")}
                  value={cronExpr}
                />
                <span className="tasks-field-hint">
                  {t("schedules.cronExprHint")}
                </span>
              </label>

              <div className="tasks-field">
                <label className="tasks-label" htmlFor="schedule-cron-tz">
                  {t("schedules.timezoneLabel")}
                </label>
                <Select
                  disabled={submitting}
                  id="schedule-cron-tz"
                  onChange={setTimezone}
                  options={timezoneOptions}
                  value={timezone}
                />
              </div>
            </div>
          )}

          <div className="schedules-preview-box">
            <span className="schedules-preview-title">
              <Clock aria-hidden="true" size={13} />
              <span>
                {t("schedules.previewTitle", {
                  count: mode === "once" ? 1 : 5,
                })}
              </span>
            </span>
            {previewLoading ? (
              <span className="tasks-field-hint">
                {t("schedules.previewLoading")}
              </span>
            ) : previewError ? (
              <span className="tasks-sub is-error">{previewError}</span>
            ) : previewTimes.length === 0 ? (
              <span className="tasks-field-hint">
                {t("schedules.previewEmpty")}
              </span>
            ) : (
              <ul className="schedules-preview-list">
                {previewTimes.map((iso) => (
                  <li className="schedules-preview-item" key={iso}>
                    {formatTimestampInTimezone(iso, i18n.language, timezone)}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <label className="tasks-field">
            <span className="tasks-label">
              {t("schedules.descriptionLabel")}
            </span>
            <textarea
              className="tasks-textarea"
              disabled={submitting}
              maxLength={1024}
              onChange={(event) => setDescription(event.target.value)}
              placeholder={t("schedules.descriptionPlaceholder")}
              value={description}
            />
          </label>

          <div className="schedules-advanced-box">
            <button
              aria-expanded={advancedOpen}
              className="schedules-advanced-toggle"
              onClick={() => setAdvancedOpen((prev) => !prev)}
              type="button"
            >
              <span>{t("schedules.advancedToggle")}</span>
              {advancedOpen ? (
                <ChevronDown aria-hidden="true" size={15} />
              ) : (
                <ChevronRight aria-hidden="true" size={15} />
              )}
            </button>

            {advancedOpen && (
              <div className="schedules-advanced-body">
                {mode !== "once" && (
                  <div className="tasks-field">
                    <label
                      className="tasks-label"
                      htmlFor="schedule-overlap-select"
                    >
                      {t("schedules.overlapPolicyLabel")}
                    </label>
                    <Select
                      disabled={submitting}
                      id="schedule-overlap-select"
                      onChange={setOverlapPolicy}
                      options={overlapOptions}
                      value={overlapPolicy}
                    />
                    <span className="tasks-field-hint">
                      {t("schedules.overlapPolicyHint")}
                    </span>
                  </div>
                )}

                <div className="tasks-field">
                  <label
                    className="tasks-label"
                    htmlFor="schedule-misfire-select"
                  >
                    {t("schedules.misfirePolicyLabel")}
                  </label>
                  <Select
                    disabled={submitting}
                    id="schedule-misfire-select"
                    onChange={setMisfirePolicy}
                    options={misfireOptions}
                    value={misfirePolicy}
                  />
                  <span className="tasks-field-hint">
                    {t("schedules.misfirePolicyHint")}
                  </span>
                </div>

                <div className="tasks-field">
                  <label
                    className="tasks-label"
                    htmlFor="schedule-expires-input"
                  >
                    {t("schedules.expiresAtLabel")}
                  </label>
                  <div className="schedules-expires-row">
                    <input
                      className="tasks-input"
                      disabled={submitting}
                      id="schedule-expires-input"
                      onChange={(event) =>
                        setExpiresAtLocal(event.target.value)
                      }
                      type="datetime-local"
                      value={expiresAtLocal}
                    />
                    {expiresAtLocal && (
                      <button
                        className="tasks-btn tasks-btn-secondary"
                        disabled={submitting}
                        onClick={() => setExpiresAtLocal("")}
                        type="button"
                      >
                        {t("schedules.expiresAtClear")}
                      </button>
                    )}
                  </div>
                  <span className="tasks-field-hint">
                    {t("schedules.expiresAtHint")}
                  </span>
                </div>
              </div>
            )}
          </div>

          {!isEdit && (
            <label className="tasks-checkbox-row">
              <input
                checked={enabled}
                disabled={submitting}
                onChange={(event) => setEnabled(event.target.checked)}
                type="checkbox"
              />
              <span>{t("schedules.enabledLabel")}</span>
            </label>
          )}

          <div className="tasks-modal-actions">
            <button
              className="tasks-btn tasks-btn-secondary"
              disabled={submitting}
              onClick={onClose}
              type="button"
            >
              {t("schedules.cancel")}
            </button>
            <button
              className="tasks-btn tasks-btn-primary"
              disabled={
                submitting ||
                datasets.length === 0 ||
                runnablePlatforms.length === 0
              }
              type="submit"
            >
              {submitting
                ? isEdit
                  ? t("schedules.saving")
                  : t("schedules.creating")
                : isEdit
                  ? t("schedules.save")
                  : isMultiPlatform
                    ? t("schedules.createBatchConfirm", {
                        count: selectedPlatformIds.length,
                      })
                    : t("schedules.createConfirm")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
