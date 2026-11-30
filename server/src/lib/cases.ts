import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { getDb } from "./db";
import { DATA_DIR } from "./paths";
import { artifactContentError } from "../shared/artifact-validation";
import { CASE_STAGES, type ModelingCase, type CaseDocument, type CaseArtifact, type CaseRule, type CaseRun, type CaseReview, type CaseSnapshot, type CaseCheckResult, type CaseRunSummary, type CaseSchedule, type CaseWorkerStatus, type CaseDetail, type CaseSummary, type CaseStage, type ArtifactFormat, type RuleKind, type ReviewVerdict } from "../shared/case-types";

export class CaseError extends Error {
  constructor(message: string, public status = 400) { super(message); this.name = "CaseError"; }
}
const initialized = new WeakSet<object>();
const SCHEMA = `
CREATE TABLE IF NOT EXISTS modeling_cases (
 id TEXT PRIMARY KEY,title TEXT NOT NULL,concern TEXT NOT NULL,expected_outcome TEXT NOT NULL,
 reporter TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'open',created_at TEXT NOT NULL,updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS case_documents (
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES modeling_cases(id),filename TEXT NOT NULL,
 mime_type TEXT NOT NULL,size INTEGER NOT NULL,sha256 TEXT NOT NULL,source_note TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS case_artifacts (
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES modeling_cases(id),stage TEXT NOT NULL,title TEXT NOT NULL,
 format TEXT NOT NULL,content TEXT NOT NULL,explanation TEXT NOT NULL DEFAULT '',source_document_ids TEXT NOT NULL DEFAULT '[]',
 source_location TEXT NOT NULL DEFAULT '',created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS case_rules (
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES modeling_cases(id),label TEXT NOT NULL,stage TEXT NOT NULL,
 kind TEXT NOT NULL,expected TEXT NOT NULL DEFAULT '',enabled INTEGER NOT NULL DEFAULT 1,created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS case_runs (
 id TEXT PRIMARY KEY,case_id TEXT NOT NULL REFERENCES modeling_cases(id),trigger TEXT NOT NULL,
 created_at TEXT NOT NULL,scheduled_for TEXT,snapshot_hash TEXT NOT NULL,previous_run_id TEXT,
 summary_json TEXT NOT NULL,results_json TEXT NOT NULL,snapshot_json TEXT NOT NULL,UNIQUE(case_id,scheduled_for)
);
CREATE TABLE IF NOT EXISTS case_reviews (
 id TEXT PRIMARY KEY,run_id TEXT NOT NULL REFERENCES case_runs(id),verdict TEXT NOT NULL,
 explanation TEXT NOT NULL,reviewer TEXT NOT NULL,created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS case_schedules (
 case_id TEXT PRIMARY KEY REFERENCES modeling_cases(id),enabled INTEGER NOT NULL DEFAULT 0,cadence TEXT NOT NULL DEFAULT 'weekly',
 next_run_at TEXT,last_run_at TEXT,last_error TEXT
);
CREATE TABLE IF NOT EXISTS case_worker_state (id TEXT PRIMARY KEY,last_seen_at TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS case_artifacts_case ON case_artifacts(case_id,created_at);
CREATE INDEX IF NOT EXISTS case_runs_case ON case_runs(case_id,created_at);
CREATE INDEX IF NOT EXISTS case_rules_case ON case_rules(case_id);
CREATE INDEX IF NOT EXISTS case_schedules_due ON case_schedules(enabled,next_run_at);
`;

