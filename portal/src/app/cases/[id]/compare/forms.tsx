import { Link } from "react-router";
import { useEffect, useState } from "react";
import { CASE_STAGES, type ArtifactFormat, type CaseDocument, type CaseStage, type CaseWorkerStatus } from "ontology-evaluation-server/shared/case-types";
import type {
  ComparisonArtifact,
  ComparisonMode,
  ComparisonSchedule,
  ComparisonVariant,
} from "ontology-evaluation-server/shared/comparison-types";
import {
  dateText, ErrorNotice, Field, jsonBody, request, stageLabel, WorkerNotice,
} from "../../_components";
import { type PlatformOption, legacyConfiguration, useInputPreflight } from "./ui";
import { isJsonInput, supportsLive, supportsTextInput } from "./generation";
import { MODEL_FORMATS, MODEL_LIMIT, modelContentError, readModelFile } from "../../model-import";
import { draftKey } from "../../session";
import { useDraft, useFormLock } from "../../use-draft";
import { DraftWarning } from "../model-forms";

type Saved = (message: string) => Promise<void>;

export function SchemaInputHint() {
  return <p className="case-help">仅选 1 份 UTF-8（无 BOM）的单表结构 <a className="text-teal-800 underline" href="/api/examples/sales-order-schema" download>JSON（下载销售订单示例）</a>。根对象只包含 <code>table</code>，表名和描述必填，包含 1–16 列；列名不得重复，类型必填，列描述选填。不接受普通文字、实体关系图或 Word/PDF。生成前会预检，不调用模型。</p>;
}

export function InputSelectionForm({ base, documents, selectedIds, explicit, graphMode, schemaMode, onSaved, onDirtyChange }: {
  base: string; documents: CaseDocument[]; selectedIds: string[]; explicit: boolean; graphMode: boolean; schemaMode: boolean;
  onSaved: Saved; onDirtyChange: (dirty: boolean) => void;
}) {
  const [selected, setSelected] = useState(selectedIds);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const dirty = selected.length !== selectedIds.length || selected.some((id) => !selectedIds.includes(id));
  useEffect(() => { onDirtyChange(dirty); return () => onDirtyChange(false); }, [dirty, onDirtyChange]);
  function choose(ids: string[]) { setSelected(ids); setError(null); }
  const supported = schemaMode || graphMode ? isJsonInput : supportsTextInput;
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      await request(base, jsonBody({ document_ids: selected }, "PATCH"));
      await onSaved("共同输入已保存。原始附件全部保留；新轮次和定期比较使用此选择，旧轮次不变。");
      onDirtyChange(false);
    } catch (reason) { setError((reason as Error).message); }
    finally { setBusy(false); }
  }
  return <details className="case-panel !p-5">
    <summary className="cursor-pointer text-sm font-semibold">选择共同输入资料 · 已保存 {selectedIds.length} / {documents.length} 份</summary>
    <div className="mt-3 space-y-2">
      {schemaMode ? <SchemaInputHint /> : <p className="case-help">图模式请上传 <a className="text-teal-800 underline" href="/api/examples/maintenance-graph" download>实体关系 JSON（下载示例）</a>。文字模式可上传转换后的文本并在这里明确选择。</p>}
      <p className="case-help">原件始终保留。保存选择会改变新轮次的输入条件；已有结果可能需要重新生成或录入。</p>
    </div>
    {!explicit && <p className="case-help mt-2">尚未单独保存选择，沿用全部附件。不会自动排除不支持的文件。</p>}
    <form onSubmit={save} className="mt-4 space-y-4">
      <ErrorNotice error={error} />
      <div className="flex flex-wrap gap-3 text-xs">{!schemaMode && <><button type="button" className="text-teal-800 underline disabled:opacity-50" disabled={busy} onClick={() => choose(documents.filter((doc) => supported(doc.filename)).map((doc) => doc.id))}>{graphMode ? "仅选择 JSON 图文件" : "仅选择支持的文本"}</button><button type="button" className="text-teal-800 underline disabled:opacity-50" disabled={busy} onClick={() => choose(documents.map((doc) => doc.id))}>全部选择</button></>}<button type="button" className="text-teal-800 underline disabled:opacity-50" disabled={busy} onClick={() => choose([])}>全部取消</button></div>
      <fieldset className="grid gap-3 sm:grid-cols-2" disabled={busy}>
        <legend className="sr-only">本轮共同输入附件</legend>
        {documents.map((document) => <label key={document.id} className="flex min-w-0 items-start gap-2 text-sm"><input type="checkbox" className="mt-1 shrink-0 accent-teal-700" checked={selected.includes(document.id)} onChange={(event) => choose(event.target.checked ? [...selected, document.id] : selected.filter((id) => id !== document.id))} /><span className="min-w-0 break-words [overflow-wrap:anywhere]">{document.filename}<span className="case-help block">{supported(document.filename) ? schemaMode ? "JSON 文件：保存选择后校验单表结构" : graphMode ? "JSON 文件：保存选择后校验实体与关系" : "文本输入" : "仅作证据；当前模式不支持此格式"}</span></span></label>)}
      </fieldset>
      {!documents.length && <p className="case-help">请先回到案例上传共同输入资料。</p>}
      {!selected.length && <p className="text-xs text-amber-800">尚未选择共同输入，无法调用平台生成。</p>}
      {schemaMode && selected.length > 1 && <p className="text-xs text-amber-800">单表生成只接受一份文件；请取消选择其他附件，不会自动跳过。</p>}
      {dirty && <p className="text-xs text-amber-800">选择尚未保存，保存后再发起比较。</p>}
      <button className="case-button-secondary" disabled={busy || (!dirty && explicit)}>{busy ? "正在保存…" : "保存共同输入"}</button>
    </form>
  </details>;
}

