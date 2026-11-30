import graph from "../../../../../integrations/semantica/fixtures/maintenance-graph.json";

export function GET() {
  return Response.json(graph, {headers: {"Content-Disposition": 'attachment; filename="maintenance-graph.json"'}});
}