export function getCaseDb() {
  const db = getDb();
  if (!initialized.has(db)) { db.pragma("busy_timeout = 5000"); db.exec(SCHEMA); initialized.add(db); }
  return db;
}
export function objectInput(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new CaseError("请求内容必须是对象");
  return value as Record<string, unknown>;
}
function textField(body: Record<string, unknown>, key: string, options: { required?: boolean; max?: number; preserve?: boolean } = {}): string {
  const value = body[key];
  if (value === undefined || value === null) { if (options.required) throw new CaseError(`请填写 ${key}`); return ""; }
  if (typeof value !== "string") throw new CaseError(`${key} 必须是文本`);
  const output = options.preserve ? value : value.trim();
  if (options.required && !output.trim()) throw new CaseError(`请填写 ${key}`);
  if (output.length > (options.max ?? 10_000)) throw new CaseError(`${key} 超出长度限制`);
  return output;
}
function enumField<T extends string>(body: Record<string, unknown>, key: string, choices: readonly T[], fallback?: T): T {
  const value = body[key] ?? fallback;
  if (typeof value !== "string" || !choices.includes(value as T)) throw new CaseError(`${key} 取值无效`);
  return value as T;
}
const stages = CASE_STAGES.map((stage) => stage.value);
function touch(caseId: string) { getCaseDb().prepare("UPDATE modeling_cases SET updated_at = ? WHERE id = ?").run(new Date().toISOString(), caseId); }
export function getCaseById(caseId: string): ModelingCase {
  const row = getCaseDb().prepare("SELECT * FROM modeling_cases WHERE id = ?").get(caseId) as ModelingCase | undefined;
  if (!row) throw new CaseError("评估案例不存在", 404);
  return row;
}
export function createCase(value: unknown): ModelingCase {
  const body = objectInput(value);
  const title = textField(body, "title", { required: true, max: 200 });
  const concern = textField(body, "concern", { required: true, max: 20_000 });
  const expected = textField(body, "expected_outcome", { max: 20_000 });
  const reporter = textField(body, "reporter", { max: 200 });
  const id = randomUUID(), now = new Date().toISOString();
  const db = getCaseDb();
  db.transaction(() => {
    db.prepare("INSERT INTO modeling_cases (id,title,concern,expected_outcome,reporter,status,created_at,updated_at) VALUES (?,?,?,?,?,'open',?,?)").run(id,title,concern,expected,reporter,now,now);
    db.prepare("INSERT INTO case_schedules (case_id) VALUES (?)").run(id);
  })();
  return getCaseById(id);
}
export function updateCase(caseId: string, value: unknown): ModelingCase {
  const body = objectInput(value), existing = getCaseById(caseId);
  const merged = { ...existing, ...body };
  const title = textField(merged, "title", { required: true, max: 200 });
  const concern = textField(merged, "concern", { required: true, max: 20_000 });
  const expected = textField(merged, "expected_outcome", { max: 20_000 });
  const reporter = textField(merged, "reporter", { max: 200 });
  const status = enumField(merged, "status", ["open","tracking","resolved"] as const);
  getCaseDb().prepare("UPDATE modeling_cases SET title=?,concern=?,expected_outcome=?,reporter=?,status=?,updated_at=? WHERE id=?").run(title,concern,expected,reporter,status,new Date().toISOString(),caseId);
  return getCaseById(caseId);
}
export function getWorkerStatus(now = new Date()): CaseWorkerStatus {
  const row = getCaseDb().prepare("SELECT last_seen_at FROM case_worker_state WHERE id='case-worker'").get() as { last_seen_at: string } | undefined;
  const elapsed = row ? now.getTime() - Date.parse(row.last_seen_at) : Infinity;
  return { online: Number.isFinite(elapsed) && elapsed >= -5000 && elapsed < 60_000, last_seen_at: row?.last_seen_at ?? null };
}
export function getSchedule(caseId: string): CaseSchedule {
  const row = getCaseDb().prepare("SELECT * FROM case_schedules WHERE case_id=?").get(caseId) as (Omit<CaseSchedule,"enabled"> & {enabled:number}) | undefined;
  return row ? { ...row, enabled: Boolean(row.enabled) } : {case_id:caseId,enabled:false,cadence:"weekly",next_run_at:null,last_run_at:null,last_error:null};
}
export function listCases(): { cases: CaseSummary[]; worker: CaseWorkerStatus } {
  const db = getCaseDb();
  const rows = db.prepare(`SELECT c.*,
   (SELECT COUNT(*) FROM case_documents d WHERE d.case_id=c.id) AS document_count,
   (SELECT COUNT(*) FROM case_artifacts a WHERE a.case_id=c.id) AS artifact_count,
   (SELECT COUNT(*) FROM case_runs r WHERE r.case_id=c.id) AS run_count,
   (SELECT summary_json FROM case_runs r WHERE r.case_id=c.id ORDER BY r.rowid DESC LIMIT 1) AS latest_summary_json,
   (SELECT next_run_at FROM case_schedules s WHERE s.case_id=c.id AND s.enabled=1) AS next_run_at
   FROM modeling_cases c ORDER BY c.updated_at DESC,c.rowid DESC`).all() as Array<Omit<CaseSummary,"latest_summary"> & {latest_summary_json:string|null}>;
  return { cases: rows.map(({latest_summary_json,...row}) => ({...row,latest_summary:latest_summary_json ? JSON.parse(latest_summary_json) as CaseRunSummary : null})), worker:getWorkerStatus() };
}
export function getDocuments(caseId: string): CaseDocument[] {
  return getCaseDb().prepare("SELECT * FROM case_documents WHERE case_id=? ORDER BY created_at,rowid").all(caseId) as CaseDocument[];
}
export function getArtifacts(caseId: string): CaseArtifact[] {
  const rows = getCaseDb().prepare("SELECT * FROM case_artifacts WHERE case_id=? ORDER BY created_at DESC,rowid DESC").all(caseId) as Array<Omit<CaseArtifact,"source_document_ids"> & {source_document_ids:string}>;
  return rows.map(row => ({...row, source_document_ids:JSON.parse(row.source_document_ids) as string[]}));
}
export function getRules(caseId: string): CaseRule[] {
  const rows = getCaseDb().prepare("SELECT * FROM case_rules WHERE case_id=? ORDER BY created_at,rowid").all(caseId) as Array<Omit<CaseRule,"enabled"> & {enabled:number}>;
  return rows.map(row => ({...row,enabled:Boolean(row.enabled)}));
}
export function getCaseDetail(caseId: string): CaseDetail {
  const row = getCaseById(caseId);
  return {case:row, documents:getDocuments(caseId), artifacts:getArtifacts(caseId), rules:getRules(caseId), runs:getRuns(caseId), schedule:getSchedule(caseId), worker:getWorkerStatus()};
}

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
function documentPath(documentId: string): string { return path.join(DATA_DIR,"case-files",`${documentId}.bin`); }
export async function addDocument(caseId: string, file: File, sourceNote: unknown = ""): Promise<CaseDocument> {
  getCaseById(caseId);
  if (!file || typeof file.arrayBuffer !== "function" || typeof file.name !== "string") throw new CaseError("请选择一个文件");
  if (file.size <= 0 || file.size > MAX_DOCUMENT_BYTES) throw new CaseError("文件大小须为 1 字节至 20 MB",413);
  const filename = path.basename(file.name.replaceAll("\\","/")).replace(/[\x00-\x1f\x7f]/g,"").slice(0,240) || "document";
  const source_note = textField({source_note:sourceNote},"source_note",{max:10_000});
  const bytes = Buffer.from(await file.arrayBuffer());
  if (bytes.length !== file.size || bytes.length > MAX_DOCUMENT_BYTES) throw new CaseError("文件大小无效",413);
  const doc: CaseDocument = {id:randomUUID(),case_id:caseId,filename,mime_type:file.type || "application/octet-stream",size:bytes.length,sha256:createHash("sha256").update(bytes).digest("hex"),source_note,created_at:new Date().toISOString()};
  fs.mkdirSync(path.join(DATA_DIR,"case-files"),{recursive:true});
  const filePath = documentPath(doc.id);
  fs.writeFileSync(filePath,bytes,{flag:"wx"});
  try {
    getCaseDb().transaction(() => {
      getCaseDb().prepare("INSERT INTO case_documents (id,case_id,filename,mime_type,size,sha256,source_note,created_at) VALUES (?,?,?,?,?,?,?,?)").run(doc.id,caseId,doc.filename,doc.mime_type,doc.size,doc.sha256,doc.source_note,doc.created_at);
      touch(caseId);
    })();
  } catch (error) { fs.unlinkSync(filePath); throw error; }
  return doc;
}
export function downloadDocument(caseId: string, documentId: string): {document:CaseDocument;bytes:Buffer} {
  getCaseById(caseId);
  const doc = getCaseDb().prepare("SELECT * FROM case_documents WHERE id=? AND case_id=?").get(documentId,caseId) as CaseDocument | undefined;
  if (!doc) throw new CaseError("资料不存在",404);
  const filePath = documentPath(doc.id);
  if (!fs.existsSync(filePath)) throw new CaseError("原始附件缺失，请检查文件备份",404);
  return {document:doc,bytes:fs.readFileSync(filePath)};
}
export function addArtifact(caseId: string, value: unknown): CaseArtifact {
  getCaseById(caseId);
  const body = objectInput(value);
  const stage = enumField<CaseStage>(body,"stage",stages);
  const format = enumField<ArtifactFormat>(body,"format",["text","json","markdown","ttl"],"text");
  const title = textField(body,"title",{required:true,max:200});
  const content = textField(body,"content",{required:true,max:250_000,preserve:true});
  const contentError = artifactContentError(format, content);
  if (contentError) throw new CaseError(contentError);
  const explanation = textField(body,"explanation",{max:30_000});
  const source_location = textField(body,"source_location",{max:2000});
  const refs = body.source_document_ids ?? [];
  if (!Array.isArray(refs) || refs.length > 50 || refs.some(v => typeof v !== "string")) throw new CaseError("资料引用必须是文件 ID 数组，最多 50 个");
  const source_document_ids = [...new Set(refs as string[])];
  const available = new Set(getDocuments(caseId).map(doc => doc.id));
  if (source_document_ids.some(id => !available.has(id))) throw new CaseError("引用的资料必须属于当前案例");
  const artifact: CaseArtifact = {id:randomUUID(),case_id:caseId,stage,title,format,content,explanation,source_document_ids,source_location,created_at:new Date().toISOString()};
  const db = getCaseDb();
  db.transaction(() => {
    db.prepare("INSERT INTO case_artifacts (id,case_id,stage,title,format,content,explanation,source_document_ids,source_location,created_at) VALUES (?,?,?,?,?,?,?,?,?,?)").run(artifact.id,caseId,stage,title,format,content,explanation,JSON.stringify(source_document_ids),source_location,artifact.created_at);
    touch(caseId);
  })();
  return artifact;
}
function validateRule(value: unknown) {
  const body=objectInput(value);
  const label=textField(body,"label",{required:true,max:300});
  const stage=enumField<CaseStage>(body,"stage",stages);
  const kind=enumField<RuleKind>(body,"kind",["contains","not_contains","json_path","manual"]);
  const expected=textField(body,"expected",{required:kind !== "manual",max:5000});
  if (kind === "json_path") {
    const parts=expected.split(".");
    if (parts.length>30 || parts.some(p => !/^[\p{L}\p{N}_-]+$/u.test(p) || ["__proto__","constructor","prototype"].includes(p))) throw new CaseError("JSON 路径请使用点号分隔字段名，例如 classes.0.name；不支持表达式");
  }
  if (body.enabled !== undefined && typeof body.enabled !== "boolean") throw new CaseError("enabled 必须是布尔值");
  return {label,stage,kind,expected,enabled:body.enabled !== false};
}
export function addRule(caseId:string,value:unknown):CaseRule {
  getCaseById(caseId);
  const fields=validateRule(value);
  const rule:CaseRule={id:randomUUID(),case_id:caseId,...fields,created_at:new Date().toISOString()};
  getCaseDb().transaction(() => {
    getCaseDb().prepare("INSERT INTO case_rules (id,case_id,label,stage,kind,expected,enabled,created_at) VALUES (?,?,?,?,?,?,?,?)").run(rule.id,caseId,rule.label,rule.stage,rule.kind,rule.expected,Number(rule.enabled),rule.created_at);
    touch(caseId);
  })();
  return rule;
}
export function updateRule(caseId:string,value:unknown):CaseRule {
  getCaseById(caseId);
  const body=objectInput(value), id=textField(body,"id",{required:true,max:100});
  const existing=getRules(caseId).find(rule=>rule.id===id);
  if (!existing) throw new CaseError("检查规则不存在",404);
  const fields=validateRule({...existing,...body});
  getCaseDb().transaction(() => {
    getCaseDb().prepare("UPDATE case_rules SET label=?,stage=?,kind=?,expected=?,enabled=? WHERE id=? AND case_id=?").run(fields.label,fields.stage,fields.kind,fields.expected,Number(fields.enabled),id,caseId);
    touch(caseId);
  })();
  return {...existing,...fields};
}

