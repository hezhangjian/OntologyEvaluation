import type { ComparisonStatus, ComparisonVariant } from "ontology-evaluation-server/shared/comparison-types";
import { useEffect, useState } from "react";
import { jsonBody, request } from "../../_components";

export function useInputPreflight(base: string, ids: string[], hash: string, enabled: boolean) {
  const [attempt, setAttempt] = useState(0);
  const key = JSON.stringify({ids, hash, base, attempt});
  const [checked, setChecked] = useState<{key: string; issue: string} | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    const {ids: variant_ids, hash: expected} = JSON.parse(key);
    request<{input_hash: string}>(base + "/preflight", jsonBody({variant_ids}))
      .then(data => { if (active) setChecked({key, issue: data.input_hash === expected ? "" : "资料已变化，正在刷新…"}); })
      .catch(error => { if (active) setChecked({key, issue: error.message}); });
    return () => { active = false; };
  }, [base, key, enabled]);
  return {issue: enabled && checked?.key === key ? checked.issue : "等待共同输入预检", retry: () => setAttempt(value => value + 1)};
}

export function VersionHealth({url}: {url: string}) {
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  async function check() {
    setBusy(true);
    try { setMessage((await request<{message:string}>(url, {method:"POST"})).message); }
    catch (error) { setMessage((error as Error).message); } finally { setBusy(false); }
  }
  return <div className="mt-2 text-xs"><button className="text-teal-800 underline" disabled={busy} onClick={check}>{busy ? "正在测试…" : "测试此版本的固定连接"}</button><p role="status">{message}</p></div>;
}

export interface PlatformOption {
  id: string;
  name: string;
  platform_id: string;
  adapter_type: string;
  endpoint: string | null;
  model_name: string | null;
}

export const legacyConfiguration = (variant: ComparisonVariant) => !!variant.platform_id && variant.platform_snapshot === undefined;

export const RUN_LABELS: Record<ComparisonStatus, string> = {
  queued: "等待执行",
  running: "正在执行",
  completed: "已完成",
  partial: "部分完成",
  failed: "执行失败",
};

export function RunBadge({ status }: { status: ComparisonStatus }) {
  const color = status === "completed"
    ? "bg-emerald-50 text-emerald-800"
    : status === "failed"
      ? "bg-rose-50 text-rose-800"
      : status === "partial"
        ? "bg-amber-50 text-amber-900"
        : "bg-blue-50 text-blue-800";
  return <span className={"case-badge " + color}>{RUN_LABELS[status]}</span>;
}

export function SelectionCount({ count }: { count: number }) {
  return <span className="text-xs text-zinc-500">已选择 {count} / 8 个版本</span>;
}
