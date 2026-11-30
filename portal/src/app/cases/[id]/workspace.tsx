import { useState } from "react";
import type { CaseDocument, CaseRecord, CaseSchedule, WorkerStatus } from "ontology-evaluation-server/shared/case-types";
import { dateText, ErrorNotice, Field, fileSize, jsonBody, request, WorkerNotice } from "../_components";
import { draftKey } from "../session";
import { useDraft, useFormLock } from "../use-draft";
import { DraftWarning, type OnSaved } from "./model-forms";

export function CaseEditor({ item, base, onSaved }: { item: CaseRecord; base: string; onSaved: (message: string, item: CaseRecord) => Promise<void> }) {
  const { title, reporter, concern, expected_outcome, status } = item;
  const draft = useDraft(draftKey(base, "objective"), { title, reporter, concern, expected_outcome, status });
  const { value, update } = draft;
  const lock = useFormLock();
  const [error, setError] = useState<string | null>(null);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!value.title.trim() || !value.concern.trim()) { setError("请填写评估名称和重点检查内容。"); return; }
    if (!lock.begin()) return;
    setError(null);
    try { const { case: updated } = await request<{ case: CaseRecord }>(base, jsonBody(value, "PATCH")); await onSaved("评估目标已更新，旧报告不受影响。", updated); draft.clear(updated); }
    catch (err) { setError((err as Error).message); }
    finally { lock.end(); }
  }
  return <form onSubmit={save} className="mt-4 space-y-3"><DraftWarning failed={draft.storageFailed} /><ErrorNotice error={error} /><fieldset disabled={lock.busy} className="grid gap-4 sm:grid-cols-2">
    <Field label="评估名称"><input className="case-input" value={value.title} onChange={e => update({ title: e.target.value })} required maxLength={200} /></Field>
    <Field label="重点检查内容"><textarea className="case-input" value={value.concern} onChange={e => update({ concern: e.target.value })} rows={3} required maxLength={20000} /></Field>
    <Field label="通过标准（选填）"><textarea className="case-input" value={value.expected_outcome} onChange={e => update({ expected_outcome: e.target.value })} rows={3} maxLength={20000} /></Field>
    <details className="sm:col-span-2"><summary className="cursor-pointer text-sm text-teal-800">来源与跟进状态</summary><div className="mt-3 grid gap-3 sm:grid-cols-2"><Field label="反馈来源（选填）"><input className="case-input" value={value.reporter} onChange={e => update({ reporter: e.target.value })} maxLength={200} /></Field><Field label="跟进状态"><select className="case-input" value={value.status} onChange={e => update({ status: e.target.value as CaseRecord["status"] })}><option value="open">待核查</option><option value="tracking">跟进中</option><option value="resolved">已解决</option></select></Field></div></details>
    <div className="flex items-end"><button className="case-button">{lock.busy ? "保存中…" : "保存评估目标"}</button></div>
  </fieldset></form>;
}