export function evaluateCaseSnapshot(snapshot: CaseSnapshot): {results:CaseCheckResult[];summary:CaseRunSummary} {
  const results: CaseCheckResult[] = snapshot.rules.filter(rule=>rule.enabled).map(rule => {
    const artifact=snapshot.artifacts.find(item=>item.stage===rule.stage);
    const result:CaseCheckResult={rule_id:rule.id,label:rule.label,stage:rule.stage,kind:rule.kind,status:"pending",message:"",artifact_id:artifact?.id ?? null};
    if (rule.kind === "manual") return {...result,message:"需人工结合原文、建模过程和业务含义复核"};
    if (!artifact) return {...result,message:"尚未录入该阶段结果，无法自动判断"};
    if (rule.kind === "contains" || rule.kind === "not_contains") {
      const found=artifact.content.includes(rule.expected);
      const pass=rule.kind === "contains" ? found : !found;
      return {...result,status:pass ? "pass" : "fail",message:`${rule.kind === "contains" ? "应包含" : "不应包含"}关键内容“${rule.expected}”：${found ? "已找到" : "未找到"}。仅检查文本匹配，不代表语义正确。`};
    }
    try {
      let current: unknown=JSON.parse(artifact.content);
      let found=true;
      for (const key of rule.expected.split(".")) {
        if (current === null || typeof current !== "object" || !Object.prototype.hasOwnProperty.call(current,key)) {found=false;break;}
        current=(current as Record<string,unknown>)[key];
      }
      return {...result,status:found ? "pass" : "fail",message:found ? `JSON 字段 ${rule.expected} 存在；本项未判断字段值是否正确。` : `JSON 字段 ${rule.expected} 不存在。`};
    } catch { return {...result,status:"fail",message:"该阶段内容不是有效 JSON，无法找到指定字段。"}; }
  });
  const summary:CaseRunSummary={pass:0,fail:0,pending:0,total:results.length};
  results.forEach(result=>summary[result.status]++);
  return {results,summary};
}
function decodeRun(row: Record<string,unknown>): CaseRun {
  const reviews=getCaseDb().prepare("SELECT id,verdict,explanation,reviewer,created_at FROM case_reviews WHERE run_id=? ORDER BY rowid").all(row.id as string) as CaseReview[];
  return {id:row.id as string,case_id:row.case_id as string,trigger:row.trigger as CaseRun["trigger"],created_at:row.created_at as string,scheduled_for:row.scheduled_for as string|null,snapshot_hash:row.snapshot_hash as string,previous_run_id:row.previous_run_id as string|null,summary:JSON.parse(row.summary_json as string) as CaseRunSummary,results:JSON.parse(row.results_json as string) as CaseCheckResult[],snapshot:JSON.parse(row.snapshot_json as string) as CaseSnapshot,reviews};
}
export function getRun(caseId:string,runId:string):CaseRun {
  const row=getCaseDb().prepare("SELECT * FROM case_runs WHERE id=? AND case_id=?").get(runId,caseId) as Record<string,unknown>|undefined;
  if (!row) throw new CaseError("评估记录不存在",404);
  return decodeRun(row);
}
export function getRuns(caseId:string):CaseRun[] {
  return (getCaseDb().prepare("SELECT * FROM case_runs WHERE case_id=? ORDER BY rowid DESC").all(caseId) as Record<string,unknown>[]).map(decodeRun);
}
export function runCaseEvaluation(caseId:string,trigger:CaseRun["trigger"]="manual",scheduledFor?:string):CaseRun {
  if (!["manual","scheduled"].includes(trigger)) throw new CaseError("触发方式无效");
  if (trigger === "scheduled" && (!scheduledFor || !Number.isFinite(Date.parse(scheduledFor)))) throw new CaseError("定期评估必须包含有效的计划时间");
  const db=getCaseDb();
  return db.transaction(() => {
    if (scheduledFor) {
      const existing=db.prepare("SELECT * FROM case_runs WHERE case_id=? AND scheduled_for=?").get(caseId,scheduledFor) as Record<string,unknown>|undefined;
      if(existing) return decodeRun(existing);
    }
    const caseRecord=getCaseById(caseId);
    const latest=new Map<CaseStage,CaseArtifact>();
    for(const artifact of getArtifacts(caseId)) if(!latest.has(artifact.stage)) latest.set(artifact.stage,artifact);
    const artifacts=CASE_STAGES.flatMap(stage=>{const artifact=latest.get(stage.value);return artifact ? [artifact] : [];});
    const snapshot:CaseSnapshot={case:caseRecord,documents:getDocuments(caseId),artifacts,rules:getRules(caseId).filter(rule=>rule.enabled)};
    const snapshotJson=JSON.stringify(snapshot);
    const {results,summary}=evaluateCaseSnapshot(snapshot);
    const previous=db.prepare("SELECT id FROM case_runs WHERE case_id=? ORDER BY rowid DESC LIMIT 1").get(caseId) as {id:string}|undefined;
    const id=randomUUID(),createdAt=new Date().toISOString();
    db.prepare("INSERT INTO case_runs (id,case_id,trigger,created_at,scheduled_for,snapshot_hash,previous_run_id,summary_json,results_json,snapshot_json) VALUES (?,?,?,?,?,?,?,?,?,?)").run(id,caseId,trigger,createdAt,scheduledFor ?? null,createHash("sha256").update(snapshotJson).digest("hex"),previous?.id ?? null,JSON.stringify(summary),JSON.stringify(results),snapshotJson);
    return getRun(caseId,id);
  }).immediate();
}
export function addReview(caseId:string,runId:string,value:unknown):CaseRun {
  getRun(caseId,runId);
  const body=objectInput(value);
  const verdict=enumField<ReviewVerdict>(body,"verdict",["accepted","needs_work","inconclusive"]);
  const explanation=textField(body,"explanation",{required:true,max:30_000});
  const reviewer=textField(body,"reviewer",{required:true,max:200});
  getCaseDb().prepare("INSERT INTO case_reviews (id,run_id,verdict,explanation,reviewer,created_at) VALUES (?,?,?,?,?,?)").run(randomUUID(),runId,verdict,explanation,reviewer,new Date().toISOString());
  return getRun(caseId,runId);
}

