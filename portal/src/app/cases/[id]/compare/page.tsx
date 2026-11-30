import { Navigate, useParams, useSearchParams } from "react-router";
import { legacyComparisonSearch } from "../../workflow";

export default function ComparisonPage() {
  const { id = "" } = useParams();
  const [query] = useSearchParams();
  return <Navigate replace to={`/cases/${encodeURIComponent(id)}?${legacyComparisonSearch(query)}`} />;
}
