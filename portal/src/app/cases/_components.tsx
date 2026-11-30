import { CASE_STAGES, type CaseRunSummary, type CheckStatus, type CaseStatus, type WorkerStatus } from "ontology-evaluation-server/shared/case-types";
export { VERDICT_LABELS } from "ontology-evaluation-server/shared/case-types";

export const STATUS_LABELS: Record<CaseStatus, string> = { open: "待核查", tracking: "跟进中", resolved: "已解决" };
export const CHECK_LABELS: Record<CheckStatus, string> = { pass: "通过", fail: "未通过", pending: "待判断" };
export const KIND_LABELS = { contains: "包含关键内容", not_contains: "不含指定内容", json_path: "JSON 字段存在", manual: "人工判断" };
export const stageLabel = (stage: string) => CASE_STAGES.find((item) => item.value === stage)?.label ?? stage;
export function dateText(value: string | null | undefined) {
  if (!value) return "未设置";
  return new Date(value).toLocaleString("zh-CN", { year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
}
export function fileSize(size: number) { return size < 1024 ? `${size} B` : size < 1024 * 1024 ? `${(size / 1024).toFixed(1)} KB` : `${(size / 1024 / 1024).toFixed(1)} MB`; }
export async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const text = await response.text();
  let data: T & { error?: string };
  try { data = JSON.parse(text); } catch { throw new Error(`服务暂时无法响应（${response.status}），请稍后重试。`); }
  if (!response.ok) throw new Error(data.error || `操作失败（${response.status}）`);
  return data;
}
export function jsonBody(body: unknown, method = "POST"): RequestInit { return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }; }
export function ErrorNotice({ error }: { error: string | null }) { return error ? <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">{error}</div> : null; }
export function EmptyState({ title, children }: { title: string; children: React.ReactNode }) { return <div className="rounded-xl border border-dashed border-zinc-300 bg-white/40 p-8 text-center"><p className="font-medium text-zinc-700">{title}</p><p className="mx-auto mt-2 max-w-lg text-sm leading-7 text-zinc-500">{children}</p></div>; }
export function StatusBadge({ status }: { status: CaseStatus }) { return <span className={`case-badge ${status === "resolved" ? "bg-emerald-100 text-emerald-800" : status === "tracking" ? "bg-blue-100 text-blue-800" : "bg-amber-100 text-amber-900"}`}>{STATUS_LABELS[status]}</span>; }
export function CheckBadge({ status }: { status: CheckStatus }) { return <span className={`case-badge ${status === "pass" ? "bg-emerald-100 text-emerald-800" : status === "fail" ? "bg-rose-100 text-rose-800" : "bg-amber-100 text-amber-900"}`}>{CHECK_LABELS[status]}</span>; }
export function SummaryCounts({ summary }: { summary: CaseRunSummary }) { return summary.total === 0 ? <p className="text-sm text-zinc-500">尚未配置检查规则，未得出检查结论</p> : <div className="flex flex-wrap gap-3 text-sm"><span className="text-emerald-800">{summary.pass} 项通过</span><span className="text-rose-800">{summary.fail} 项未通过</span><span className="text-amber-800">{summary.pending} 项待判断</span></div>; }
export function WorkerNotice({ worker, compact = false }: { worker: WorkerStatus; compact?: boolean }) { return <div className={`${compact ? "text-xs" : "rounded-lg border p-3 text-xs leading-6"} ${worker.online ? "border-emerald-100 bg-emerald-50/50 text-emerald-800" : "border-amber-200 bg-amber-50 text-amber-900"}`}><span className="mr-1.5">{worker.online ? "●" : "○"}</span>{worker.online ? "后台评测服务在线" : "后台评测服务离线"}{!compact && <p>{worker.online ? "开启计划后，关闭此页面也会按计划检查。" : "已存结果可立即检查；平台生成和定期计划需等待服务上线。"}{worker.last_seen_at && ` 最近在线：${dateText(worker.last_seen_at)}`}</p>}</div>; }
export function Field({ label, children, help }: { label: string; children: React.ReactNode; help?: string }) { return <label className="block"><span className="case-label">{label}</span>{children}{help && <span className="case-help mt-1 block">{help}</span>}</label>; }
