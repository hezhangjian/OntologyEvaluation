import { Link } from "react-router";
import { useState } from "react";
import type { EvalSetRow } from "ontology-evaluation-server/shared/answer-types";
import type { EvalLibrary } from "ontology-evaluation-server/shared/workbench-types";
import { nextNumber, questionHeader } from "ontology-evaluation-server/shared/eval-csv";
import { downloadCsv, mutate, Notice, readCsv, useAction } from "@/components/answer-ui";

type QuestionRow = EvalLibrary["questions"][number];

export function NewSet() {
  const action = useAction();
  return <details className="aw-create"><summary>新建评测集</summary>
    <form onSubmit={e => { e.preventDefault(); const form = e.currentTarget, data = Object.fromEntries(new FormData(form));
      void action.act(async () => { const {set} = await mutate<{set:EvalSetRow}>("/api/eval-sets","POST",data); form.reset(); form.closest("details")!.open=false;
        action.go(`/eval-sets?eval_set_id=${set.id}`); return "评测集已创建"; }); }}>
      <label>评测集名称<input required name="name" maxLength={200} placeholder="例如：维修记录核对"/></label>
      <details><summary>高级设置</summary><label>版本<input name="version" placeholder="v1"/></label>
        <label>资料版本<input name="corpus_version" placeholder="默认自动生成"/></label><label>资料路径<input name="docs_root" placeholder="默认使用独立资料目录"/></label></details>
      <button className="aw-primary" disabled={action.busy}>创建评测集</button><Notice action={action}/>
    </form></details>;
}

function PathSettings({set}:{set:EvalSetRow}) {
  const action = useAction();
  return <details><summary>高级：资料路径</summary><p className="aw-hint">{set.locked_at ? "路径已锁定。" : "路径可修改。"}锁定只固定位置，资料内容和题目仍可维护。</p>
    {set.locked_at ? <p>{set.docs_root}</p> : <form onSubmit={e => {e.preventDefault(); const f = new FormData(e.currentTarget); void action.act(async () => {
      await mutate("/api/eval-sets","PATCH",{id:set.id,docs_root:f.get("docs_root"),lock:f.has("lock")}); await action.refresh(); return "资料路径已保存"; });}}>
      <label>资料路径<input name="docs_root" defaultValue={set.docs_root}/></label><label className="aw-check"><input type="checkbox" name="lock"/>保存后锁定路径（不可撤销）</label>
      <button disabled={action.busy}>保存路径</button></form>}<Notice action={action}/></details>;
}

function QuestionForm({q,suggestion,busy,save,cancel}:{q?:QuestionRow;suggestion:string;busy:boolean;save:(body:Record<string,FormDataEntryValue>)=>void;cancel:()=>void}) {
  return <form onSubmit={e => {e.preventDefault(); save(Object.fromEntries(new FormData(e.currentTarget)));}}>
    <label>问题编号<input name="cq_id" defaultValue={q?.cq_id ?? suggestion} maxLength={80} required disabled={busy}/></label>
    <label>问题<textarea name="question" defaultValue={q?.question} maxLength={10000} required rows={2} disabled={busy}/></label>
    <label>标准答案（选填）<textarea name="expected_answer" defaultValue={q?.expected_answer} maxLength={20000} rows={2} disabled={busy}/></label>
    <p className="aw-hint">没有标准答案时，平台的回答需要人工复核。</p>
    <details><summary>高级：场景</summary><label>场景<input name="scenario_id" defaultValue={q?.scenario_id || "通用"} maxLength={160} disabled={busy}/></label></details>
    <div className="aw-actions"><button className="aw-primary" disabled={busy}>保存问题</button><button type="button" disabled={busy} onClick={cancel}>取消</button></div>
  </form>;
}
export function Questions({set,questions}:{set:EvalSetRow;questions:QuestionRow[]}) {
  const action = useAction(), [edit,setEdit] = useState<string|null>(null);
  const [file,setFile] = useState<File>(); const url = `/api/eval-sets/${encodeURIComponent(set.id)}/questions`;
  const suggestion = nextNumber(questions.map(q => q.cq_id));
  function editor(q?:QuestionRow) { return <QuestionForm key={q?.id ?? "new"} q={q} suggestion={suggestion} busy={action.busy} cancel={() => setEdit(null)} save={body => void action.act(async () => {
    await mutate(q ? `${url}/${q.id}` : url,q ? "PATCH":"POST",body); setEdit(null); await action.refresh(); return "问题已保存";
  })}/>; }
  return <section className="aw-panel"><div className="aw-bar"><div><h3>{set.name}</h3><p className="aw-hint">{set.version} · 共 {questions.length} 道题</p></div>
    {!!questions.length && <Link className="aw-primary" to={`/tasks?eval_set_id=${set.id}`}>开始评测 →</Link>}</div>
    <div><button disabled={action.busy} onClick={() => setEdit("new")}>添加问题</button></div>
    {edit === "new" && editor()}
    <details><summary>从 CSV 批量导入问题</summary><p className="aw-hint">按模板填写；有错误时整批不导入。</p>
      <div className="aw-actions"><button onClick={() => downloadCsv("问题模板.csv",[questionHeader,[suggestion,"在此填写问题",""]])}>下载问题模板</button></div>
      <label>问题 CSV 文件<input type="file" accept=".csv,text/csv" disabled={action.busy} onChange={e => setFile(e.target.files?.[0])}/></label>
      <button disabled={action.busy || !file} onClick={() => void action.act(async () => { const {count} = await mutate<{count:number}>(url,"POST",{csv:await readCsv(file)}); await action.refresh(); return `已导入 ${count} 道问题`; })}>导入问题</button></details>
    <Notice action={action}/>
    {!questions.length && <p className="aw-empty">这里还没有问题。添加第一道问题，或导入已经准备好的 CSV。</p>}
    {questions.map(q => <article key={q.id} className="aw-item"><p className="aw-kicker">{q.cq_id}</p><h4>{q.question}</h4><p className="aw-answer">标准答案：{q.expected_answer || "未填写，需人工复核"}</p>
      {edit === q.id ? editor(q) : <div className="aw-actions"><button disabled={action.busy} onClick={() => setEdit(q.id)}>编辑</button><button disabled={action.busy} onClick={() => {
        if (confirm(`删除问题 ${q.cq_id}？已创建的任务不受影响。`)) void action.act(async () => {await mutate(`${url}/${q.id}`,"DELETE"); await action.refresh(); return "问题已删除";});
      }}>删除</button></div>}</article>)}<PathSettings set={set}/></section>;
}
