import { useParams } from "react-router";
import Evaluation from "./evaluation";

export default function Page() {
  const { id = "" } = useParams();
  return <Evaluation key={id} id={id} />;
}
