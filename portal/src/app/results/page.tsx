import { Link, useLoaderData, useSearchParams, type LoaderFunctionArgs } from "react-router";
import type { ResultsView } from "ontology-evaluation-server/shared/workbench-types";
import { loadJson } from "@/lib/load-json";
import { PageHeader } from "@/components/ui";
import { ReportView, TaskSelect } from "./workspace";

export function loader({ request }: LoaderFunctionArgs) {
  return loadJson<ResultsView>("/api/workbench/results", request);
}

export default function Page() {
  const { tasks, data } = useLoaderData<typeof loader>();
  const [query] = useSearchParams();
  return <div className="aw"><PageHeader title="答题结果" description="对照本轮实际答案与标准答案，查看文字匹配初评，并记录人工判断。"/>
    <div className="aw-panel"><TaskSelect tasks={tasks} id={data?.task.id}/></div>
    {data ? <ReportView key={data.task.id} data={data}/> : <p className="aw-empty">{query.get("task_id") ? "没有找到这轮任务。" : "还没有答题结果。"} <Link to="/tasks">前往答题评测 →</Link></p>}</div>;
}
