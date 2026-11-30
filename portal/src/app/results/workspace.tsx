import { Link } from "react-router";
import { useState } from "react";
import type { AnswerReport as Report, AttemptRow } from "ontology-evaluation-server/shared/answer-types";
import { labels, mutate, Notice, PollActive, useAction } from "@/components/answer-ui";

const grades = ["pending_human","wrong","unanswered","partial","correct"];
export function TaskSelect({tasks,id}:{tasks:AttemptRow[]; id?:string}) {
  const action = useAction();
  return <label>选择一轮任务<select value={id ?? ""} disabled={!tasks.length || action.busy} onChange={e => action.go(`/results?task_id=${e.target.value}`)}>
    {!id && <option value="">{tasks.length ? "请选择任务" : "暂无任务"}</option>}{tasks.map(t => <option key={t.id} value={t.id}>{t.eval_set_name} · {labels[t.status]} · {t.created_at.slice(0,19).replace("T"," ")} UTC · {t.id.slice(0,8)}</option>)}
  </select></label>;
}
type Row = Report["results"][number];
function Review({r,busy,save}:{r:Row;busy:boolean;save:(r:Row,data:FormData)=>void}) {
  return <details><summary>{r.review_grade ? "修改人工复核" : "人工复核"}</summary>
    <form onSubmit={e => {e.preventDefault(); save(r,new FormData(e.currentTarget));}}><label>复核结论<select name="grade" required disabled={busy} defaultValue={r.review_grade ?? ""}><option value="" disabled>请选择结论</option>
      {grades.filter(g => g !== "pending_human").map(g => <option key={g} value={g}>{labels[g]}</option>)}</select></label>
      <label>复核理由（选填）<textarea rows={2} name="notes" disabled={busy} defaultValue={r.review_notes ?? ""} maxLength={2000}/></label>
      <button disabled={busy} className="aw-primary">保存复核</button></form></details>;
}
export function ReportView({data}:{data:Report}) {
  const {task,summary,results,has_snapshot} = data, action = useAction(); const [filter,setFilter] = useState("");
  const visible = results.filter(r => !filter || filter === (r.review_grade ?? r.grade));
  const review = useAction();
  function save(r:Row,data:FormData) {
    void review.act(async () => {
      await mutate("/api/results","PATCH",{result_id:r.id,...Object.fromEntries(data)});
      await review.refresh();
      const moved = filter && data.get("grade") !== filter;
      return `${r.platform_name} · ${r.cq_id} 人工复核已保存${moved ? `，已移出“${labels[filter]}”筛选` : ""}。`;
    });
  }
  return <><section className="aw-panel"><div className="aw-bar"><div><p className="aw-kicker">本轮结果 · {labels[task.status]}</p><h3>{task.eval_set_name} · {task.eval_set_version}</h3></div>
    <a href={`/api/results/export?task_id=${task.id}`} download>导出本轮 CSV</a></div>
    {!has_snapshot && <p className="aw-warning">旧任务没有输入快照。评测集信息仅供定位，无法还原当时的题干、平台配置和原始初评。</p>}
    {task.error && <div className="aw-warning"><b>部分或全部平台执行失败</b><details><summary>查看失败原因</summary><p>{task.error}</p></details></div>}
    <PollActive active={task.status === "running" || task.status === "pending"}/>
    {summary.map(s => <div className="aw-item" key={s.platform_id}><h4>{s.platform_name} · {labels[s.status]}</h4>
      <p>已完成 {s.completed}/{s.total ?? "未知"} 题 · {s.pending_review} 题待复核 · {s.unanswered} 题{has_snapshot ? "初评未回答" : "旧记录未回答"}</p>
      {s.mode && <p className="aw-hint">答案来源：{s.mode === "submitted" ? "本轮提交答案" : "已有本地产物"}</p>}
      {s.accuracy !== null && <p className="aw-hint">文字匹配参考得分 {(100*s.accuracy).toFixed(1)}%（正确 {s.correct} 题，部分正确 {s.partial} 题计半分，按全部预期题数计算）</p>}</div>)}
    {has_snapshot ? <details><summary>重新评测</summary><p className="aw-hint">另建任务，沿用本轮题目、标准答案、平台配置和网页提交的答案。已有文件模式会重新读取同一路径的文件。</p>
      <button disabled={action.busy} onClick={() => void action.act(async () => {const {id}=await mutate<{id:string}>("/api/tasks","POST",{retry_task_id:task.id}); action.go(`/results?task_id=${id}`);})}>按本轮条件重新评测</button><Notice action={action}/></details> : <Link to={`/tasks?eval_set_id=${task.eval_set_id}`}>按当前题库新建任务 →</Link>}</section>
    <section className="aw-panel"><div className="aw-bar"><h3>逐题对照</h3><label>筛选结果<select disabled={review.busy} value={filter} onChange={e => setFilter(e.target.value)}><option value="">全部</option>{grades.map(g => <option key={g} value={g}>{labels[g]}</option>)}</select></label></div>
      <Notice action={review}/>
      {!visible.length && <p className="aw-empty">{results.length ? "没有符合筛选条件的结果。" : "本轮尚无已评分的答案。"}</p>}
      {visible.map(r => <article className="aw-item" key={r.id}><p className="aw-kicker">{r.platform_name} · {r.cq_id}</p><h4>{r.question ?? "旧任务未保存题干"}</h4>
        <div className="aw-pair"><div><h5>平台实际答案</h5><p>{r.answer_text || "未回答"}</p></div><div><h5>标准答案</h5><p>{r.expected_answer || "未填写"}</p></div></div>
        <p>{has_snapshot ? "文字匹配初评" : "旧记录评分"}：{labels[r.grade]}　·　人工结论：{r.review_grade ? labels[r.review_grade] : has_snapshot ? "尚未复核" : "本版未追加复核，旧记录可能已人工调整"}</p>
        {!has_snapshot && r.notes && <p>旧记录备注：{r.notes}</p>}
        {r.review_notes && <p>复核理由：{r.review_notes}</p>}<Review r={r} busy={review.busy} save={save}/></article>)}
    </section></>;
}