export function VariantForm({
  caseId, base, platforms, hasCaseArtifacts, onCreated,
}: {
  base: string;
  caseId: string;
  platforms: PlatformOption[];
  hasCaseArtifacts: boolean;
  onCreated: (variant: ComparisonVariant) => Promise<void>;
}) {
  const [platformId, setPlatformId] = useState("");
  const [platformLabel, setPlatformLabel] = useState("自研平台");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true);
    setError(null);
    try {
      const { variant } = await request<{ variant: ComparisonVariant }>(
        base + "/variants",
        jsonBody({
          name: data.get("name"),
          platform_id: platformId || null,
          platform_label: platformLabel,
          version: data.get("version"),
          notes: data.get("notes"),
          copy_case_artifacts: data.get("copy_case_artifacts") === "on",
        }),
      );
      await onCreated(variant);
      form.reset();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="case-panel space-y-5" onSubmit={submit}>
      <div>
        <h3 className="text-lg font-semibold">添加一个平台版本</h3>
        <p className="case-help mt-2">
          一个版本保存一组独立结果，并固定创建时的服务地址、模型和参数。改了模型、提示词或实现后，新建版本进行对比。
        </p>
      </div>
      <ErrorNotice error={error} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field label="版本名称">
          <input className="case-input" name="name" required maxLength={200} placeholder="例如：销售订单术语初版" />
        </Field>
        <Field label="版本标识">
          <input className="case-input" name="version" required maxLength={120} placeholder="例如：v0.2 / Git 提交号 / 2026-11-27" />
        </Field>
        <Field label="连接的平台配置">
          <select
            className="case-input"
            value={platformId}
            onChange={(event) => {
              const id = event.target.value;
              setPlatformId(id);
              if (id) setPlatformLabel(platforms.find((item) => item.id === id)?.name || "");
            }}
          >
            <option value="">仅手工导入结果（暂不连接服务）</option>
            {platforms.map((platform) => (
              <option value={platform.id} key={platform.id}>
                {platform.name} · {supportsLive(platform) ? "可调用生成" : "导入结果"}
              </option>
            ))}
          </select>
        </Field>
        <Field label="平台名称">
          <input
            className="case-input"
            name="platform_label"
            value={platformLabel}
            onChange={(event) => setPlatformLabel(event.target.value)}
            list="comparison-platform-names"
            required
            maxLength={200}
          />
          <datalist id="comparison-platform-names">
            <option value="自研平台" />
            <option value="Semantica" />
            <option value="Auto-Ontology" />
            <option value="其他平台" />
          </datalist>
        </Field>
      </div>
      {platforms.some(platform => platform.id === platformId && platform.adapter_type === "auto-ontology-bridge") && <SchemaInputHint />}
      <Field label="这版改了什么？（选填）">
        <textarea className="case-input" name="notes" rows={3} maxLength={10000} placeholder="记录模型、提示词、参数或建模策略的变化，方便解释比较结果。" />
      </Field>
      {hasCaseArtifacts && (
        <label className="flex items-start gap-3 rounded-lg bg-teal-50 p-3 text-sm text-teal-900">
          <input type="checkbox" name="copy_case_artifacts" className="mt-1 accent-teal-700" />
          <span>复制案例中已有的建模过程作为这个版本的起始结果
            <span className="mt-1 block text-xs leading-6 text-teal-800">只适用于这些结果确实属于此平台的情况；原始记录会保留。</span>
          </span>
        </label>
      )}
      <div className="flex flex-wrap items-center gap-4">
        <button className="case-button" disabled={busy}>{busy ? "正在创建…" : "创建平台版本"}</button>
        <Link to={"/platforms?case_id=" + encodeURIComponent(caseId)} className="text-sm text-teal-800 underline">配置生成平台 →</Link>
      </div>
    </form>
  );
}