const stageLabel=(stage:string)=>CASE_STAGES.find(item=>item.value===stage)?.label ?? stage;
const verdictLabels:Record<ReviewVerdict,string>={accepted:"当前解释可接受",needs_work:"仍需改进",inconclusive:"证据不足，暂不下结论"};
function plain(value:string):string {return value.replace(/[<>]/g, ch=>ch==="<" ? "&lt;" : "&gt;");}
function block(value:string):string {const ticks=Math.max(3,...(value.match(/`+/g) ?? []).map(part=>part.length+1));const fence="`".repeat(ticks);return `${fence}\n${value}\n${fence}`;}
export function renderCaseReport(run:CaseRun):string {
  const snapshot=run.snapshot;
  const lines=[`# 建模评估说明：${plain(snapshot.case.title)}`,"",`评估时间：${run.created_at}`,`触发方式：${run.trigger === "scheduled" ? "定期复评" : "手动评估"}`,`记录编号：${run.id}`,`材料快照 SHA-256：${run.snapshot_hash}`,"","## 对方提出的问题",plain(snapshot.case.concern),"","## 预期怎样才算改进",plain(snapshot.case.expected_outcome || "尚未填写"),"","## 本次检查结果",`通过 ${run.summary.pass} 项；未通过 ${run.summary.fail} 项；待人工判断或补充材料 ${run.summary.pending} 项。`,"","自动检查仅针对录入的中间结果执行文本或 JSON 字段规则，不会重新调用建模系统，也不证明本体语义正确。原始附件尚未自动解析。"];
  if(!run.results.length) lines.push("本次未配置检查规则；暂无自动评估结论。");
  lines.push("","## 原始资料");
  snapshot.documents.forEach(doc=>lines.push(`- ${plain(doc.filename)}（${doc.size} 字节）`, `  SHA-256：${doc.sha256}`,`  资料说明：${plain(doc.source_note || "未填写")}`));
  if(!snapshot.documents.length) lines.push("尚未上传原始资料。");
  lines.push("","## 建模过程及中间结果");
  snapshot.artifacts.forEach(artifact=>{
    lines.push("",`### ${stageLabel(artifact.stage)} · ${plain(artifact.title)}`,`录入时间：${artifact.created_at}`,"",block(artifact.content),"","解释与判断依据：",plain(artifact.explanation || "尚未填写"),"",`证据位置：${plain(artifact.source_location || "未填写")}`);
    artifact.source_document_ids.forEach(id=>{const doc=snapshot.documents.find(item=>item.id===id);lines.push(`- 引用资料：${plain(doc?.filename ?? id)}`);});
  });
  if(!snapshot.artifacts.length) lines.push("尚未录入中间结果。");
  lines.push("","## 逐项检查");
  const labels={pass:"通过",fail:"未通过",pending:"待复核"};
  run.results.forEach(result=>lines.push("",`### ${plain(result.label)} · ${labels[result.status]}`,`阶段：${stageLabel(result.stage)}；方式：${result.kind === "manual" ? "人工判断" : "自动规则"}`,plain(result.message)));
  lines.push("","## 人工复核记录");
  if(!run.reviews.length) lines.push("尚无人工作出评审结论。自动检查结果不能替代业务和建模专家判断。");
  run.reviews.forEach(review=>lines.push("",`### ${verdictLabels[review.verdict]}`,`${plain(review.reviewer)} · ${review.created_at}`,plain(review.explanation)));
  lines.push("","## 解释边界","本说明引用评估发生时保存的材料快照。后续新增资料、中间结果或修改检查规则不会改变本次自动结果；人工复核按追加记录保存。附件需在平台中下载核对。","");
  return lines.join("\n");
}
