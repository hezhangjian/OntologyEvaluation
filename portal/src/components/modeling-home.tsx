import { Link } from "react-router";
import { useEffect, useState } from "react";
import type { CaseSummary } from "ontology-evaluation-server/shared/case-types";
import "./modeling-home.css";

const capabilities = [
  { title: "建模前", description: "写清建模目标、预期和检查要求。" },
  { title: "资料", description: "上传原件，选资料和平台开始建模。" },
  { title: "建模后", description: "看实际结果和问题，做对比、复核与修订。已有本体可直接导入。" },
];

type RecentState = { phase: "loading" | "error" } | { phase: "ready"; cases: CaseSummary[] };

function RecentCases() {
  const [state, setState] = useState<RecentState>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/cases", { cache: "no-store", signal: controller.signal });
        if (!response.ok) throw new Error("Case request failed");
        const data: { cases: CaseSummary[] } = await response.json();
        if (!Array.isArray(data.cases)) throw new Error("Invalid case list");
        if (!controller.signal.aborted) setState({ phase: "ready", cases: data.cases.slice(0, 4) });
      } catch {
        if (!controller.signal.aborted) setState({ phase: "error" });
      }
    }
    void load();
    return () => controller.abort();
  }, [attempt]);

  return (
    <section className="mh-recent" aria-labelledby="mh-recent-heading">
      <div className="mh-list-heading">
        <h2 id="mh-recent-heading">继续已有评估</h2>
        <Link to="/cases">查看全部评估</Link>
      </div>
      {state.phase === "loading" && <p className="mh-notice" role="status">正在加载最近的评估…</p>}
      {state.phase === "error" && (
        <div className="mh-notice">
          <p role="alert">暂时无法加载评估列表。</p>
          <button type="button" onClick={() => { setState({ phase: "loading" }); setAttempt(n => n + 1); }}>重新加载</button>
        </div>
      )}
      {state.phase === "ready" && (state.cases.length === 0 ? (
        <p className="mh-notice" role="status">还没有评估。点击「新建评估」开始。</p>
      ) : (
        <ul>
          {state.cases.map(item => (
            <li key={item.id}>
              <Link className="mh-row" to={`/cases/${encodeURIComponent(item.id)}`}>
                <div className="mh-summary"><strong>{item.title}</strong>{item.concern && <p>{item.concern}</p>}</div>
                <span className="mh-count">{item.document_count} 份资料</span>
              </Link>
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}

export default function ModelingHome() {
  return (
    <div className="modeling-home">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div><h1>建模评估</h1><p className="mh-intro">从建模目标到结果复核，三步完成一项评估。</p></div>
        <Link className="mh-action" to="/cases?new=1">新建评估</Link>
      </div>
      <div className="mh-cards">
        {capabilities.map((item, index) => (
          <section key={item.title} className="mh-card">
            <h2><span className="mr-2 text-blue-700">{index + 1}</span>{item.title}</h2>
            <p>{item.description}</p>
          </section>
        ))}
      </div>
      <RecentCases />
    </div>
  );
}
