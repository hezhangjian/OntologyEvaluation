import { useSearchParams } from "react-router";
import CasesWorkspace from "./workspace";
import { startIntent } from "./workflow";

export default function CasesPage() {
  const [query] = useSearchParams();
  const intent = startIntent(query);
  const initialOpen = query.get("new") === "1";
  return <CasesWorkspace intent={intent} initialOpen={initialOpen} />;
}
