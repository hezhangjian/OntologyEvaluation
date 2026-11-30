import { Link, useLoaderData, type LoaderFunctionArgs } from "react-router";
import type { TasksView } from "ontology-evaluation-server/shared/workbench-types";
import { loadJson } from "@/lib/load-json";
import { PageHeader } from "@/components/ui";
import { PollActive, SetSelect } from "@/components/answer-ui";
import { TaskForm, TaskHistory } from "./workspace";

export function loader({ request }: LoaderFunctionArgs) {
  return loadJson<TasksView>("/api/workbench/tasks", request);
}

export default function Page() {
  const { sets, selection, platforms, tasks } = useLoaderData<typeof loader>();
  return <div className="aw"><PageHeader title="比较平台答题" description="选择问题，提交各平台已经给出的答案，再开始评分。"/>
    <section className="aw-panel"><SetSelect sets={sets} id={selection?.id} path="/tasks"/>
      {selection?.questions.length ? <TaskForm key={selection.id} setId={selection.id} platforms={platforms} fingerprint={selection.fingerprint} questions={selection.questions}/> :
        <p className="aw-empty">{selection ? "这个评测集还没有问题。" : "请先选择或创建评测集。"} <Link to={selection ? `/eval-sets?eval_set_id=${selection.id}` : "/eval-sets"}>添加问题 →</Link></p>}
    </section><section className="aw-panel"><h3>答题任务记录</h3><PollActive active={tasks.some(t => t.status === "pending" || t.status === "running")}/><TaskHistory tasks={tasks}/></section>
  </div>;
}
