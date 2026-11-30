import { seedIfEmpty } from "ontology-evaluation-server/lib/seed";


export async function POST() {
  const result = seedIfEmpty();
  return Response.json(result);
}
