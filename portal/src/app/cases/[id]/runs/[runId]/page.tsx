import { useParams } from "react-router";
import RunReport from "./report";

export default function RunPage() {
  const { id = "", runId = "" } = useParams();
  return <RunReport key={runId} caseId={id} runId={runId} />;
}
