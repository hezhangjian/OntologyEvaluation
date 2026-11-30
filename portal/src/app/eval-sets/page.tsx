import { useLoaderData, useSearchParams, type LoaderFunctionArgs } from "react-router";
import type { EvalLibrary } from "ontology-evaluation-server/shared/workbench-types";
import { loadJson } from "@/lib/load-json";
import { PageHeader } from "@/components/ui";
import { SetSelect } from "@/components/answer-ui";
import { NewSet, Questions } from "./workspace";

export function loader({ request }: LoaderFunctionArgs) {
  return loadJson<EvalLibrary>("/api/eval-sets", request);
}

export default function Page() {
  const { sets, questions: allQuestions } = useLoaderData<typeof loader>();
  const [query] = useSearchParams();
  const selected = query.get("eval_set_id");
  const set = selected ? sets.find(s => s.id === selected) : sets[0];
  const questions = set ? allQuestions.filter(q => q.eval_set_id === set.id) : [];
  return <div className="aw"><PageHeader title="准备问题" description="把要问平台的问题放进一个评测集，并填写用来对照的标准答案。" />
    <div className="aw-panel"><SetSelect path="/eval-sets" sets={sets} id={set?.id}/><NewSet/></div>
    {set ? <Questions key={set.id} set={set} questions={questions}/> : <p>未找到评测集，请重新选择或新建。</p>}
  </div>;
}