export function ArtifactForm({
  base, variant, documents, artifacts, currentInputHash, revision, onSaved, onClose,
}: {
  base: string;
  variant: ComparisonVariant;
  documents: CaseDocument[];
  artifacts: ComparisonArtifact[];
  currentInputHash: string;
  revision?: ComparisonArtifact;
  onSaved: Saved;
  onClose: () => void;
}) {
  const draft = useDraft(draftKey(base, `artifact:${variant.id}${revision ? `:revision:${revision.id}` : ""}`), {
    stage: revision?.stage ?? ("candidates" as CaseStage), format: revision?.format ?? ("json" as ArtifactFormat), content: revision?.content ?? "", title: revision ? `${revision.title.slice(0, 192)}（修订）` : "", titleSuggestion: "",
    explanation: revision?.explanation ?? "", source_location: revision?.source_location ?? "", source_document_ids: revision?.source_document_ids ?? [] as string[],
  });
  const { value, update } = draft;
  const { content } = value;
  const format = Object.hasOwn(MODEL_FORMATS, value.format) ? value.format : "json";
  const lock = useFormLock();
  const [reading, setReading] = useState(false);
  const busy = lock.busy || reading;
  const [error, setError] = useState<string | null>(null);
  const sorted = [...artifacts].sort((a, b) => b.created_at.localeCompare(a.created_at));

  async function readFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file || busy) return;
    setReading(true);
    try {
      const imported = await readModelFile(file);
      update({ ...imported, title: !value.title.trim() || value.title === value.titleSuggestion ? imported.title : value.title, titleSuggestion: imported.title });
      setError(null);
    } catch (reason) {
      setError(`「${file.name}」：${(reason as Error).message}`);
    } finally { setReading(false); }
  }

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const issue = !value.title.trim() ? "请填写结果名称。" : modelContentError(format, content);
    if (issue) { setError(issue); return; }
    if (!lock.begin()) return;
    setError(null);
    try {
      await request(
        base + "/variants/" + encodeURIComponent(variant.id) + "/artifacts",
        jsonBody({
          stage: value.stage,
          title: value.title,
          format,
          content,
          explanation: value.explanation,
          source_document_ids: value.source_document_ids.filter(id => documents.some(doc => doc.id === id)),
          source_location: value.source_location,
        }),
      );
      draft.clear();
      await onSaved("结果已追加，可检查新结果。历史报告保持不变。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      lock.end();
    }
  }

  return (
    <section className="case-panel space-y-5">
      <div className="flex flex-wrap justify-between gap-3">
        <div>
          <h3 className="text-lg font-semibold">{revision ? "修订" : "导入"}：{variant.name}</h3>
        </div>
        <button className="text-sm text-teal-800 underline" disabled={busy} onClick={onClose}>收起录入</button>
      </div>
      <p className="case-help">保存会追加结果，不覆盖原件或旧报告。</p>
      <form className="space-y-4" onSubmit={submit}>
        <ErrorNotice error={error} />
        <DraftWarning failed={draft.storageFailed} />
        <fieldset disabled={busy} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="结果格式">
            <select className="case-input" value={format} onChange={(event) => update({ format: event.target.value as ArtifactFormat })}>
              {Object.entries(MODEL_FORMATS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
            </select>
          </Field>
        </div>
        <Field label="结果名称">
          <input className="case-input" value={value.title} onChange={event => update({ title: event.target.value })} required maxLength={200} placeholder="例如：平台导出的建模结果" />
        </Field>
        <Field label="实际中间结果">
          <textarea className="case-input font-mono" value={content} onChange={(event) => update({ content: event.target.value })} rows={7} required maxLength={MODEL_LIMIT} placeholder="粘贴平台的原始 JSON、TTL 或阶段输出。" />
        </Field>
        {content.trim() && <ErrorNotice error={modelContentError(format, content)} />}
        <Field label="或从文本文件填入" help="选择有效文件后，会替换当前的结果内容。">
          <input type="file" className="case-input" onChange={(event) => void readFile(event)} />
        </Field>
        <details><summary className="cursor-pointer text-sm font-medium text-teal-800">阶段、说明与来源</summary><div className="mt-3 space-y-4">
        <Field label="建模阶段"><select className="case-input" value={value.stage} onChange={event => update({ stage: event.target.value as CaseStage })}>{CASE_STAGES.map(stage => <option key={stage.value} value={stage.value}>{stage.label}</option>)}</select></Field>
        <Field label="版本说明（选填）">
          <textarea className="case-input" value={value.explanation} onChange={event => update({ explanation: event.target.value })} rows={3} maxLength={30_000} />
        </Field>
        {documents.length > 0 && (
          <fieldset>
            <legend className="case-label">引用原始资料</legend>
            <div className="flex flex-wrap gap-3">
              {documents.map((document) => (
                <label className="flex items-center gap-2 text-sm" key={document.id}>
                  <input className="accent-teal-700" type="checkbox" checked={value.source_document_ids.includes(document.id)} disabled={!value.source_document_ids.includes(document.id) && value.source_document_ids.length >= 50} onChange={event => update({ source_document_ids: event.target.checked ? [...value.source_document_ids, document.id] : value.source_document_ids.filter(id => id !== document.id) })} />
                  {document.filename}
                </label>
              ))}
            </div>
          </fieldset>
        )}
        <Field label="证据位置（选填）">
          <input className="case-input" value={value.source_location} onChange={event => update({ source_location: event.target.value })} maxLength={2000} placeholder="例如：第 4 页，第 2 段；或平台运行编号" />
        </Field>
        </div></details>
        <button className="case-button" disabled={busy}>{reading ? "正在读取…" : lock.busy ? "正在保存…" : revision ? "保存为新修订" : "保存结果"}</button>
        </fieldset>
      </form>
      {sorted.length > 0 && (
        <div className="space-y-3 border-t border-zinc-100 pt-5">
          <h4 className="text-sm font-semibold">这个版本的已有记录</h4>
          {sorted.map((artifact, index) => {
            const latest = sorted.findIndex((item) => item.stage === artifact.stage) === index;
            return (
              <details className="comparison-artifact rounded-lg border border-zinc-200 p-4" key={artifact.id}>
                <summary className="text-sm">
                  {stageLabel(artifact.stage)} · {artifact.title}
                  <span className="ml-2 text-xs text-zinc-500">{latest ? "阶段最新" : "历史记录"} · {artifact.origin === "live" ? "平台生成" : "手工导入"} · {dateText(artifact.created_at)}</span>
                </summary>
                {artifact.input_hash !== currentInputHash && <p className="mb-3 text-xs text-amber-800">记录所用资料与当前案例不一致，需要核对输入。</p>}
                <pre className="case-code">{artifact.content}</pre>
                <p className="mt-3 whitespace-pre-wrap text-sm leading-7 text-zinc-600">{artifact.explanation}</p>
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
}

export function ComparisonScheduleForm({
  base, schedule, variants, worker, onSaved, inputHash, inputDirty,
}: {
  base: string;
  schedule: ComparisonSchedule;
  inputHash: string;
  inputDirty: boolean;
  variants: ComparisonVariant[];
  platforms: PlatformOption[];
  worker: CaseWorkerStatus;
  onSaved: Saved;
}) {
  const [enabled, setEnabled] = useState(schedule.enabled);
  const [cadence, setCadence] = useState(schedule.cadence);
  const [mode, setMode] = useState<ComparisonMode>(schedule.mode);
  const [selected, setSelected] = useState(schedule.variant_ids);
  const [baseline, setBaseline] = useState(schedule.baseline_variant_id || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const chosen = variants.filter((variant) => selected.includes(variant.id));
  const hasLive = chosen.some((variant) => supportsLive(variant.platform_snapshot));
  const hasLegacy = chosen.some(legacyConfiguration);

  const {issue, retry: retryPreflight} = useInputPreflight(base, selected, inputHash, enabled && mode === "live" && hasLive && !inputDirty);
  const inputReady = !inputDirty && !issue;

  function toggle(id: string, checked: boolean) {
    const next = checked ? [...selected, id] : selected.filter((value) => value !== id);
    setSelected(next);
    if (!next.includes(baseline)) setBaseline(next[0] || "");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const time = String(new FormData(form).get("next_run_at") || "");
    setBusy(true);
    setError(null);
    try {
      const body = enabled ? {
        enabled, cadence, mode, variant_ids: selected, baseline_variant_id: baseline || null,
        ...(time ? { next_run_at: new Date(time).toISOString() } : {}),
      } : { enabled: false };
      await request(base + "/schedule", jsonBody(body, "PATCH"));
      await onSaved(enabled ? "定期平台对比已开启。" : "定期平台对比已关闭。");
      form.reset();
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_290px]">
      <form className="case-panel space-y-5" onSubmit={save}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="text-lg font-semibold">定期对比这些平台版本</h3>
          <span className={"case-badge " + (schedule.enabled ? "bg-teal-50 text-teal-800" : "bg-zinc-100 text-zinc-500")}>{schedule.enabled ? "计划已开启" : "默认关闭 · 尚未开启"}</span>
        </div>
        <p className="case-help">每次执行都保存共同资料、检查规则和平台结果。这里的计划独立于原有单案例复评。</p>
        <ErrorNotice error={error} />
        <label className="flex items-center gap-3 text-sm font-semibold">
          <input className="accent-teal-700" type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} />
          启用定期平台对比
        </label>
        <fieldset disabled={!enabled} className="space-y-5 disabled:opacity-60">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="执行方式">
              <select className="case-input" value={mode} onChange={(event) => setMode(event.target.value as ComparisonMode)}>
                <option value="stored">重评最新录入的结果</option>
                <option value="live">已配置的平台重新生成，再对比</option>
              </select>
            </Field>
            <Field label="频率">
              <select className="case-input" value={cadence} onChange={(event) => setCadence(event.target.value as "daily" | "weekly")}>
                <option value="weekly">每周一次（每 7 天）</option>
                <option value="daily">每天一次（每 24 小时）</option>
              </select>
            </Field>
          </div>
          <fieldset>
            <legend className="case-label">参与计划的平台版本（2–8 个）</legend>
            <div className="grid gap-3 sm:grid-cols-2">
              {variants.map((variant) => (
                <label key={variant.id} className="flex min-w-0 items-start gap-2 text-sm">
                  <input className="mt-1 accent-teal-700" type="checkbox" checked={selected.includes(variant.id)} disabled={!selected.includes(variant.id) && selected.length >= 8} onChange={(event) => toggle(variant.id, event.target.checked)} />
                  <span className="min-w-0 [overflow-wrap:anywhere]">{variant.name}<span className="case-help block">{variant.platform_label} · {variant.version}</span></span>
                </label>
              ))}
            </div>
          </fieldset>
          <Field label="对比基线">
            <select className="case-input" value={baseline} onChange={(event) => setBaseline(event.target.value)} required={enabled}>
              <option value="">选择已参与计划的版本</option>
              {variants.filter((variant) => selected.includes(variant.id)).map((variant) => <option key={variant.id} value={variant.id}>{variant.name} · {variant.version}</option>)}
            </select>
          </Field>
          <Field label="第一次执行时间（选填）" help="按浏览器本地时区填写；留空按所选周期安排。">
            <input className="case-input" type="datetime-local" name="next_run_at" />
          </Field>
        </fieldset>
        {enabled && mode === "live" && <p className="rounded-lg bg-amber-50 p-3 text-xs leading-6 text-amber-900">开启后会按周期把案例资料发送给配置的服务；服务可能使用收费模型。已配置的平台重新生成，手工基线沿用当前结果。{!hasLive && " 当前所选版本还没有可调用的固定配置。"}{hasLegacy && " 所选旧版本没有配置快照，请新建平台版本。"}{!inputReady && (inputDirty ? " 请先保存共同输入。" : issue)}</p>}
        {enabled && mode === "live" && hasLive && !inputDirty && issue && <button type="button" className="text-sm text-teal-800 underline" onClick={retryPreflight}>重新检查共同输入</button>}
        <button className="case-button" disabled={busy || (enabled && (selected.length < 2 || !baseline || (mode === "live" && (!hasLive || hasLegacy || !inputReady))))}>{busy ? "正在保存…" : "保存对比计划"}</button>
      </form>
      <aside className="space-y-4">
        <WorkerNotice worker={worker} />
        <section className="case-panel !p-5 text-sm">
          <h4 className="font-semibold">已保存的计划</h4>
          <dl className="mt-4 space-y-3 text-xs text-zinc-600">
            <div><dt>下一次</dt><dd className="mt-1 font-medium text-zinc-900">{schedule.enabled ? dateText(schedule.next_run_at) : "未安排"}</dd></div>
            <div><dt>上一次</dt><dd className="mt-1">{schedule.last_run_at ? dateText(schedule.last_run_at) : "尚未执行"}</dd></div>
          </dl>
          {schedule.last_error && <p className="mt-4 text-xs leading-6 text-rose-800">{schedule.last_error}</p>}
        </section>
      </aside>
    </div>
  );
}
