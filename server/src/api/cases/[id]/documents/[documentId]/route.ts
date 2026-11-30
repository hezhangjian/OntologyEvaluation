import { downloadDocument } from "ontology-evaluation-server/lib/cases";
import { apiError } from "../../../_shared";
export async function GET(_request:Request,context:{params:Promise<{id:string;documentId:string}>}) {
 try {
  const {id,documentId}=await context.params;
  const {document,bytes}=downloadDocument(id,documentId);
  return new Response(new Uint8Array(bytes),{headers:{
   "Content-Type":"application/octet-stream",
   "Content-Disposition":`attachment; filename="document"; filename*=UTF-8''${encodeURIComponent(document.filename)}`,
   "Content-Length":String(document.size),"X-Content-Type-Options":"nosniff","Cache-Control":"private, no-store"
  }});
 } catch(error) { return apiError(error); }
}
