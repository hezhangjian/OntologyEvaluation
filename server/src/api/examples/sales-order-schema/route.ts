import schema from "../../../../../integrations/auto-ontology/fixtures/sales-order-schema.json";

export async function GET() {
  return Response.json(schema, {headers: {"Content-Disposition": 'attachment; filename="sales-order-schema.json"'}});
}