export function Materials({ documents, base, onSaved }: { documents: CaseDocument[]; base: string; onSaved: OnSaved }) {
  const draft = useDraft(draftKey(base, "source-note"), { source_note: "" });
  const lock = useFormLock();
  const [error, setError] = useState<string | null>(null);
  async function upload(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    const file = body.get("file");
    if (!(file instanceof File) || file.size === 0) { setError("请选择一份非空文档。"); return; }
    if (file.size > 20 * 1024 * 1024) { setError(`「${file.name}」超过单份文件 20 MB 的限制。`); return; }
    if (!lock.begin()) return;
    setError(null);
    try { await request(`${base}/documents`, { method: "POST", body }); form.reset(); draft.clear(); await onSaved("原件已保存。请勾选本次建模要使用的资料。"); }
    catch (err) { setError((err as Error).message); }
    finally { lock.end(); }
  }
  return <section className="case-panel space-y-3"><h3 className="text-lg font-semibold">上传原始资料</h3><p className="case-help">每份不超过 20 MB。已有本体可跳过上传。</p><ErrorNotice error={error} /><DraftWarning failed={draft.storageFailed} /><form onSubmit={upload}><fieldset disabled={lock.busy} className="space-y-3"><Field label="选择文档"><input className="case-input" type="file" name="file" required /></Field><details><summary className="cursor-pointer text-sm text-teal-800">补充来源（选填）</summary><div className="mt-2"><Field label="来源说明"><input className="case-input" name="source_note" value={draft.value.source_note} onChange={e => draft.update({ source_note: e.target.value })} maxLength={4000} /></Field></div></details><button className="case-button-secondary">{lock.busy ? "正在上传…" : "上传原件"}</button></fieldset></form>
    {documents.length > 0 && <details><summary className="cursor-pointer text-sm text-teal-800">已上传 {documents.length} 份原件</summary><ul className="mt-2 space-y-3">{documents.map(doc => <li key={doc.id} className="border-t border-zinc-100 pt-2"><a className="break-all text-sm text-teal-800 underline" href={`${base}/documents/${doc.id}`}>{doc.filename} · 下载原件</a><p className="case-help">{fileSize(doc.size)} · {dateText(doc.created_at)}</p>{doc.source_note && <p className="whitespace-pre-wrap break-words text-sm">{doc.source_note}</p>}<details><summary className="case-help cursor-pointer">资料指纹</summary><p className="case-help break-all">{doc.sha256}</p></details></li>)}</ul></details>}
  </section>;
}

export function Schedule({ schedule, worker, base, onSaved }: { schedule: CaseSchedule; worker: WorkerStatus; base: string; onSaved: OnSaved }) {
  const draft = useDraft(draftKey(base, "schedule"), { enabled: schedule.enabled, cadence: schedule.cadence, nextTime: "" });
  const { enabled, cadence, nextTime } = draft.value;
  const lock = useFormLock();
  const [error, setError] = useState<string | null>(null);
  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!lock.begin()) return;
    setError(null);
    try {
      await request(`${base}/schedule`, jsonBody({ enabled, cadence, ...(enabled && nextTime ? { next_run_at: new Date(nextTime).toISOString() } : {}) }, "PATCH"));
      await onSaved(enabled ? "定期检查计划已保存。" : "定期检查已关闭。"); draft.clear({ enabled, cadence, nextTime: "" });
    } catch (err) { setError((err as Error).message); }
    finally { lock.end(); }
  }
  return <div className="mt-4 space-y-4"><p className="case-help">按计划检查本案例最新保存的本体。不调用平台生成。</p><form onSubmit={save} className="space-y-3"><ErrorNotice error={error} /><DraftWarning failed={draft.storageFailed} /><fieldset disabled={lock.busy} className="space-y-3"><label className="flex items-center gap-2 text-sm font-medium"><input className="accent-teal-700" type="checkbox" checked={enabled} onChange={e => draft.update({ enabled: e.target.checked })} />启用定期检查</label><div className="grid gap-4 sm:grid-cols-2"><Field label="检查频率"><select className="case-input" value={cadence} onChange={e => draft.update({ cadence: e.target.value as CaseSchedule["cadence"] })} disabled={!enabled}><option value="weekly">每周一次（每 7 天）</option><option value="daily">每天一次（每 24 小时）</option></select></Field><Field label="下次开始时间（选填）" help="按浏览器本地时区填写；留空使用计划默认时间。"><input type="datetime-local" className="case-input" value={nextTime} onChange={e => draft.update({ nextTime: e.target.value })} disabled={!enabled} /></Field></div><button className="case-button-secondary">{lock.busy ? "保存中…" : "保存定期检查计划"}</button></fieldset></form><p className="case-help">下次：{schedule.enabled ? dateText(schedule.next_run_at) : "未安排"} · 上次：{schedule.last_run_at ? dateText(schedule.last_run_at) : "尚未执行"}</p>{schedule.last_error && <ErrorNotice error={`最近执行异常：${schedule.last_error}`} />}<WorkerNotice worker={worker} /></div>;
}
