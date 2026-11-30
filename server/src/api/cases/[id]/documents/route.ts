import { addDocument, CaseError, MAX_DOCUMENT_BYTES } from "ontology-evaluation-server/lib/cases";
import { apiError, type CaseContext } from "../../_shared";
export async function POST(request:Request,context:CaseContext) {
 try {
  if(Number(request.headers.get("content-length") || 0)>MAX_DOCUMENT_BYTES+100_000) throw new CaseError("文件不能超过 20 MB",413);
  const {id}=await context.params;
  let body:FormData;
  try { body=await request.formData(); } catch { throw new CaseError("文件上传格式无效"); }
  const file=body.get("file");
  if(!file || typeof file === "string") throw new CaseError("请选择一个文件");
  const document=await addDocument(id,file,body.get("source_note") ?? "");
  return Response.json({document},{status:201});
 } catch(error) { return apiError(error); }
}
