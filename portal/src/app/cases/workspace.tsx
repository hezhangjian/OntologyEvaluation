import { Link, useNavigate } from "react-router";
import { useEffect, useState } from "react";
import type { CaseRecord, CaseSummary, WorkerStatus } from "ontology-evaluation-server/shared/case-types";
import { dateText, EmptyState, ErrorNotice, Field, jsonBody, request, StatusBadge } from "./_components";
import { DraftWarning } from "./[id]/model-forms";
import { draftKey } from "./session";
import { useDraft, useFormLock } from "./use-draft";
import { type StartIntent } from "./workflow";
import { readDraft } from "./session";

export type { StartIntent } from "./workflow";
const blank = { title: "", concern: "", expected_outcome: "", reporter: "" };

export default function CasesWorkspace({ initialOpen = false, intent = "check" }: { initialOpen?: boolean; intent?: StartIntent }) {
  const navigate = useNavigate();
  const [cases, setCases] = useState<CaseSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [createError, setCreateError] = useState<string | null>(null);
  const lock = useFormLock();
  const draft = useDraft(draftKey("new", "evaluation"), readDraft(draftKey("new", intent), blank));
  const { value, update } = draft;
  const [showForm, setShowForm] = useState(() => initialOpen || !!(value.title || value.concern || value.expected_outcome || value.reporter));
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let alive = true;
    function refresh() {
      void request<{ cases: CaseSummary[]; worker: WorkerStatus }>("/api/cases")
        .then((data) => { if (alive) { setCases(data.cases); setError(null); } })
        .catch((err) => { if (alive) setError((err as Error).message); })
        .finally(() => { if (alive) setLoading(false); });
    }
    refresh();
    const timer = setInterval(refresh, 15000);
    return () => { alive = false; clearInterval(timer); };
  }, [reload]);
  async function create(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { title, concern, expected_outcome, reporter } = value;
    if (!title.trim() || !concern.trim()) { setCreateError("请填写评估名称和重点检查内容。"); return; }
    if (!lock.begin()) return;
    setCreateError(null);
    try {
      const data = await request<{ case: CaseRecord }>("/api/cases", jsonBody({ title, concern, expected_outcome, reporter }));
      draft.clear(blank);
      const url = `/cases/${encodeURIComponent(data.case.id)}`;
      navigate(`${url}?tab=before`);
    } catch (err) { setCreateError((err as Error).message); }
    finally { lock.end(); }
  }
  const visible = cases.filter((item) => `${item.title} ${item.concern} ${item.reporter}`.toLowerCase().includes(query.toLowerCase()));
  return <div className="space-y-6">
    <div className="flex flex-wrap items-start justify-between gap-5">
      <div><Link to="/modeling" className="text-sm text-blue-700 hover:underline">返回建模评估</Link><h2 className="mt-3 text-3xl font-semibold tracking-tight">评估记录</h2><p className="mt-3 max-w-2xl text-sm leading-7 text-zinc-600">每个评估保存一组资料、建模结果和检查记录。打开已有评估继续，也可以新建一项。</p></div>
      <button className="case-button" disabled={lock.busy} onClick={() => setShowForm(!showForm)}>{showForm ? "收起表单" : "新建评估"}</button>
    </div>
    <ErrorNotice error={error} />
    {error && <button className="case-button-secondary" onClick={() => {setError(null); setLoading(true); setReload(value => value + 1);}}>重新加载评估记录</button>}
    {showForm && <section className="case-panel space-y-3"><h3 className="text-lg font-semibold">新建建模评估</h3><p className="case-help">先写清评估目标，资料和模型可以下一步添加。</p><DraftWarning failed={draft.storageFailed} /><ErrorNotice error={createError} /><form onSubmit={create}><fieldset disabled={lock.busy} className="grid gap-5 sm:grid-cols-2">
      <Field label="评估名称"><input className="case-input" value={value.title} onChange={e => update({ title: e.target.value })} placeholder="例如：设备维修本体评估" required maxLength={200} autoFocus /></Field>
      <div className="sm:col-span-2"><Field label="想重点检查什么？"><textarea className="case-input" value={value.concern} onChange={e => update({ concern: e.target.value })} placeholder="例如：设备、维修记录是否完整？维修记录与设备的关系是否正确？" rows={3} required maxLength={20000} /></Field></div>
      <div className="sm:col-span-2"><Field label="通过标准（选填）"><textarea className="case-input" value={value.expected_outcome} onChange={e => update({ expected_outcome: e.target.value })} placeholder="例如：每条维修记录都能找到对应设备。" rows={2} maxLength={20000} /></Field></div>
      <details className="sm:col-span-2"><summary className="cursor-pointer text-sm text-zinc-600">补充来源说明（选填）</summary><div className="mt-3"><Field label="反馈来源"><input className="case-input" value={value.reporter} onChange={e => update({ reporter: e.target.value })} placeholder="例如：业务评审 / 同事反馈" maxLength={200} /></Field></div></details>
      <div className="flex flex-wrap items-center gap-4 sm:col-span-2"><button className="case-button">{lock.busy ? "正在创建…" : "创建评估"}</button></div>
    </fieldset></form></section>}
    {!loading && !error && <div className="grid gap-3 sm:grid-cols-3">{[{ label: "全部评估", value: cases.length }, { label: "待继续", value: cases.filter((c) => c.status !== "resolved").length }, { label: "已确认完成", value: cases.filter((c) => c.status === "resolved").length }].map((item) => <div className="case-panel !py-4" key={item.label}><p className="text-xs text-zinc-500">{item.label}</p><p className="mt-2 text-3xl font-semibold tabular-nums">{item.value}</p></div>)}</div>}
    <div className="flex flex-wrap items-center justify-between gap-4"><label className="w-full sm:max-w-md"><span className="sr-only">搜索评估</span><input className="case-input" placeholder="搜索名称、评估目标或来源" value={query} onChange={(e) => setQuery(e.target.value)} /></label></div>
    {loading ? <p className="py-10 text-center text-sm text-zinc-500" role="status">正在读取评估记录…</p> : error && cases.length === 0 ? null : visible.length === 0 ? <EmptyState title={cases.length ? "没有找到匹配的评估" : "还没有建模评估"}>{cases.length ? "试试其他关键词。" : "新建评估，上传资料或导入已有本体，即可开始检查。"}</EmptyState> : <div className="space-y-3">{visible.map((item) => <Link key={item.id} to={`/cases/${item.id}`} className="case-panel block transition hover:border-teal-400 hover:shadow-sm"><div className="flex flex-wrap items-start justify-between gap-3"><div className="min-w-0"><div className="flex flex-wrap items-center gap-3"><h3 className="text-lg font-semibold text-zinc-900">{item.title}</h3><StatusBadge status={item.status} /></div><p className="mt-2 line-clamp-2 max-w-3xl text-sm leading-6 text-zinc-600">{item.concern}</p></div><span className="text-xl text-teal-700" aria-hidden>↗</span></div><div className="mt-5 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-100 pt-4"><div className="flex flex-wrap gap-4 text-xs text-zinc-500"><span>{item.document_count} 份资料</span><span>创建于 {dateText(item.created_at)}</span></div><span className="text-sm text-teal-800">继续评估 →</span></div></Link>)}</div>}
  </div>;
}
