import { generationMode, modeLabel } from "ontology-evaluation-server/shared/platform-catalog";
import { Link, useSearchParams } from "react-router";
import { useCallback, useEffect, useRef, useState } from "react";
import type { CaseDetail } from "ontology-evaluation-server/shared/case-types";
import type {
  ComparisonDetail, ComparisonMode, ComparisonRun, ComparisonVariant,
} from "ontology-evaluation-server/shared/comparison-types";
import {
  dateText, EmptyState, ErrorNotice, jsonBody, request,
} from "../../_components";
import { ArtifactForm, ComparisonScheduleForm, InputSelectionForm, SchemaInputHint, VariantForm } from "./forms";
import ComparisonResults from "./results";
import { type PlatformOption, RunBadge, SelectionCount, legacyConfiguration, useInputPreflight, VersionHealth } from "./ui";
import { liveInputIssue, liveInputModes, liveRunLabel, supportsLive } from "./generation";
import { comparisonLocation, comparisonSearch, type View } from "./navigation";
import { cleanComparisonSelection, comparisonRunParticipants, type ComparisonSelection } from "../../workflow";
import { draftKey, readDraft, writeDraft } from "../../session";
import { useFormLock } from "../../use-draft";

type Loaded = {
  detail: ComparisonDetail;
  caseData: CaseDetail;
  platforms: PlatformOption[];
};

