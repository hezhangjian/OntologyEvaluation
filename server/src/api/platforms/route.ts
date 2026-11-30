import { seedIfEmpty } from "ontology-evaluation-server/lib/seed";
import { PLATFORM_TYPES } from "ontology-evaluation-server/shared/platform-catalog";
import { savePlatform, listPlatforms } from "ontology-evaluation-server/lib/platforms";
import { apiError, jsonBody } from "../cases/_shared";


export async function GET() {
  seedIfEmpty();
  return Response.json({
    platforms: listPlatforms(),
    adapterTypes: PLATFORM_TYPES.map((item) => item.id),
    adapterDescriptors: PLATFORM_TYPES,
    cqAdapterTypes: PLATFORM_TYPES.filter((item) => item.supports_cq).map((item) => item.id),
  });
}
export async function POST(request: Request) {
  try {
    seedIfEmpty();
    return Response.json({ ok: true, platform: savePlatform(await jsonBody(request)) }, { status: 201 });
  } catch (error) { return apiError(error); }
}
