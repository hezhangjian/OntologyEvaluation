import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { CaseDetail, CaseRun } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonArtifact, ComparisonDetail, ComparisonRun } from "ontology-evaluation-server/shared/comparison-types";
import { CheckBadge, dateText, ErrorNotice, jsonBody, request, stageLabel, SummaryCounts, VERDICT_LABELS } from "../_components";
import { draftKey } from "../session";
import { useDraft, useFormLock } from "../use-draft";
import { caseReadiness, tabSearch, type CaseTab } from "../workflow";
import { ArtifactForm, ComparisonScheduleForm, InputSelectionForm, VariantForm } from "./compare/forms";
import ComparisonResults from "./compare/results";
import { RunBadge, VersionHealth } from "./compare/ui";
import { supportsLive } from "./compare/generation";
import { Process, type OnSaved } from "./model-forms";
import { platformCheckIsStale, platformOutputs, platformResultLabels, storedPlatformRun, type PlatformProfile } from "./platform-flow";
import { GraphComparison } from "../../../features/model-graph/graph-workspace";
import { currentResults } from "../../../features/model-graph/sources";

export default function Outputs({ active, data, comparison, profiles, loadProfiles, base, url, saved, received, open }: {
  active: boolean;
  data: CaseDetail; comparison: ComparisonDetail | null; profiles: PlatformProfile[]; loadProfiles: () => Promise<unknown>;
  base: string; url: string; saved: OnSaved; received: (run: ComparisonRun, showReport?: boolean) => void; open: (tab: CaseTab) => void;
}) {
  const [query, setQuery] = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; artifact?: ComparisonArtifact } | null>(null);
  const [inputDirty, setInputDirty] = useState(false);
  const lock = useFormLock();
  const comparisonBase = `${base}/comparisons`;
  const selection = useDraft(draftKey(comparisonBase, "stored-selection"), { ids: [] as string[], baseline: "" });
  const ready = caseReadiness(data);
  const groups = comparison ? platformOutputs(comparison) : [];
  const resultLabels = platformResultLabels(comparison?.variants ?? []);
  const available = groups.filter(group => group.artifacts.length > 0);
  const activeSelection = selection.value.ids.filter(id => available.some(group => group.variant.id === id));
  const detail = query.get("detail");
  const runId = query.get("run");
  const report = runId === null ? comparison?.runs[0] : comparison?.runs.find(run => run.id === runId);
  const legacyHistory = query.get("tab") === "history";
  const showReport = detail === "platform-report";
  const reportPanel = useRef<HTMLElement>(null);
  const reportKey = report?.id;
  useEffect(() => {
    if (showReport && reportKey) reportPanel.current?.focus();
  }, [showReport, reportKey]);
  const busyLabel = lock.busy ? "正在检查…" : "检查已有结果";

  function reportSearch(id: string) {
    const next = tabSearch(query, "after"); next.set("detail", "platform-report"); next.set("run", id); return `?${next}`;
  }
  async function runCase() {
    if (!lock.begin()) return;
    setError(null);
    try {
      await request<{run: CaseRun}>(`${base}/runs`, jsonBody({}));
      await saved("检查已完成，可查看问题和补充人工复核。");
    } catch (reason) { setError((reason as Error).message); }
    finally { lock.end(); }
  }
  async function runPlatform(body: ReturnType<typeof storedPlatformRun> | { repeat_run_id: string }, report = false) {
    if (!lock.begin()) return;
    setError(null);
    try {
      const result = await request<{run: ComparisonRun}>(`${comparisonBase}/runs`, jsonBody(body));
      received(result.run, report || showReport);
    } catch (reason) { setError((reason as Error).message); }
    finally { lock.end(); }
  }

  return <div className="space-y-4">
    {active && !showReport && <GraphComparison results={currentResults(data, comparison)} preferPrior />}
    {active && comparison && showReport && <section ref={reportPanel} tabIndex={-1} className="scroll-mt-4 space-y-3" aria-label="平台报告">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h3 className="text-lg font-semibold">平台报告 · 本轮快照</h3>
        <button className="text-sm text-teal-800 underline" onClick={() => setQuery(tabSearch(query, "after"))}>返回当前结果</button>
      </div>
      {!report ? <ErrorNotice error={runId !== null ? "链接中的运行记录不存在或不属于此评估。" : "还没有平台运行记录。"} /> : <ComparisonResults key={report.id} run={report} history={comparison.runs} previous={comparison.runs.find(run => run.id === report.previous_run_id)} base={comparisonBase} busy={lock.busy} compact resultLabels={resultLabels} onRepeat={run => runPlatform({repeat_run_id:run.id}, true)} onReviewed={run => received(run)} />}
    </section>}
    <section className="case-panel space-y-2">
      <div className="flex flex-wrap items-start justify-between gap-2"><h3 className="text-lg font-semibold">{showReport ? "当前结果与检查" : "结果与检查"}</h3><button className="text-sm text-teal-800 underline" onClick={() => open("materials")}>返回资料</button></div>
      {data.case.expected_outcome && <p className="whitespace-pre-wrap break-words text-sm"><strong>预期：</strong>{data.case.expected_outcome}</p>}
      <p className="case-help">检查已存结果不会调用模型。业务含义与关系是否正确，仍需人工复核。</p>
      {!ready.ruleCount && <button className="text-sm text-teal-800 underline" onClick={() => open("before")}>添加检查要求</button>}
      <ErrorNotice error={error} />
    </section>
    {groups.filter(group => group.artifacts.length || group.generation).map(({ variant, artifacts, all, generation, check }) => {
      const latest = artifacts.find(item => item.stage === "candidates") ?? artifacts[0];
      const member = generation?.member;
      const stale = check && comparison && platformCheckIsStale(check.run, comparison.input_hash, data);
      const label = resultLabels.get(variant.id) ?? variant.name;
      return <article className="case-panel space-y-3" key={variant.id} aria-label={`${label} 的结果`}>
        <div className="flex flex-wrap items-start justify-between gap-3"><div><h3 className="break-words text-lg font-semibold">{label}</h3><p className="case-help">{variant.platform_label !== variant.name && `${variant.platform_label} · `}{latest ? latest.origin === "live" ? "平台生成" : "手工录入" : "尚无可用产物"}</p></div>{latest && <button className="case-button-secondary" disabled={lock.busy || !ready.ruleCount} onClick={() => void runPlatform(storedPlatformRun([variant.id]))}>{busyLabel}</button>}</div>
        {generation && <div className="flex flex-wrap items-center gap-2 text-sm"><strong>最近一次建模</strong><RunBadge status={member?.execution_status === "failed" ? "failed" : member?.execution_status === "completed" ? "completed" : member?.execution_status === "running" ? "running" : generation.run.status} /><Link className="text-teal-800 underline" to={reportSearch(generation.run.id)}>查看建模报告</Link></div>}
        <ErrorNotice error={member?.error ?? generation?.run.error ?? null} />
        {latest && <>
          <details className="rounded-lg bg-zinc-50 px-3 py-2"><summary className="cursor-pointer break-words text-sm font-medium">查看原始结果：{latest.title}</summary><pre className="case-code mt-2">{latest.content}</pre>{latest.explanation && <p className="mt-2 whitespace-pre-wrap break-words text-sm">{latest.explanation}</p>}</details>
          {check && check.run.snapshot.rules.length > 0 ? <>
            {stale && <p className="text-sm text-amber-800">资料或要求已更新，以下为上次检查。</p>}
            <Findings summary={check.member.summary} results={check.member.results} />
            <p className="case-help">人工复核：{check.member.reviews?.at(-1) ? VERDICT_LABELS[check.member.reviews.at(-1)!.verdict] : "待复核"}{!check.member.input_matches && " · 产物与本轮输入不一致"}</p>
            <Link className="text-sm text-teal-800 underline" to={reportSearch(check.run.id)}>检查报告 / 人工复核</Link>
          </> : <div className="flex flex-wrap items-center gap-3"><p className="case-help">当前结果尚无检查结论。</p>{check && <Link className="text-sm text-teal-800 underline" to={reportSearch(check.run.id)}>本轮报告 / 人工复核</Link>}</div>}
        </>}
        <div className="flex flex-wrap gap-3 text-sm"><button className="text-teal-800 underline" onClick={() => setEditing(editing?.id === variant.id && !editing.artifact ? null : { id: variant.id })}>导入结果</button>{latest && <button className="text-teal-800 underline" onClick={() => setEditing({id: variant.id, artifact: latest})}>起草修订</button>}</div>
        <details><summary className="case-help cursor-pointer">过程、版本与来源</summary><div className="mt-2 space-y-2"><p className="case-help">{variant.version} · {dateText(variant.created_at)}{variant.notes && ` · ${variant.notes}`}</p>{all.map(artifact => <details key={artifact.id} className="rounded-lg border border-zinc-200 p-2 text-sm"><summary className="cursor-pointer break-words">{stageLabel(artifact.stage)} · {artifact.title} · {artifact.origin === "live" ? "平台生成" : "手工录入"}</summary><pre className="case-code mt-2">{artifact.content}</pre><p className="case-help break-words">{[...artifact.source_document_ids.map(id => data.documents.find(doc => doc.id === id)?.filename ?? id), artifact.source_location].filter(Boolean).join(" · ") || "未标注来源"}</p></details>)}</div></details>
        {editing?.id === variant.id && <ArtifactForm key={`${variant.id}:${editing.artifact?.id ?? "import"}`} base={comparisonBase} variant={variant} documents={data.documents.filter(doc => comparison?.input_document_ids.includes(doc.id))} artifacts={[]} currentInputHash={comparison!.input_hash} revision={editing.artifact} onSaved={async text => { await saved(text); setEditing(null); }} onClose={() => setEditing(null)} />}
      </article>;
    })}
    {available.length > 1 && <section className="case-panel space-y-3"><h3 className="text-lg font-semibold">对比平台结果</h3><p className="case-help">选择至少两个已保存的结果，按同一套要求检查。</p>
      <fieldset className="flex flex-wrap gap-3" disabled={lock.busy}><legend className="sr-only">选择对比结果</legend>{available.map(({ variant }) => <label className="flex items-center gap-2 text-sm" key={variant.id}><input className="accent-teal-700" type="checkbox" checked={activeSelection.includes(variant.id)} disabled={activeSelection.length >= 8 && !activeSelection.includes(variant.id)} onChange={event => selection.update({ ids: event.target.checked ? [...activeSelection, variant.id] : activeSelection.filter(id => id !== variant.id) })} />{resultLabels.get(variant.id)}</label>)}</fieldset>
      {activeSelection.length > 1 && <label className="block text-sm">对照依据<select className="case-input mt-1" value={activeSelection.includes(selection.value.baseline) ? selection.value.baseline : ""} onChange={event => selection.update({ baseline: event.target.value })}><option value="">选择一个结果作为基线</option>{available.filter(group => activeSelection.includes(group.variant.id)).map(({ variant }) => <option key={variant.id} value={variant.id}>{resultLabels.get(variant.id)}</option>)}</select></label>}
      <button className="case-button-secondary" disabled={lock.busy || !ready.ruleCount || activeSelection.length < 2 || !activeSelection.includes(selection.value.baseline)} onClick={() => void runPlatform(storedPlatformRun(activeSelection, selection.value.baseline), true)}>对比所选结果</button>
    </section>}
    <section className="case-panel space-y-3" aria-label="手工导入的本体">
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="text-lg font-semibold">手工导入的本体</h3>{ready.stages > 0 && <button className="case-button-secondary" disabled={lock.busy || !ready.ruleCount} onClick={() => void runCase()}>{busyLabel}</button>}</div>
      {ready.latest && <div className="space-y-2">{ready.hasChanges && <p className="text-sm text-amber-800">当前结果或要求有变化。以下是上次检查。</p>}<Findings summary={ready.latest.summary} results={ready.latest.results} /><p className="case-help">人工复核：{ready.latest.reviews.at(-1) ? VERDICT_LABELS[ready.latest.reviews.at(-1)!.verdict] : "待复核"}</p><Link className="text-sm text-teal-800 underline" to={`${url}/runs/${ready.latest.id}`}>检查报告 / 人工复核</Link></div>}
      {ready.stages > 0 && !ready.latest && <p className="case-help">当前结果尚未检查。</p>}
      <Process artifacts={data.artifacts} documents={data.documents} base={base} onSaved={saved} openChecks={() => open("before")} preferImport={false} />
    </section>
    <details className="case-panel !py-3" open={legacyHistory || undefined}>
      <summary className="cursor-pointer text-sm font-medium">全部运行记录 · {data.runs.length + (comparison?.runs.length ?? 0)}</summary>
      <ul className="mt-3 space-y-2 text-sm">{[...data.runs.map(run => ({ run, platform: false })), ...(comparison?.runs ?? []).map(run => ({ run, platform: true }))].sort((a, b) => b.run.created_at.localeCompare(a.run.created_at)).map(({run, platform}) => <li key={run.id}><Link className="text-teal-800 underline" to={platform ? reportSearch(run.id) : `${url}/runs/${run.id}`}>{dateText(run.created_at)} · {"mode" in run ? `${run.mode === "live" ? "建模" : "检查"} · ${run.members.map(member => resultLabels.get(member.variant.id) ?? member.variant.name).join("、")}` : "手工导入结果检查"}</Link>{"status" in run && <span className="ml-2"><RunBadge status={run.status} /></span>}</li>)}</ul>
    </details>
    {comparison && <details className="case-panel !py-3" open={detail === "platform-versions" || undefined} onToggle={event => { if (event.currentTarget.open && !profiles.length) void loadProfiles(); }}><summary className="cursor-pointer text-sm font-medium">平台版本管理</summary>
      <div className="mt-3 space-y-3"><VariantForm caseId={data.case.id} base={comparisonBase} platforms={profiles} hasCaseArtifacts={!!ready.stages} onCreated={async variant => { await saved(`已添加「${variant.name}」。`); setEditing({id: variant.id}); }} />
        {groups.map(({ variant, all, artifacts, generation }) => <details open={editing?.id === variant.id && !artifacts.length && !generation || undefined} key={variant.id} className="rounded-lg border border-zinc-200 p-3"><summary className="cursor-pointer text-sm">{variant.name} · {variant.version}</summary>
          {supportsLive(variant.platform_snapshot) && <VersionHealth url={`${comparisonBase}/variants/${variant.id}/health`} />}
          {!artifacts.length && !generation && <div className="mt-2">{editing?.id === variant.id ? <ArtifactForm key={variant.id} base={comparisonBase} variant={variant} documents={data.documents.filter(doc => comparison.input_document_ids.includes(doc.id))} artifacts={all} currentInputHash={comparison.input_hash} onSaved={async text => { await saved(text); setEditing(null); }} onClose={() => setEditing(null)} /> : <button className="text-sm text-teal-800 underline" onClick={() => setEditing({id: variant.id})}>导入结果</button>}</div>}
          {variant.platform_snapshot && <p className="case-help break-all">固定连接：{variant.platform_snapshot.endpoint || "未设置"} · {variant.platform_snapshot.model_name || "未指定模型"}</p>}
        </details>)}
      </div>
    </details>}
    {comparison && <details className="case-panel !py-3" open={detail === "platform-schedule" || undefined}><summary className="cursor-pointer text-sm font-medium">定期平台对比与共同资料</summary><div className="mt-3 space-y-3">
      <InputSelectionForm key={comparison.input_document_ids.join(",") + "|" + comparison.input_selection_explicit} base={comparisonBase} documents={data.documents} selectedIds={comparison.input_document_ids} explicit={comparison.input_selection_explicit} graphMode={false} schemaMode={false} onSaved={saved} onDirtyChange={setInputDirty} />
      <ComparisonScheduleForm key={JSON.stringify([comparison.schedule.enabled, comparison.schedule.cadence, comparison.schedule.mode, comparison.schedule.variant_ids, comparison.schedule.baseline_variant_id])} base={comparisonBase} schedule={comparison.schedule} variants={comparison.variants} worker={comparison.worker} platforms={profiles} onSaved={saved} inputHash={comparison.input_hash} inputDirty={inputDirty} />
    </div></details>}
  </div>;
}

function Findings({ summary, results }: Pick<CaseRun, "summary" | "results">) {
  const problems = results.filter(result => result.status !== "pass");
  return <div className="space-y-2"><SummaryCounts summary={summary} />{problems.length > 0 && <ul className="space-y-1 text-sm">{problems.map(result => <li key={result.rule_id}><CheckBadge status={result.status} /> <strong>{result.label}</strong> · {result.message}</li>)}</ul>}</div>;
}