export default function ComparisonWorkbench({ caseId }: { caseId: string }) {
  const [data, setData] = useState<ComparisonDetail | null>(null);
  const [caseData, setCaseData] = useState<CaseDetail | null>(null);
  const [platforms, setPlatforms] = useState<PlatformOption[]>([]);
  const [readError, setReadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [searchParams, setSearchParams] = useSearchParams();
  const [showCreate, setShowCreate] = useState(false);
  const [editingVariantId, setEditingVariantId] = useState<string | null>(null);
  const [selection, setSelection] = useState<ComparisonSelection>({ ids: [], baseline: "" });
  const [selectionNotSaved, setSelectionNotSaved] = useState(false);
  const runLock = useFormLock();
  const busy = runLock.busy;
  const [inputDirty, setInputDirty] = useState(false);
  const initialized = useRef(false);
  const readRevision = useRef(0);
  const base = "/api/cases/" + encodeURIComponent(caseId) + "/comparisons";
  const caseUrl = "/cases/" + encodeURIComponent(caseId);
  const selectionKey = draftKey(base, "participants");
  const { ids: selected, baseline } = cleanComparisonSelection(selection, data?.variants.map(v => v.id) ?? []);
  const participants = comparisonRunParticipants({ ids: selected, baseline });
  const { view, activeRun, invalidRun } = comparisonLocation(searchParams, data?.runs ?? []);
  const locationRef = useRef({ searchParams, setSearchParams });

  useEffect(() => {
    locationRef.current = { searchParams, setSearchParams };
  }, [searchParams, setSearchParams]);

  function navigate(nextView: View, runId?: string) {
    const current = locationRef.current;
    current.setSearchParams(comparisonSearch(current.searchParams, nextView, runId), { preventScrollReset: true });
  }

  useEffect(() => {
    if (view === "results" && activeRun && !searchParams.has("run")) {
      setSearchParams(comparisonSearch(searchParams, view, activeRun.id), { replace: true, preventScrollReset: true });
    }
  }, [view, activeRun, searchParams, setSearchParams]);

  const read = useCallback(async (): Promise<Loaded> => {
    const [detail, currentCase, profiles] = await Promise.all([
      request<ComparisonDetail>(base),
      request<CaseDetail>("/api/cases/" + encodeURIComponent(caseId)),
      request<{ platforms: PlatformOption[] }>("/api/platforms"),
    ]);
    return { detail, caseData: currentCase, platforms: profiles.platforms };
  }, [base, caseId]);

  const apply = useCallback((loaded: Loaded) => {
    setData(loaded.detail);
    setCaseData(loaded.caseData);
    setPlatforms(loaded.platforms);
    setReadError(null);
    if (!initialized.current) {
      initialized.current = true;
      const previous = loaded.detail.runs[0];
      const available = loaded.detail.variants.map(variant => variant.id);
      const initial = previous ? { ids: previous.members.map(member => member.variant.id), baseline: previous.baseline_variant_id ?? "" }
        : { ids: available.length === 1 ? available : [], baseline: "" };
      setSelection(cleanComparisonSelection(readDraft(selectionKey, initial), available));
      setShowCreate(loaded.detail.variants.length === 0);
    }
  }, [selectionKey]);

  const refresh = useCallback(async () => {
    const revision = ++readRevision.current;
    try {
      const loaded = await read();
      if (revision === readRevision.current) apply(loaded);
    } catch {
      if (revision === readRevision.current) setReadError("平台评估数据刷新失败，请重试。");
    }
  }, [read, apply]);

  useEffect(() => {
    void refresh();
    const timer = setInterval(() => void refresh(), 5000);
    return () => clearInterval(timer);
  }, [refresh]);

  async function saved(text: string) {
    setMessage(text);
    setError(null);
    await refresh();
  }

  async function created(variant: ComparisonVariant) {
    await saved("已创建「" + variant.name + "」。可以录入结果；已固定完整服务配置的版本也可生成新结果。");
    if (selected.length < 8) remember({ ids: [...selected, variant.id], baseline });
    setEditingVariantId(supportsLive(variant.platform_snapshot) ? null : variant.id);
    setShowCreate(false);
  }

  function toggleVariant(id: string, checked: boolean) {
    const next = checked ? [...selected, id] : selected.filter((value) => value !== id);
    remember({ ids: next, baseline: next.includes(baseline) ? baseline : "" });
  }

  function remember(next: ComparisonSelection) {
    setSelection(next);
    setSelectionNotSaved(!writeDraft(selectionKey, next));
  }

  async function start(mode: ComparisonMode, repeat?: ComparisonRun) {
    if (!repeat && !participants) return;
    if (!runLock.begin()) return;
    setError(null);
    try {
      const { run } = await request<{ run: ComparisonRun }>(
        base + "/runs",
        jsonBody(repeat ? { repeat_run_id: repeat.id } : { ...participants, mode }),
      );
      setData(current => current && { ...current, runs: [run, ...current.runs.filter(existing => existing.id !== run.id)] });
      navigate("results", run.id);
      void saved(run.status === "queued" ? "生成任务已加入队列，等待后台评测服务执行。" : "本轮检查结果已保存。");
    } catch (reason) {
      setError((reason as Error).message);
    } finally {
      runLock.end();
    }
  }

  const selectedVariants = data?.variants.filter(variant => selected.includes(variant.id)) ?? [];
  const liveCount = selectedVariants.filter(variant => supportsLive(variant.platform_snapshot)).length;
  const modes = liveInputModes(selectedVariants.map(variant => variant.platform_snapshot));
  const schemaMode = modes.has("schema_to_terms");
  const liveAction = liveRunLabel(modes, selected.length > 1);
  const inputDocuments = caseData?.documents.filter(document => data?.input_document_ids.includes(document.id)) ?? [];
  const localIssue = liveInputIssue(modes, inputDocuments);
  const preflight = useInputPreflight(base, selected, data?.input_hash ?? "", liveCount > 0 && !inputDirty && !localIssue);
  const issue = localIssue || preflight.issue;
  if (!data || !caseData) {
    return (
      <div className="space-y-5">
        <Link to={caseUrl + "?intent=platform"} className="text-sm text-teal-800">返回案例</Link>
        <ErrorNotice error={readError} />
        {!readError && <p role="status" className="py-16 text-center text-zinc-500">正在读取平台对比工作区…</p>}
        {readError && <button className="case-button-secondary" onClick={() => void refresh()}>重试刷新</button>}
      </div>
    );
  }

  const previous = activeRun ? data.runs.find((run) => run.id === activeRun.previous_run_id) : undefined;
  const runLabel = (index: number) => `第 ${data.runs.length - index} 轮${index === 0 ? " · 最新" : ""}`;
  const editingVariant = data.variants.find((variant) => variant.id === editingVariantId);
  const hasLegacy = selectedVariants.some(legacyConfiguration);
  const inputReady = !inputDirty && !issue;
  const hasStoredResults = selected.some(id => data.artifacts.some(artifact => artifact.variant_id === id));
  const missingStored = selectedVariants.filter(v => !data.artifacts.some(a => a.variant_id === v.id));
  const validSelection = participants !== null;
  const ruleCount = caseData.rules.filter((rule) => rule.enabled).length;
  const scheduleKey = [
    data.schedule.enabled, data.schedule.cadence, data.schedule.mode,
    data.schedule.variant_ids.join(","), data.schedule.baseline_variant_id,
  ].join("|");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link to={caseUrl + "?intent=platform"} className="text-sm text-teal-800 hover:underline">返回案例目标与资料</Link>
        <Link to={"/platforms?case_id=" + encodeURIComponent(caseId)} className="text-sm text-teal-800 underline">配置生成平台 →</Link>
      </div>
      <section className="rounded-2xl bg-[#123f36] px-6 py-7 text-white sm:px-8">
        <p className="text-xs font-semibold tracking-widest text-teal-200">COMPARE · ITERATE · EXPLAIN</p>
        <div className="mt-3 flex flex-col items-start justify-between gap-5 sm:flex-row">
          <div className="min-w-0 w-full sm:w-auto sm:flex-1">
            <h2 className="text-3xl font-semibold tracking-tight">生成、检查与平台对比</h2>
            <p className="mt-3 break-words text-sm leading-7 text-teal-50/85">{caseData.case.title}</p>
            <p className="mt-2 max-w-2xl text-xs leading-6 text-teal-100/75">
              同一份资料，同一套检查。让各平台的每个版本留下独立结果，再用证据解释变化。
            </p>
          </div>
          <div className="flex gap-6 text-center">
            <div><p className="text-2xl font-semibold">{data.variants.length}</p><p className="mt-1 text-xs text-teal-100">平台版本</p></div>
            <div><p className="text-2xl font-semibold">{data.runs.length}</p><p className="mt-1 text-xs text-teal-100">运行轮次</p></div>
          </div>
        </div>
      </section>
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-200 bg-white/70 px-5 py-3">
        <p className="case-help">当前共同条件：{data.input_document_ids.length} 份选定输入（保留 {caseData.documents.length} 份原件） · {ruleCount} 条启用要求</p>
        <div className="flex flex-wrap gap-3 text-sm text-teal-800"><Link className="underline" to={caseUrl + "?intent=platform&tab=materials"}>管理资料</Link><Link className="underline" to={caseUrl + "?intent=platform&tab=checks"}>设置检查要求</Link></div>
      </div>
      <section className="case-readiness space-y-2" aria-label="平台版本就绪状态">
        <p className="text-sm"><strong>检查平台版本结果：</strong>{hasStoredResults ? "所选版本已有结果，不调用外部平台，也不需要后台服务在线。" : data.artifacts.length ? "请选择保存过结果的版本。" : "先为版本导入或生成结果；已有结果不需要原始附件。"}</p>
        <p className="text-sm"><strong>生成新结果：</strong>{!liveCount ? "请选择已配置生成服务的版本，并确认输入资料。" : !data.worker.online ? "后台服务离线；可排队，服务上线后才会执行。" : "后台服务在线；仍需确认输入和版本连接，生成是否成功以实际运行记录为准。"}</p>
        {schemaMode && <SchemaInputHint />}
      </section>
      <InputSelectionForm schemaMode={schemaMode} graphMode={modes.has("graph_to_ontology")} key={data.input_document_ids.join(",") + "|" + caseData.documents.map((doc) => doc.id).join(",") + "|" + data.input_selection_explicit} base={base} documents={caseData.documents} selectedIds={data.input_document_ids} explicit={data.input_selection_explicit} onSaved={saved} onDirtyChange={setInputDirty} />
      <ErrorNotice error={error} />
      {readError && <div className="space-y-2"><ErrorNotice error={readError} /><button className="case-button-secondary" onClick={() => void refresh()}>重试刷新</button></div>}
      {message && (
        <div role="status" className="flex items-center justify-between gap-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
          <p>{message}</p>
          <button className="px-2" aria-label="关闭提示" onClick={() => setMessage("")}>×</button>
        </div>
      )}
      <nav className="comparison-tabs" aria-label="平台对比工作区">
        {([
          ["versions", "平台与版本"],
          ["results", "运行结果 · " + data.runs.length],
          ["schedule", "定期对比"],
        ] as [View, string][]).map(([value, label]) => (
          <button key={value} aria-pressed={view === value} onClick={() => navigate(value, value === "results" && !searchParams.has("run") ? activeRun?.id : undefined)}>{label}</button>
        ))}
      </nav>

      {view === "versions" && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div><h3 className="text-lg font-semibold">选择本轮使用的平台版本</h3><p className="case-help mt-2">每个平台每个版本的阶段结果独立保存，不会混用。</p></div>
            <button className="case-button-secondary" onClick={() => setShowCreate((current) => !current)}>{showCreate ? "收起创建" : "+ 添加平台版本"}</button>
          </div>
          {showCreate && <VariantForm caseId={caseId} base={base} platforms={platforms} hasCaseArtifacts={caseData.artifacts.length > 0} onCreated={created} />}
          {data.variants.length === 0 ? (
            <EmptyState title="先添加一个平台版本">一个版本就能生成并检查；选两个以上可比较。可以先手工导入真实产物，也可以连接服务后生成。</EmptyState>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {data.variants.map((variant) => {
                const artifacts = data.artifacts.filter((artifact) => artifact.variant_id === variant.id);
                const stageCount = new Set(artifacts.map((artifact) => artifact.stage)).size;
                const platform = variant.platform_snapshot;
                const mode = generationMode(platform);
                const legacy = legacyConfiguration(variant);
                const checked = selected.includes(variant.id);
                return (
                  <article key={variant.id} className="comparison-variant" data-selected={checked}>
                    <div className="flex items-start justify-between gap-3">
                      <label className="flex min-w-0 cursor-pointer items-start gap-3">
                        <input className="mt-1 accent-teal-700" type="checkbox" checked={checked} disabled={busy || (!checked && selected.length >= 8)} onChange={(event) => toggleVariant(variant.id, event.target.checked)} />
                        <span className="min-w-0"><span className="block break-words font-semibold [overflow-wrap:anywhere]">{variant.name}</span><span className="mt-2 block text-xs text-zinc-500 [overflow-wrap:anywhere]">{variant.platform_label} · {variant.version}</span></span>
                      </label>
                      {selected.length > 1 && checked && <label className="flex shrink-0 cursor-pointer items-center gap-1.5 text-xs text-teal-800"><input type="radio" name="baseline" value={variant.id} checked={baseline === variant.id} disabled={busy} onChange={() => remember({ ids: selected, baseline: variant.id })} className="accent-teal-700" />基线</label>}
                    </div>
                    {variant.notes && <p className="mt-4 line-clamp-3 whitespace-pre-wrap text-xs leading-6 text-zinc-600">{variant.notes}</p>}
                    <div className="mt-4 flex flex-wrap items-center gap-3 text-xs text-zinc-500">
                      <span className={"case-badge " + (supportsLive(platform) ? "bg-blue-50 text-blue-800" : "bg-zinc-100 text-zinc-600")}>{legacy ? "旧版本 · 未保存生成配置" : supportsLive(platform) ? "已固定生成配置" : "手工导入结果"}</span>
                      <span>{stageCount} 个阶段 · {artifacts.length} 条记录</span>
                    </div>
                    {platform && <p className="mt-3 break-words [overflow-wrap:anywhere] text-xs text-zinc-600">固定配置：{mode && modeLabel(mode) + " · "}{mode === "graph_to_ontology" ? "无需模型" : platform.model_name || (mode === "schema_to_terms" ? "未指定请求模型" : "服务默认模型")} · {platform.endpoint || "未固定服务地址；如需生成请配置后新建版本"}</p>}
                    {supportsLive(platform) && <VersionHealth url={base + "/variants/" + encodeURIComponent(variant.id) + "/health"} />}
                    {legacy && <p className="mt-3 text-xs leading-6 text-amber-800">旧结果仍可比较。重新生成请按所需配置新建版本，不能从当前连接设置推断旧版模型。</p>}
                    <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-100 pt-4">
                      <button className="text-sm font-medium text-teal-800 underline" onClick={() => setEditingVariantId(editingVariantId === variant.id ? null : variant.id)}>{editingVariantId === variant.id ? "收起结果录入" : "录入 / 查看这个版本的结果"}</button>
                      <span className="text-[10px] text-zinc-400">{dateText(variant.created_at)}</span>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {editingVariant && (
            <ArtifactForm key={editingVariant.id} base={base} variant={editingVariant} documents={inputDocuments} artifacts={data.artifacts.filter((artifact) => artifact.variant_id === editingVariant.id)} currentInputHash={data.input_hash} onSaved={saved} onClose={() => setEditingVariantId(null)} />
          )}
          {data.variants.length > 0 && <section className="case-panel !border-teal-200">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h3 className="text-lg font-semibold">发起下一轮</h3>
              <SelectionCount count={selected.length} />
            </div>
            <p className="case-help mt-3 break-words">本轮参与：{selectedVariants.length ? selectedVariants.map(v => `${v.name}（${v.version}）${selected.length > 1 && v.id === baseline ? " · 基线" : ""}`).join("、") : "尚未选择"}。运行会固定当前资料、要求和所选版本。</p>
            {selected.length > 1 && !baseline && <p className="mt-2 text-sm text-amber-800">请明确选择一个基线版本。</p>}
            {selectionNotSaved && <p className="mt-2 text-sm text-amber-800" role="status">当前选择未能暂存，离开后请重新核对参与版本与基线。</p>}
            {!ruleCount && <p className="mt-3 text-sm text-amber-800">尚未配置共同要求，运行不会得出检查结论。<Link className="underline" to={caseUrl + "?intent=platform&tab=checks"}>设置检查要求</Link></p>}
            <div className="mt-5 grid gap-4 md:grid-cols-2">
              <div className="rounded-xl border border-zinc-200 p-4">
                <h4 className="text-sm font-semibold">检查已有结果</h4>
                <p className="case-help mt-2">直接检查各版本每个阶段最新的产物，不调用外部平台。</p>
                <button className="case-button-secondary mt-4" disabled={busy || !validSelection || !hasStoredResults || inputDirty} onClick={() => void start("stored")}>{busy ? "正在提交…" : "检查平台版本结果"}</button>
                {!hasStoredResults && <p className="case-help mt-2">先生成或录入结果，再按当前规则检查。</p>}
                {!!missingStored.length && hasStoredResults && <p className="case-help mt-2 !text-amber-800">以下版本尚无已存结果：{missingStored.map(v => v.name).join("、")}。这些版本不会得出有效检查结论。</p>}
              </div>
              <div className="rounded-xl border border-teal-200 bg-teal-50/30 p-4">
                 <h4 className="text-sm font-semibold">{schemaMode && modes.size === 1 ? "调用平台提取术语与字段映射" : "调用平台生成结果"}</h4>
                <p className="case-help mt-2">仅将本轮选定的资料发给 {liveCount} 个生成服务。{selected.length > liveCount && "手工平台沿用已存结果。"}</p>
                 <button className="case-button mt-4" disabled={busy || !validSelection || liveCount === 0 || hasLegacy || !inputReady} onClick={() => void start("live")}>{busy ? "正在提交…" : !data.worker.online ? `${liveAction}（加入队列）` : liveAction}</button>
                 {liveCount === 0 && <p className="case-help mt-2">先创建至少一个固定了生成配置的版本。</p>}
                {hasLegacy && <p className="case-help mt-2">所选旧版本没有配置快照，请新建版本后生成；已存结果仍可比较。</p>}
                 {liveCount > 0 && !inputReady && <p className="case-help mt-2">{inputDirty ? "请先保存共同输入选择。" : issue}{!inputDirty && !localIssue && <button className="ml-2 text-teal-800 underline" type="button" onClick={preflight.retry}>重新检查</button>}</p>}
                 {schemaMode && <p className="case-help mt-2">只提取单表术语和字段显示名映射，不编译完整本体。执行时会把所选表结构发给已配置的 OpenAI 模型，可能产生费用；请勿选用敏感资料。</p>}
              </div>
            </div>
            {!data.worker.online && liveCount > 0 && <p className="mt-4 text-xs leading-6 text-amber-800">后台服务当前离线。生成任务会排队，服务恢复后执行；已录入结果仍可立即比较。</p>}
             {!schemaMode && <p className="case-help mt-4">生成所需格式取决于平台模式；文字模式接收 UTF-8 文本、Markdown、JSON、CSV、TTL 等，共计最多 100,000 字符。PDF / Word 可保留为资料证据，在外部平台处理后导入阶段结果。</p>}
          </section>}
        </div>
      )}

      {view === "results" && (
        <div className="space-y-5">
          {invalidRun && <div className="space-y-3">
            <ErrorNotice error="链接中的运行轮次不存在或不属于当前案例。请重新选择轮次，当前没有展示其他轮次的结果。" />
            {data.runs[0] && <button className="case-button-secondary" onClick={() => navigate("results", data.runs[0].id)}>查看最新轮次</button>}
          </div>}
          {data.runs.length === 0 ? (
            <EmptyState title="还没有生成或对比记录">在“平台与版本”中选择一个生成版本，或选择多个版本进行对比。</EmptyState>
          ) : (
            <>
              <section className="case-panel !py-4">
                <label className="block">
                  <span className="case-label">查看运行轮次</span>
                  <select className="case-input" value={activeRun?.id || ""} onChange={(event) => navigate("results", event.target.value)}>
                    {invalidRun && <option value="" disabled>链接中的轮次不可用，请选择</option>}
                    {data.runs.map((run, index) => <option value={run.id} key={run.id}>{runLabel(index)} · {dateText(run.created_at)} · {run.mode === "live" ? liveRunLabel(liveInputModes(run.members.map(member => member.platform)), run.members.length > 1) : run.members.length === 1 ? "结果检查" : "已有结果对比"} · {run.members.map((member) => member.variant.name).join(" / ")}</option>)}
                  </select>
                </label>
                {activeRun && <p className="mt-3 text-sm font-semibold text-teal-800" aria-live="polite">当前查看：{runLabel(data.runs.findIndex(run => run.id === activeRun.id))}</p>}
              </section>
              {activeRun && <ComparisonResults key={activeRun.id} run={activeRun} previous={previous} base={base} busy={busy} onRepeat={(run) => start(run.mode, run)}
                 onReviewed={updated => {
                   setData(current => current && { ...current, runs: current.runs.map(run => run.id === updated.id ? updated : run) });
                   void refresh();
                 }} />}
              <details className="case-panel">
                <summary className="cursor-pointer font-semibold">全部迭代记录（{data.runs.length}）</summary>
                <div className="mt-5 grid gap-3 md:grid-cols-2">
                  {data.runs.map((run, index) => (
                    <button className="comparison-history-button" aria-pressed={activeRun?.id === run.id} key={run.id} onClick={() => navigate("results", run.id)}>
                      <div className="flex flex-wrap items-center justify-between gap-3"><span className="text-sm font-semibold">{runLabel(index)}</span><RunBadge status={run.status} /></div>
                      <p className="mt-2 text-xs text-zinc-500">{dateText(run.created_at)}</p>
                      <p className="mt-2 text-xs leading-6 text-zinc-500">{run.members.map((member) => member.variant.name + " " + member.variant.version).join(" / ")}</p>
                      <p className="mt-2 text-xs text-teal-800">{run.mode === "live" ? "调用平台生成" : "检查已有结果"} · {run.trigger === "scheduled" ? "定期执行" : "手动执行"}</p>
                    </button>
                  ))}
                </div>
              </details>
            </>
          )}
        </div>
      )}

      {view === "schedule" && (
        <ComparisonScheduleForm key={scheduleKey} base={base} schedule={data.schedule} inputHash={data.input_hash} inputDirty={inputDirty} variants={data.variants} platforms={platforms} worker={data.worker} onSaved={saved} />
      )}
    </div>
  );
}
