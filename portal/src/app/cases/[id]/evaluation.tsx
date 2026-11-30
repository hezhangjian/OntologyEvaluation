import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import type { CaseDetail, CaseRecord } from "ontology-evaluation-server/shared/case-types";
import type { ComparisonDetail, ComparisonRun } from "ontology-evaluation-server/shared/comparison-types";
import { OriginalGraph } from "../../../features/model-graph/graph-workspace";
import { ErrorNotice, request } from "../_components";
import { CASE_TABS, caseTab, tabSearch, type CaseTab } from "../workflow";
import { CaseEditor, Materials, Schedule } from "./workspace";
import { Rules } from "./model-forms";
import GenerationPanel from "./generation-panel";
import Outputs from "./outputs";
import type { PlatformProfile } from "./platform-flow";
import "./compare/comparison.css";

const labels = { before: "建模前", materials: "资料", after: "建模后" };

export default function Evaluation({ id }: { id: string }) {
  const url = `/cases/${encodeURIComponent(id)}`;
  const base = `/api${url}`;
  const comparisonBase = `${base}/comparisons`;
  const [query, setQuery] = useSearchParams();
  const [data, setData] = useState<CaseDetail | null>(null);
  const [comparison, setComparison] = useState<ComparisonDetail | null>(null);
  const [profiles, setProfiles] = useState<PlatformProfile[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [platformError, setPlatformError] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [fallback, setFallback] = useState<CaseTab | null>(null);
  const checks = useRef<HTMLDetailsElement>(null);
  const revision = useRef(0);
  const cancelReads = useCallback(() => { revision.current++; }, []);
  const load = useCallback(async () => {
    const version = ++revision.current;
    await Promise.allSettled([
      request<CaseDetail>(base).then(result => { if (revision.current === version) { setData(result); setReadError(null); } })
        .catch(err => { if (revision.current === version) setReadError(err.message); }),
      request<ComparisonDetail>(comparisonBase).then(result => { if (revision.current === version) { setComparison(result); setPlatformError(null); } })
        .catch(err => { if (revision.current === version) setPlatformError(err.message); }),
    ]);
  }, [base, comparisonBase]);
  const loadProfiles = useCallback(() => request<{platforms: PlatformProfile[]}>("/api/platforms")
    .then(result => setProfiles(result.platforms)).catch(() => setProfiles(null)), []);
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => { clearInterval(timer); cancelReads(); };
  }, [load, cancelReads]);
  useEffect(() => {
    if (fallback === null && data && (comparison || platformError)) setFallback(data.artifacts.length || data.runs.length || comparison?.artifacts.length || comparison?.runs.length ? "after" : "before");
  }, [fallback, data, comparison, platformError]);
  const tab = caseTab(query, fallback ?? "before");
  useEffect(() => { if (tab === "materials" || (tab === "after" && query.get("detail") === "platform-versions")) void loadProfiles(); }, [loadProfiles, tab, query]);
  const saved = async (message: string, updatedCase?: CaseRecord) => {
    if (updatedCase) setData(current => current && { ...current, case: updatedCase });
    setNotice(message);
    await load();
  };
  function open(next: CaseTab) {
    if (query.get("tab") !== next || query.has("detail")) {
      setNotice(""); setQuery(tabSearch(query, next), { preventScrollReset: true });
    }
  }
  function received(run: ComparisonRun, showReport = false) {
    setComparison(current => current && { ...current, runs: current.runs.some(item => item.id === run.id) ? current.runs.map(item => item.id === run.id ? run : item) : [run, ...current.runs] });
    if (showReport) {
      const next = tabSearch(query, "after"); next.set("detail", "platform-report"); next.set("run", run.id);
      setQuery(next, { preventScrollReset: true });
    } else if (tab !== "after") open("after");
    void load();
  }

  return <div className="mx-auto max-w-5xl space-y-4">
    <Link className="text-sm text-teal-800 hover:underline" to="/modeling">返回建模评估</Link>
    <ErrorNotice error={readError && `评估读取失败：${readError}`} />
    {readError && <button className="case-button-secondary" onClick={() => void load()}>重试读取</button>}
    {!data || (fallback === null && !query.has("tab") && !query.has("intent")) ? !readError && <p role="status" className="case-help">正在读取评估…</p> : <>
      <header><h2 className="break-words text-2xl font-semibold">{data.case.title}</h2></header>
      <div className="case-tabs" role="tablist" aria-label="评估阶段">{CASE_TABS.map((item, index) => <button key={item} id={`tab-${item}`} role="tab" aria-selected={tab === item} aria-controls={`panel-${item}`} tabIndex={tab === item ? 0 : -1} onClick={() => open(item)} onKeyDown={event => {
        const count = CASE_TABS.length;
        const next = event.key === "ArrowRight" ? (index + 1) % count : event.key === "ArrowLeft" ? (index + count - 1) % count : event.key === "Home" ? 0 : event.key === "End" ? count - 1 : -1;
        if (next < 0) return;
        event.preventDefault(); open(CASE_TABS[next]); document.getElementById(`tab-${CASE_TABS[next]}`)?.focus();
      }}><span className="mr-2 text-xs" aria-hidden="true">{index + 1}</span>{labels[item]}</button>)}</div>
      {notice && <div role="status" className="flex justify-between rounded-lg bg-emerald-50 px-4 py-2 text-sm text-emerald-900">{notice}<button aria-label="关闭提示" onClick={() => setNotice("")}>×</button></div>}
      <section id="panel-before" role="tabpanel" aria-labelledby="tab-before" hidden={tab !== "before"}>
        <div className="space-y-4">
          {tab === "before" && <OriginalGraph data={data} comparison={comparison} />}
          <details className="case-panel !py-3"><summary className="cursor-pointer text-sm font-medium">目标与预期</summary><CaseEditor item={data.case} base={base} onSaved={saved} /></details>
          <details ref={checks} className="case-panel !py-3"><summary className="cursor-pointer text-sm font-medium">检查要求 · {data.rules.length} 项</summary><div className="mt-3"><Rules rules={data.rules} artifacts={data.artifacts.length ? data.artifacts : comparison?.artifacts ?? []} base={base} onSaved={saved} /></div></details>
          <div className="flex flex-wrap gap-3"><button className="case-button" onClick={() => open("materials")}>下一步：准备资料</button><button className="case-button-secondary" onClick={() => open("after")}>查看结果 / 导入已有本体</button></div>
        </div>
      </section>
      <section id="panel-materials" role="tabpanel" aria-labelledby="tab-materials" hidden={tab !== "materials"}>
        <div className="space-y-4">
          <Materials documents={data.documents} base={base} onSaved={saved} />
          {comparison ? <GenerationPanel base={comparisonBase} caseId={id} detail={comparison} documents={data.documents} profiles={profiles} busyRun={comparison.runs.some(run => run.mode === "live" && ["queued", "running"].includes(run.status))} onQueued={received} viewResults={() => open("after")} /> : <button className="case-button-secondary" onClick={() => open("after")}>导入已有本体</button>}
        </div>
      </section>
      <section id="panel-after" role="tabpanel" aria-labelledby="tab-after" hidden={tab !== "after"}>
        <Outputs active={tab === "after"} data={data} comparison={comparison} profiles={profiles ?? []} loadProfiles={loadProfiles} base={base} url={url} saved={saved} received={received} open={next => { if (next === "before" && checks.current) checks.current.open = true; open(next); }} />
        <details className="case-panel mt-4 !py-3"><summary className="cursor-pointer text-sm font-medium">定期检查导入结果</summary><Schedule schedule={data.schedule} worker={data.worker} base={base} onSaved={saved} /></details>
      </section>
      {tab !== "before" && platformError && <div><ErrorNotice error={`平台记录读取失败：${platformError}`} /><button className="case-button-secondary" onClick={() => void load()}>重试读取平台记录</button></div>}
      {tab !== "before" && !comparison && !platformError && <p className="case-help" role="status">正在读取平台记录…</p>}
    </>}
  </div>;
}
