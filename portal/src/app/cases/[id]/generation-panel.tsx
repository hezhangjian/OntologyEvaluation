import { useState } from "react";
import { Link } from "react-router";
import { generationMode } from "ontology-evaluation-server/shared/platform-catalog";
import type { CaseDocument } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonDetail, ComparisonRun, ComparisonVariant } from "ontology-evaluation-server/shared/comparison-types";
import { ErrorNotice, jsonBody, request } from "../_components";
import { draftKey } from "../session";
import { useDraft, useFormLock } from "../use-draft";
import { isJsonInput, liveInputIssue, liveInputModes, supportsLive, supportsTextInput } from "./compare/generation";
import { nextModelingVersion, profileConfig, reusableVariant, type PlatformProfile } from "./platform-flow";
import { DraftWarning } from "./model-forms";

const modesLabel: Record<string, string> = { graph_to_ontology: "实体关系图", text_to_ontology: "文字资料", schema_to_terms: "单表术语与字段映射" };

export default function GenerationPanel({ base, caseId, detail, documents, profiles, onQueued, busyRun, viewResults }: {
  base: string; caseId: string; detail: ComparisonDetail; documents: CaseDocument[]; profiles: PlatformProfile[] | null;
  onQueued: (run: ComparisonRun) => void; busyRun: boolean; viewResults: () => void;
}) {
  const draft = useDraft(draftKey(base, "generation"), { platformIds: [] as string[], documentIds: [] as string[], chooseDocuments: false });
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState("");
  const lock = useFormLock();
  const callable = (profiles ?? []).map(profileConfig).filter(supportsLive);
  const selected = callable.filter(profile => draft.value.platformIds.includes(profile.id));
  const modes = liveInputModes(selected);
  const schema = modes.has("schema_to_terms");
  const graph = modes.has("graph_to_ontology");
  const ids = draft.value.chooseDocuments ? draft.value.documentIds : detail.input_selection_explicit ? detail.input_document_ids : [];
  const inputs = documents.filter(doc => ids.includes(doc.id));
  const accepts = schema || graph ? isJsonInput : supportsTextInput;
  const badFile = inputs.find(doc => !accepts(doc.filename));
  const issue = liveInputIssue(modes, inputs) || (!inputs.length ? "请勾选要用于建模的资料。" : badFile ? `「${badFile.filename}」格式不适用，请取消勾选。` : "");

  async function start() {
    if (!selected.length || selected.length > 8 || issue || busyRun || !lock.begin()) return;
    setError(null);
    setProgress("正在核对平台和资料…");
    try {
      const latest = await request<ComparisonDetail>(base);
      if (latest.runs.some(run => run.mode === "live" && (run.status === "queued" || run.status === "running"))) throw new Error("已有建模任务正在执行，请到「建模后」查看。");
      const variant_ids: string[] = [];
      for (const config of selected) {
        let variant = reusableVariant(latest.variants, config);
        if (!variant) {
          ({ variant } = await request<{variant: ComparisonVariant}>(`${base}/variants`, jsonBody({ platform_id: config.id, name: config.name.slice(0, 200), version: nextModelingVersion(latest.variants, config.id) })));
          if (!reusableVariant([variant], config)) throw new Error("平台设置已变化，请刷新后重新选择。");
        }
        variant_ids.push(variant.id);
      }
      const document_ids = inputs.map(doc => doc.id);
      const sameSelection = latest.input_selection_explicit && latest.input_document_ids.length === document_ids.length && document_ids.every(id => latest.input_document_ids.includes(id));
      const saved = sameSelection ? latest : await request<{ input_hash: string }>(base, jsonBody({ document_ids }, "PATCH"));
      const checked = await request<{ input_hash: string }>(`${base}/preflight`, jsonBody({ variant_ids }));
      if (checked.input_hash !== saved.input_hash) throw new Error("资料选择已变化，请重新确认后开始建模。");
      setProgress("正在提交建模…");
      const { run } = await request<{run: ComparisonRun}>(`${base}/runs`, jsonBody({ mode: "live", variant_ids, baseline_variant_id: variant_ids.length > 1 ? variant_ids[0] : null }));
      onQueued(run);
    } catch (reason) { setError((reason as Error).message); }
    finally { setProgress(""); lock.end(); }
  }

  return <section className="case-panel space-y-4" aria-label="选择平台与输入">
    <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-lg font-semibold">选择平台与输入</h3><Link className="text-sm text-teal-800 underline" to={`/platforms?case_id=${encodeURIComponent(caseId)}`}>管理平台</Link></div>
    {!profiles ? <p className="case-help">平台列表暂不可用，仍可导入已有结果。</p> : !callable.length ? <p className="case-help">暂无可调用的平台。可管理平台，或直接导入已有结果。</p> : <fieldset disabled={lock.busy} className="space-y-4">
      <legend className="sr-only">建模选项</legend>
      <div className="grid gap-2 sm:grid-cols-2">{callable.map(profile => <label key={profile.id} className="flex items-start gap-2 rounded-lg border border-zinc-200 p-3 text-sm has-checked:border-teal-600 has-checked:bg-teal-50">
        <input className="mt-1 accent-teal-700" type="checkbox" checked={draft.value.platformIds.includes(profile.id)} disabled={selected.length >= 8 && !draft.value.platformIds.includes(profile.id)} onChange={event => draft.update({ platformIds: event.target.checked ? [...draft.value.platformIds, profile.id] : draft.value.platformIds.filter(id => id !== profile.id) })} />
        <span className="min-w-0 break-words"><strong>{profile.name}</strong><span className="case-help block">{modesLabel[generationMode(profile) ?? ""]}</span></span>
      </label>)}</div>
      {selected.length > 0 && <fieldset className="space-y-2 border-t border-zinc-100 pt-2">
        <legend className="case-label">本次使用的资料</legend>
        <p className="case-help">{schema ? <>只选一份单表结构 JSON。<a className="text-teal-800 underline" href="/api/examples/sales-order-schema" download>下载示例</a></> : graph ? <>请选择实体关系图 JSON。<a className="text-teal-800 underline" href="/api/examples/maintenance-graph" download>下载示例</a></> : "可选文本、Markdown、JSON、CSV 或 RDF 文本。Word / PDF 请先转成文本。"}</p>
        {documents.map(doc => <label key={doc.id} className="flex items-start gap-2 break-all text-sm"><input className="mt-1 accent-teal-700" type="checkbox" checked={ids.includes(doc.id)} onChange={event => draft.update({ chooseDocuments: true, documentIds: event.target.checked ? [...ids, doc.id] : ids.filter(id => id !== doc.id) })} />{doc.filename}</label>)}
        {issue && <p className="text-sm text-amber-800">{issue}</p>}
      </fieldset>}
      {selected.length > 0 && <p className="case-help">只发送勾选的资料，原件保留。{!graph && "可能产生模型费用。"}{!detail.worker.online && "后台离线，任务将排队。"}</p>}
      <button className="case-button" disabled={!selected.length || !!issue || busyRun || lock.busy} onClick={() => void start()}>{busyRun ? "已有建模任务" : "开始建模"}</button>
    </fieldset>}
    {progress && <p role="status" className="case-help">{progress}</p>}
    <ErrorNotice error={error} /><DraftWarning failed={draft.storageFailed} />
    <button className="text-sm font-medium text-teal-800 underline" onClick={viewResults}>{busyRun ? "查看建模进度" : "查看结果 / 导入已有本体"}</button>
  </section>;
}
