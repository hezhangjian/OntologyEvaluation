import { useEffect, useState } from "react";
import { useNavigate, useNavigation, useRevalidator } from "react-router";
import { toCsv } from "ontology-evaluation-server/shared/eval-csv";

export const labels: Record<string,string> = {correct:"正确",partial:"部分正确",wrong:"错误",unanswered:"未回答",pending_human:"待复核",pending:"等待开始",running:"评测中",answering:"正在评分",completed:"已完成",failed:"失败",cancelled:"已取消"};
export function useAction() {
  const [busy,setBusy] = useState(false), [notice,setNotice] = useState({text:"",error:false});
  const navigate = useNavigate();
  const navigation = useNavigation();
  const { revalidate } = useRevalidator();
  async function act(fn: () => Promise<string|void>) {
    setBusy(true); setNotice({text:"",error:false});
    try { const text = await fn(); setNotice({text:text || "",error:false}); }
    catch (e) { setNotice({text: e instanceof Error ? e.message : "操作失败，请重试",error:true}); }
    finally { setBusy(false); }
  }
  return {busy:busy || navigation.state !== "idle",act,notice,refresh:revalidate,go:navigate};
}
export function Notice({action}: {action:ReturnType<typeof useAction>}) {
  if (action.notice.error) return <p className="aw-error" role="alert">{action.notice.text}</p>;
  return <p role="status" className="aw-notice">{action.busy ? "正在处理…" : action.notice.text}</p>;
}
export async function mutate<T>(url:string, method:string, body?:unknown):Promise<T> {
  const r = await fetch(url,{method,headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  if (!r.ok) { const err = await r.json().catch(() => ({})); throw new Error(err.error || `操作未完成（${r.status}）`); }
  return r.json();
}
export function downloadCsv(name:string,rows:string[][]) {
  const url = URL.createObjectURL(new Blob([toCsv(rows)],{type:"text/csv;charset=utf-8"}));
  const a = document.createElement("a"); a.href=url; a.download=name; a.click(); setTimeout(() => URL.revokeObjectURL(url),1000);
}
export async function readCsv(file: File | undefined) {
  if (!file?.size) throw new Error("请先选择填写好的 CSV 文件");
  if (file.size > 3_000_000) throw new Error("文件过大，请分批导入");
  return file.text();
}
export function PollActive({active}:{active:boolean}) {
  const { revalidate, state } = useRevalidator();
  useEffect(() => {
    if (!active || state !== "idle") return;
    const timer = setTimeout(() => void revalidate(), 2000);
    return () => clearTimeout(timer);
  }, [active, revalidate, state]);
  return active ? <p className="aw-hint">进度自动刷新。若服务重启，任务可能中断；请查看实际完成题数。</p> : null;
}
export function SetSelect({sets,id,path}:{sets:{id:string;name:string;version:string;question_count:number}[];id?:string;path:string}) {
  const navigate = useNavigate();
  const pending = useNavigation().state !== "idle";
  return <label>评测集<select disabled={pending} value={id || ""} onChange={e => void navigate(`${path}?eval_set_id=${encodeURIComponent(e.target.value)}`)}>
    {!id && <option value="">请选择评测集</option>}{sets.map(s => <option key={s.id} value={s.id}>{s.name} · {s.version} · {s.question_count} 题</option>)}
  </select>{pending && "正在切换…"}</label>;
}
