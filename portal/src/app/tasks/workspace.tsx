import { Link } from "react-router";
import { useState, useSyncExternalStore } from "react";
import type { AttemptRow } from "ontology-evaluation-server/shared/answer-types";
import { answerHeader, csvRows } from "ontology-evaluation-server/shared/eval-csv";
import { decodeDrafts, draftReady, encodeDrafts, type Draft, type SessionDrafts } from "@/lib/task-drafts";
import { downloadCsv, labels, mutate, Notice, readCsv, useAction } from "@/components/answer-ui";

type Platform = {id:string; name:string};
type Question = {cq_id:string;question:string};
function asAnswers(values:Map<string,string>) { return [...values].filter(([,s]) => s.trim()).map(([cq_id,answer]) => ({cq_id,answer})); }

function AnswerEntry({platform,questions,draft,fingerprint,change,setImporting}:{platform:Platform;questions:Question[];draft:Draft;fingerprint:string;change:(d:Draft)=>void;setImporting:(busy:boolean)=>void}) {
  const upload = useAction();
  const known = new Map(questions.map(q => [q.cq_id,q.question]));
  const removed = [...draft.values].filter(([id]) => !known.has(id));
  async function importFile(file: File | undefined) {
    const rows = csvRows(await readCsv(file),answerHeader), next = new Map<string,string>();
    for (const {line,cells:[raw,q,a]} of rows) {
      const id = raw.trim();
      if (!known.has(id)) throw new Error(`第 ${line} 行：未知问题编号 ${id}`);
      if (next.has(id)) throw new Error(`第 ${line} 行：问题编号 ${id} 重复`);
      if (q && q.replace(/\r\n?/g,"\n") !== known.get(id)?.replace(/\r\n?/g,"\n")) throw new Error(`第 ${line} 行：题干已变化，请下载当前模板`);
      if (a.length > 20000) throw new Error(`第 ${line} 行：实际答案超过 20000 字符`);
      next.set(id,a);
    }
    if (!asAnswers(next).length) throw new Error("没有实际答案，请填写后再导入");
    change({...draft,mode:"submitted",values:next}); return `已载入 ${asAnswers(next).length} 条答案，可继续编辑`;
  }
  return <section className="aw-item"><h4>{platform.name}</h4>
    {draft.fingerprint !== fingerprint && <div role="alert" className="aw-warning"><p>题库已更新。下方显示当前题目，旧草稿仅按编号列出；即使编号相同，题干或标准答案也可能已变。请逐题核对再确认。</p>
      {removed.length > 0 && <details><summary>确认后将移除 {removed.length} 个已不存在的编号</summary>{removed.map(([id,a]) => <p key={id}>{id}：{a || "未填写"}</p>)}</details>}
      <button onClick={() => change({...draft,fingerprint,values:new Map([...draft.values].filter(([id]) => known.has(id)))})}>已核对，按当前题库使用此草稿</button></div>}
    <details><summary>高级：答案来源</summary><label>答案来源<select value={draft.mode} onChange={e => change({...draft,mode:e.target.value as Draft["mode"]})}>
      <option value="submitted">本轮提交答案</option><option value="files">从已有本地产物读取（含种子演示）</option></select></label></details>
    {draft.mode === "files" ? <p className="aw-hint">运行时读取该平台和资料版本对应的本地构建及答案文件；缺少构建将标记失败。</p> : <>
      <div className="aw-bar"><h5>导入平台答案</h5><button onClick={() => downloadCsv("平台答案模板.csv",[answerHeader,...questions.map(q => [q.cq_id,q.question,""])])}>下载空白答案模板</button></div>
      <label>导入已填写的答案 CSV<input type="file" accept=".csv,text/csv" disabled={upload.busy} onChange={e => {const file=e.target.files?.[0]; e.target.value=""; if(file) void upload.act(async () => {
        setImporting(true); try { return await importFile(file); } finally { setImporting(false); }
      });}}/></label>
      {upload.busy && <p role="status">正在载入答案 CSV，请稍候…</p>}
      <Notice action={upload}/><details open={questions.length <= 3 || undefined}><summary>逐题录入或检查答案（已填 {asAnswers(draft.values).length}/{questions.length}）</summary>
        {questions.map(q => <label key={q.cq_id}>{q.cq_id} · {q.question}<textarea aria-label={`${platform.name} ${q.cq_id} 实际答案`} rows={2} maxLength={20000} placeholder="填写平台实际给出的答案" value={draft.values.get(q.cq_id) ?? ""} onChange={e => change({...draft,values:new Map(draft.values).set(q.cq_id,e.target.value)})}/></label>)}
      </details><p className="aw-hint">导入成功会替换该平台本轮草稿。可留部分题目为空，结果中会标为“未回答”。</p></>}
  </section>;
}
type FormProps = {setId:string;platforms:Platform[];questions:Question[];fingerprint:string};
const subscribe = () => () => {};
export function TaskForm(props:FormProps) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  return mounted ? <DraftForm {...props}/> : <p role="status">正在载入本标签页草稿…</p>;
}
function DraftForm({setId,platforms,questions,fingerprint}:FormProps) {
  const key = `ontology:task-drafts:v1:${setId}`;
  const [{session,storageError},setState] = useState(() => {
    const empty:SessionDrafts = {selected:platforms.slice(0,1).map(p => p.id),drafts:{}};
    try {
      const raw = sessionStorage.getItem(key);
      return {session:raw === null ? empty : decodeDrafts(raw),storageError:""};
    } catch { return {session:empty,storageError:"未能读取本标签页草稿，请检查浏览器存储设置。"}; }
  });
  function store(next:SessionDrafts) {
    let storageError = "";
    try { sessionStorage.setItem(key,encodeDrafts(next)); }
    catch { storageError = "草稿未能保存到本标签页；离开或刷新前请备份填写内容。"; }
    setState({session:next,storageError});
  }
  const {drafts,selected} = session, action = useAction();
  const [importing,setImporting] = useState(false);
  const blank:Draft = {mode:"submitted",fingerprint,values:new Map()};
  const participants = platforms.filter(p => selected.includes(p.id));
  const ready = participants.filter(({id}) => draftReady(drafts[id],fingerprint));
  return <><fieldset disabled={action.busy || importing}><legend>参与答题的平台</legend><div className="aw-actions">{platforms.map(p => <label className="aw-check" key={p.id}><input type="checkbox" checked={selected.includes(p.id)} onChange={e => store({...session,selected:e.target.checked ? [...selected,p.id] : selected.filter(id => id !== p.id)})}/>{p.name}</label>)}
    <Link to={`/platforms?eval_set_id=${encodeURIComponent(setId)}`}>添加本地答题平台 →</Link></div>
    <p className="aw-hint">按评测集和平台在本标签页暂存草稿。<Link to={`/eval-sets?eval_set_id=${setId}`}>查看题库和标准答案 →</Link></p>
    {storageError && <p className="aw-error" role="alert">{storageError}</p>}
    {participants.map(p => <AnswerEntry key={p.id} platform={p} questions={questions} fingerprint={fingerprint} draft={drafts[p.id] ?? blank} setImporting={setImporting} change={d => store({...session,drafts:{...drafts,[p.id]:d}})}/>)}
    </fieldset><p>本轮 {questions.length} 道问题 · 已就绪 {ready.length}/{participants.length} 个平台{ready.length ? `：${ready.map(p => p.name).join("、")}` : ""}</p>
    <div><button className="aw-primary" disabled={action.busy || importing || !ready.length || ready.length !== participants.length} onClick={() => void action.act(async () => {
      const ids = participants.map(p => p.id);
      const inputs = Object.fromEntries(ids.map(id => [id,drafts[id].mode === "files" ? {mode:"files"} : {mode:"submitted",answers:asAnswers(drafts[id].values)}]));
      try {
        const {id} = await mutate<{id:string}>("/api/tasks","POST",{eval_set_id:setId, platform_ids:ids, inputs, question_fingerprint:drafts[ids[0]].fingerprint});
        action.go(`/results?task_id=${id}`);
      } catch (e) { await action.refresh(); throw e; }
    })}>开始评测</button></div><Notice action={action}/></>;
}
export function TaskHistory({tasks}:{tasks:AttemptRow[]}) {
  return tasks.length ? tasks.map(t => <article key={t.id} className="aw-item aw-bar"><div><h4>{t.eval_set_name} · {labels[t.status]}</h4>
    <p className="aw-hint">{t.created_at.replace("T"," ").slice(0,19)} UTC · {t.platform_count} 个平台 · 已完成 {t.result_count}/{t.expected_count ?? "未知"} 项</p></div>
    <Link to={`/results?task_id=${t.id}`}>查看本轮结果 →</Link></article>) : <p className="aw-empty">还没有答题任务。提交第一组答案后，可在这里找到每一轮记录。</p>;
}
